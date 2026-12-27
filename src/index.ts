/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, and one `register` call.
 *
 * `register` wires doors 1-3 from `handlers`, resolves accounts, generates the access rules and builds the bus.
 * This file never calls `ctx.tool`, `ctx.rpc` or `ctx.permission` itself; the provider reads Plaud through the host's
 * own MCP executors, and the one local write is the export.
 */
import { Plugin } from "@opencode/plugin"
import { accountsOf, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, register, type HostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerPlaudAccounts, signalFor } from "./accounts.js"
import type { Rule } from "./export/matcher.js"
import { handlersFor, owners } from "./handlers/index.js"
import { aliasRevisions } from "./handlers/runtime.js"
import { manifest, packageName, version } from "./manifest.js"
import { createProvider, serverName, type ToolExecutor } from "./provider/client.js"
import { loadSettings } from "./settings.js"
import { readSkills, registerSkills } from "./skills.js"

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context, hostRegister?: HostRegistration["register"]) {
    assertHost(context, manifest)
    // Check every skill before anything registers, so a malformed file fails setup with one clear error.
    const skills = readSkills()
    const options = (context.options ?? {}) as Readonly<Record<string, unknown>>
    const settings = loadSettings(options)

    const plan = accountsOf(manifest, options)
    if (!plan.ok) throw new Error(`OPTIONS_INVALID: ${plan.problems.join("; ")}. Next step: fix the plugin's accounts option.`)

    const ownerStore = owners()
    const revisionStore = aliasRevisions()
    // Plaud's MCP server holds the credentials: one server per alias, named plaud or plaud-<alias>.
    const registered = await registerPlaudAccounts(context, manifest, options, settings.url, {
      onRevoke: (alias) => {
        ownerStore.delete(alias)
        revisionStore.bump(alias)
      },
    })

    const handlers = handlersFor({
      packageName,
      manifest,
      version,
      hostVersion: context.app.version,
      accounts: plan.value.accounts,
      accountProblems: registered.problems,
      async accountSignal(alias: string): Promise<AccountSignal> {
        const servers = (await context.mcp.list()).data
        return signalFor(alias, servers)
      },
      async accountDetails(alias: string) {
        const server = serverName(alias)
        const entry = (await context.mcp.list().catch(() => ({ data: [] }))).data.find((candidate) => candidate.name === server)
        const integrationID = typeof entry?.integrationID === "string" && entry.integrationID !== "" ? entry.integrationID : undefined
        let credentialID: string | undefined
        let label: string | undefined
        if (integrationID !== undefined) {
          const activeConn = await context.integration.connection.active(integrationID).catch(() => undefined)
          if (activeConn?.type === "credential") {
            if (typeof activeConn.id === "string" && activeConn.id !== "") credentialID = activeConn.id
            if (typeof activeConn.label === "string" && activeConn.label.trim() !== "") {
              label = activeConn.label.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200)
            }
          }
        }
        const cachedOwner = ownerStore.get(alias)
        return {
          account: alias,
          server,
          ...(integrationID === undefined ? {} : { integrationID }),
          ...(credentialID === undefined ? {} : { credentialID }),
          ...(label === undefined ? {} : { label }),
          ...(cachedOwner === undefined ? {} : { owner: cachedOwner.label }),
          active: entry?.status.status === "connected",
        }
      },
      provider: createProvider(async () => (await context.tool.list()) as unknown as readonly ToolExecutor[]),
      clock: Date.now,
      settings,
      location: {
        directory: context.location.directory,
        ...(context.location.workspaceID === undefined ? {} : { workspaceID: context.location.workspaceID }),
        project: { directory: context.location.project.directory },
      },
      agentRules: async (agent: string): Promise<readonly Rule[]> => {
        const found = await context.agent.get({ agentID: agent, location: { directory: context.location.directory } })
        return found.data.permissions as readonly Rule[]
      },
      sessionRules: async (sessionID: string): Promise<readonly Rule[]> => {
        const session = await context.session.get({ sessionID })
        return (session.permissions ?? []) as readonly Rule[]
      },
      owners: ownerStore,
      revisions: revisionStore,
    })

    const registration = await (hostRegister ?? register)(context, manifest, handlers, { telemetry: { version } })
    const skillRegistration = await registerSkills(context, skills)
    return async () => {
      await registered.dispose()
      await skillRegistration.dispose()
      await registration.dispose()
    }
  },
})
