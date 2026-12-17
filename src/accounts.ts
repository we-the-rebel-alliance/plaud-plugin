/**
 * The account wiring for the `mcp` mechanism, through the contract's `accounts` module, plus per-alias disconnect/revoke
 * cleanup.
 *
 * Plaud's hosted MCP server holds the credentials, and OpenCode keys the OAuth per server. One server per alias, named
 * `plaud` for `default` and `plaud-<alias>` otherwise, all on the one endpoint in `src/provider/`.
 */
import type { Plugin } from "@opencode/plugin"
import { accountName, accountsOf, registerAccounts, type AccountSignal, type AccountsRegistration } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { serverName } from "./provider/client.js"

/** One server in OpenCode's own MCP list, as `ctx.mcp.list()` answers it. */
interface McpServerInfo {
  readonly name: string
  readonly status: { readonly status: string; readonly error?: string | undefined }
  readonly integrationID?: string | undefined
}

/** The context part registration needs: the two transforms, plus optional event/mcp/integration listeners for revoke cleanup. */
export interface AccountsContext {
  readonly integration: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
    }
  }
  readonly mcp: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly list?: () => Promise<{ readonly data: readonly McpServerInfo[] }>
  }
  readonly event?: {
    readonly subscribe: (options: {
      readonly types?: readonly ("integration.updated" | "mcp.status.changed" | "credential.updated" | "credential.switched")[]
      readonly signal?: AbortSignal
    }) => AsyncIterable<unknown>
  } | undefined
}

const hostContextIsAccountsContext = (context: Pick<Plugin.Context, "integration" | "mcp" | "event">): AccountsContext => context
void hostContextIsAccountsContext

/** Account registration result with per-alias revoke cleanup and watcher disposal. */
export interface PlaudAccountsRegistration extends AccountsRegistration {
  revoke(alias: string): Promise<void>
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
}

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const

/** Register one Plaud MCP server per alias, wire per-alias revoke cleanup, and return what was registered. */
export async function registerPlaudAccounts(
  context: AccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  url: string,
  hooks: RegisterHooks = {},
): Promise<PlaudAccountsRegistration> {
  const registration = await registerAccounts(context, {
    manifest,
    options,
    server: () => ({ type: "remote", url }),
  })

  const plan = accountsOf(manifest, options)
  const aliases = plan.ok ? plan.value.accounts.map((account) => account.alias) : []
  const lastState = new Map<string, { readonly connected: boolean; readonly credentialID?: string }>()
  const serverToAlias = new Map<string, string>(aliases.map((alias) => [accountName(manifest.plugin.name, alias), alias]))

  const revoke = async (alias: string): Promise<void> => {
    if (!aliases.includes(alias)) return
    lastState.delete(alias)
    await hooks.onRevoke?.(alias)
  }

  const checkAlias = async (alias: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const name = serverName(alias)
    const entry = (await context.mcp.list().catch(() => undefined))?.data.find((item) => item.name === name)
    if (entry === undefined) return
    const connected = entry.status.status === "connected"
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
    const disconnected = previous.connected && (entry.status.status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined && aliases.length > 0) {
    watchTask = (async () => {
      try {
        for (const alias of aliases) {
          if (stopped.signal.aborted) break
          await checkAlias(alias).catch(() => undefined)
        }
        for await (const event of subscribe({ types: [...WATCHED_EVENTS], signal: stopped.signal })) {
          if (stopped.signal.aborted) break
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            const alias = serverToAlias.get(fired.data.server)
            if (alias !== undefined) await checkAlias(alias).catch(() => undefined)
            continue
          }
          for (const alias of aliases) {
            if (stopped.signal.aborted) break
            await checkAlias(alias).catch(() => undefined)
          }
        }
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    ...registration,
    revoke,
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
