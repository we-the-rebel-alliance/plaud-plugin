/** What every handler may read: setup's values, the provider, the clock, and the accounts' owners. */
import type {
  AccountProfile,
  AccountSignal,
  AccountStatus,
  DynamicAccountAddInput,
  DynamicAccountAddOutput,
  DynamicAccountRemoveInput,
  DynamicAccountRemoveOutput,
  DynamicAccountResult,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest, Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { ExportLocation } from "../export/gate.js"
import type { OwnerCapture } from "../owner-cache.js"
import type { Provider } from "../provider/client.js"

/** The declared events source's name: `plaud.recordings`' `input.source`. */
export const RECORDINGS = "recordings"

/** The declared snapshot source's name. */
export const RECENT = "recent"

/**
 * Each account's owner, as its last `probe`, `status` or cold-start `events_list` read it: one entry per account, never
 * shared between them. Status and the recordings pages name the same owner until one of them reads another.
 */
interface Owners {
  get(account: string): Owner | undefined
  set(account: string, owner: Owner): void
  delete(account: string): void
}

/** A fresh, empty record of owners: one per plugin instance. */
export function owners(): Owners {
  const kept = new Map<string, Owner>()
  return {
    get: (account) => kept.get(account),
    set: (account, owner) => void kept.set(account, owner),
    delete: (account) => void kept.delete(account),
  }
}

/**
 * Each alias's revision: it increments when the alias's sign-in is revoked or its verified owner changes, so a plan
 * bound to an alias can never be reused for a different sign-in.
 */
interface AliasRevisions {
  get(account: string): number
  bump(account: string): void
}

/** A fresh, empty record of alias revisions: one per plugin instance. */
export function aliasRevisions(): AliasRevisions {
  const kept = new Map<string, number>()
  return {
    get: (account) => kept.get(account) ?? 0,
    bump: (account) => void kept.set(account, (kept.get(account) ?? 0) + 1),
  }
}

/** Non-secret per-alias summary returned by `accounts_list`. */
export interface AccountListEntry {
  readonly account: string
  readonly server: string
  readonly integrationID?: string
  readonly credentialID?: string
  readonly label?: string
  readonly owner?: string
  readonly active: boolean
}

/** The export settings an export runs under. */
interface ExportSettings {
  readonly exportRoots: readonly string[]
  readonly maxAudioBytes: number
  readonly exportTimeoutMs: number
}

/** The live dynamic-account controls exposed to `accounts_add` and `accounts_remove`. */
interface DynamicAccountControls {
  add(input?: DynamicAccountAddInput): Promise<DynamicAccountResult<DynamicAccountAddOutput>>
  remove(input: DynamicAccountRemoveInput): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>>
}

/** The plugin state the handlers may read, built once in `setup`. */
export interface HandlerRuntime {
  /** The installed package name, which a page states. */
  readonly packageName: string
  /** The validated manifest. */
  readonly manifest: Manifest
  /** The package version, which `status` reports. */
  readonly version: string
  /** The OpenCode release the plugin runs on. */
  readonly hostVersion: string
  /** The accounts the options declare, in their order. */
  readonly accounts: readonly AccountProfile[]
  /** Live reader returning static and dynamic account profiles when dynamic accounts are active. */
  readonly getAccounts?: (() => readonly AccountProfile[]) | undefined
  /** Optional runtime controls for adding and removing dynamic accounts. */
  readonly dynamicAccounts?: DynamicAccountControls | undefined
  /** Optional hook notified with fresh statuses so the quiet skill surface updates immediately. */
  onStatusUpdate?(statuses: readonly AccountStatus[]): void | Promise<void>
  /** What registering the accounts could not do, for `status`. */
  readonly accountProblems: readonly string[]
  /** One alias's state, from OpenCode's MCP server list. */
  accountSignal(alias: string): Promise<AccountSignal>
  /** Optional non-secret connection summary for `accounts_list`, without mutating active credentials. */
  accountDetails?(alias: string): Promise<AccountListEntry>
  readonly provider: Provider
  readonly clock: () => number
  readonly settings: ExportSettings
  readonly location: ExportLocation
  /** The rules the host would evaluate for one call. */
  agentRules(agent: string): Promise<readonly import("../export/matcher.js").Rule[]>
  sessionRules(sessionID: string): Promise<readonly import("../export/matcher.js").Rule[]>
  readonly owners: Owners
  /** Optional credential-bound persisted owner cache for `status` right after restart. */
  readonly persistedOwners?:
    | {
        get(alias: string): Promise<Owner | undefined>
        capture(alias: string): Promise<OwnerCapture | undefined>
        remember(alias: string, owner: Owner, expected: OwnerCapture | undefined): Promise<void>
        clear(alias: string): Promise<void>
      }
    | undefined
  /** Each alias's revision, bumped when its sign-in or verified owner changes. */
  readonly revisions: AliasRevisions
}

/** The current active account profiles: live dynamic list when wired, else the static startup list. */
export function currentAccounts(runtime: HandlerRuntime): readonly AccountProfile[] {
  return runtime.getAccounts === undefined ? runtime.accounts : runtime.getAccounts()
}
