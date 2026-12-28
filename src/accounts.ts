/**
 * The account wiring for the `mcp` mechanism, through the contract's `accounts` module: dynamic runtime accounts
 * (Way B), `options.oauth` metadata-driven dynamic client registration (no client secret, no fixed port, no hardcoded
 * app name), and per-alias disconnect/revoke cleanup.
 *
 * Plaud's hosted MCP server holds the credentials, and OpenCode keys the OAuth per server. One server per alias, named
 * `plaud` for `default` and `plaud-<alias>` otherwise, all on the one endpoint in `src/provider/`.
 */
import {
  accountName,
  createDynamicAccountsManager,
  oauthClientOptions,
  openCodeOAuthConfig,
  registerOAuthClientFromMetadata,
  type AccountProfile,
  type AccountSignal,
  type AccountStorage,
  type AccountsRegistration,
  type DynamicAccountsManager,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { REGISTRATION_ENDPOINT, serverName } from "./provider/client.js"

/** One server in OpenCode's own MCP list, as `ctx.mcp.list()` answers it. */
interface McpServerInfo {
  readonly name: string
  readonly status?: { readonly status: string; readonly error?: string | undefined } | undefined
  readonly integrationID?: string | undefined
}

/**
 * The context part registration needs: the two transforms, storage for dynamic accounts, optional reload hooks, and
 * optional event/mcp/integration listeners for revoke cleanup and quiet-surface updates.
 */
export interface AccountsContext {
  readonly storage: AccountStorage
  readonly integration: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: (() => Promise<unknown>) | undefined
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
    }
  }
  readonly mcp: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: (() => Promise<unknown>) | undefined
    readonly list?: () => Promise<{ readonly data: readonly McpServerInfo[] }>
  }
  readonly event?: {
    readonly subscribe: (options: {
      readonly types?: readonly ("integration.updated" | "mcp.status.changed" | "credential.updated" | "credential.switched")[]
      readonly signal?: AbortSignal
    }) => AsyncIterable<unknown>
  } | undefined
}

/** Account registration result with live dynamic-account controls and watcher disposal. */
export interface PlaudAccountsRegistration extends AccountsRegistration, DynamicAccountsManager {
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
  readonly onStatusChange?: (servers: readonly McpServerInfo[]) => void | Promise<void>
  readonly fetch?: typeof globalThis.fetch | undefined
}

/** Hard execution deadline in milliseconds for each vendor MCP tool call. */
const EXECUTION_TIMEOUT_MS = 120_000

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const

/**
 * Register one Plaud MCP server per static and dynamic alias, resolve `options.oauth` (omitted -> `{}`, `redirectUri`
 * only -> `{ redirect_uri }`, `clientId` + `redirectUri` -> RFC 7591 registration from the metadata document cached in
 * `context.storage`), wire per-alias revoke cleanup, and return the live manager and watcher disposer.
 *
 * If `options.oauth.clientId` is set and no matching registration is cached yet, metadata fetch and registration errors
 * fail setup closed with the contract error rather than silently falling back to a default client name.
 */
