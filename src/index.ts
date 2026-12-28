/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, quiet skill registration and
 * one `register` call.
 *
 * `register` wires doors 1-3 from `handlers`, resolves live accounts through `getAccounts`, generates the access rules
 * and builds the bus. This file never calls `ctx.tool`, `ctx.rpc` or `ctx.permission` itself; the provider reads Plaud
 * through the host's own MCP executors, and the one local write is the export.
 */
import { Plugin } from "@opencode/plugin"
import {
  accountsOf,
  accountStatuses,
  createQuietSurface,
  hasConnectedAccount,
  type AccountSignal,
  type QuietSurface,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, register, type HostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerPlaudAccounts, signalFor } from "./accounts.js"
import type { Rule } from "./export/matcher.js"
import { handlersFor, owners } from "./handlers/index.js"
import { aliasRevisions } from "./handlers/runtime.js"
import { manifest, packageName, version } from "./manifest.js"
import { createPersistedOwners } from "./owner-cache.js"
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
    const persistedOwners = createPersistedOwners(context.storage, { mcp: context.mcp, integration: context.integration })
    const revisionStore = aliasRevisions()
    let skillSurface: QuietSurface | undefined

    const connectedFrom = (servers: readonly { readonly name: string; readonly status?: { readonly status: string; readonly error?: string | undefined } | undefined }[]): boolean => {
      const profiles = registered.profiles()
      const signals: Record<string, AccountSignal> = {}
      for (const profile of profiles) {
        const entry = servers.find((candidate) => candidate.name === serverName(profile.alias))
        // Quiet skills stay unregistered while a server is still pending or needs auth; only a live connection activates them.
        signals[profile.alias] = entry?.status?.status === "connected" ? { state: "ready" } : { state: "needs_sign_in", reason: "Not connected yet." }
      }
      return hasConnectedAccount(accountStatuses(profiles, signals))
    }

    const refreshQuietSkills = async (
      servers?: readonly { readonly name: string; readonly status?: { readonly status: string; readonly error?: string | undefined } | undefined }[],
    ): Promise<void> => {
      if (skillSurface === undefined) return
      const listed = servers ?? (await context.mcp.list().catch(() => ({ data: [] }))).data
      await skillSurface.setConnected(connectedFrom(listed))
    }

    // Plaud's MCP server holds the credentials: one server per static or dynamic alias, named plaud or plaud-<alias>.
    const registered = await registerPlaudAccounts(context, manifest, options, settings.url, {
      onRevoke: async (alias) => {
        ownerStore.delete(alias)
        revisionStore.bump(alias)
        await persistedOwners.clear(alias)
      },
      onStatusChange: (servers) => refreshQuietSkills(servers),
    })

    const initialServers = (await context.mcp.list().catch(() => ({ data: [] }))).data
    const handlers = handlersFor({
      packageName,
      manifest,
      version,
      hostVersion: context.app.version,
      accounts: plan.value.accounts,
      getAccounts: () => registered.profiles(),
      dynamicAccounts: {
        add: async (input) => {
          const result = await registered.add(input)
          if (result.ok) await refreshQuietSkills()
          return result
        },
        remove: async (input) => {
          const result = await registered.remove(input)
          if (result.ok) {
            ownerStore.delete(result.value.alias)
            revisionStore.bump(result.value.alias)
            await persistedOwners.clear(result.value.alias)
            await refreshQuietSkills()
          }
          return result
        },
      },
      onStatusUpdate: async () => {
        await refreshQuietSkills()
      },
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
          active: entry?.status?.status === "connected",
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
      persistedOwners,
      revisions: revisionStore,
    })

    const registration = await (hostRegister ?? register)(context, manifest, handlers, {
      telemetry: { version },
      getAccounts: () => registered.profiles(),
    })

    try {
      skillSurface = await createQuietSurface({
        connected: connectedFrom(initialServers),
        register: async () => {
          const reg = await registerSkills(context, skills)
          return () => reg.dispose()
        },
      })
    } catch (error) {
      await registered.dispose().catch(() => undefined)
      await registration.dispose().catch(() => undefined)
      throw error
    }

    return async () => {
      await registered.dispose()
      await skillSurface?.dispose()
      await registration.dispose()
    }
  },
})