export async function registerPlaudAccounts(
  context: AccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  url: string,
  hooks: RegisterHooks = {},
): Promise<PlaudAccountsRegistration> {
  const oauthChecked = oauthClientOptions(options)
  if (!oauthChecked.ok) {
    throw new Error(`OPTIONS_INVALID: ${oauthChecked.problems.join("; ")}. Next step: fix options.oauth in this plugin's options.`)
  }
  const oauth =
    oauthChecked.value === undefined
      ? {}
      : oauthChecked.value.clientId === undefined
        ? openCodeOAuthConfig(oauthChecked.value)
        : await registerOAuthClientFromMetadata({
            oauth: oauthChecked.value,
            registrationEndpoint: REGISTRATION_ENDPOINT,
            storage: context.storage,
            ...(hooks.fetch === undefined ? {} : { fetch: hooks.fetch }),
          })

  const manager = createDynamicAccountsManager(context, {
    manifest,
    options,
    server: (_account, _name) => ({ type: "remote", url, oauth, timeout: { execution: EXECUTION_TIMEOUT_MS } }),
  })
  const registration = await manager.sync()

  const lastState = new Map<string, { readonly connected: boolean; readonly credentialID?: string }>()
  const currentAliases = () => manager.profiles().map((account) => account.alias)
  const currentServerToAlias = () => new Map<string, string>(currentAliases().map((alias) => [accountName(manifest.plugin.name, alias), alias]))

  const pruneLastState = (aliases: readonly string[]): void => {
    const active = new Set(aliases)
    for (const alias of lastState.keys()) {
      if (!active.has(alias)) lastState.delete(alias)
    }
  }

  const checkAlias = async (alias: string, servers: readonly McpServerInfo[]): Promise<void> => {
    const name = serverName(alias)
    const entry = servers.find((item) => item.name === name)
    if (entry === undefined) return
    const connected = entry.status?.status === "connected"
    let credentialID: string | undefined
    if (entry.integrationID !== undefined && context.integration.connection !== undefined) {
      const active = await context.integration.connection.active(entry.integrationID).catch(() => undefined)
      if (active?.type === "credential" && typeof active.id === "string" && active.id !== "") {
        credentialID = active.id
      }
    }
    const previous = lastState.get(alias)
    lastState.set(alias, { connected, ...(credentialID === undefined ? {} : { credentialID }) })
    if (previous === undefined) return
    const disconnected = previous.connected && (entry.status?.status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
  }

  const checkAll = async (targetServer?: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const listed = await context.mcp.list().catch(() => undefined)
    if (listed === undefined) return
    const servers = listed.data
    const aliases = currentAliases()
    pruneLastState(aliases)
    if (targetServer !== undefined) {
      const alias = currentServerToAlias().get(targetServer)
      if (alias !== undefined) await checkAlias(alias, servers).catch(() => undefined)
    } else {
      for (const alias of aliases) {
        if (stopped.signal.aborted) break
        await checkAlias(alias, servers).catch(() => undefined)
      }
    }
    await hooks.onStatusChange?.(servers)
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined) {
    watchTask = (async () => {
      try {
        await checkAll().catch(() => undefined)
        for await (const event of subscribe({ types: [...WATCHED_EVENTS], signal: stopped.signal })) {
          if (stopped.signal.aborted) break
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            await checkAll(fired.data.server).catch(() => undefined)
            continue
          }
          await checkAll().catch(() => undefined)
        }
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    ...registration,
    add: (input) => manager.add(input),
    remove: (input) =>
      manager.remove(input).then((result) => {
        if (result.ok) lastState.delete(result.value.alias)
        return result
      }),
    list: () => manager.list(),
    profiles: (): readonly AccountProfile[] => manager.profiles(),
    sync: () => manager.sync(),
    async dispose() {
      stopped.abort()
      await watchTask?.catch(() => undefined)
    },
  }
}

/**
 * One alias's state from OpenCode's MCP list: connected is ready, a sign-in is needed, a failed server is an error with
 * its reason, and a server OpenCode has not listed yet is a sign-in that has not happened. A disabled server is an
 * error: the person turned it off, which is not something signing in fixes.
 */
export function signalFor(alias: string, servers: readonly McpServerInfo[]): AccountSignal {
  const server = servers.find((entry) => entry.name === serverName(alias))
  if (server === undefined) return { state: "needs_sign_in", reason: "OpenCode has not listed this account's server yet." }
  if (server.status === undefined) return { state: "needs_sign_in", reason: "OpenCode has not reported this account's server state yet." }
  switch (server.status.status) {
    case "connected":
      return { state: "ready" }
    case "needs_auth":
      return { state: "needs_sign_in", reason: "Sign in to this account's server in OpenCode." }
    case "pending":
      return { state: "ready" }
    case "failed":
      return { state: "error", reason: server.status.error ?? "OpenCode could not connect this account's server." }
    case "disabled":
      return { state: "error", reason: "This account's server is disabled in OpenCode." }
    default:
      return { state: "error", reason: `OpenCode reports the server state "${server.status.status}".` }
  }
}
