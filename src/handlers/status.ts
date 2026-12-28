/**
 * `status`: what a person and an app read before anything else. It carries no content and no credential.
 *
 * The answer is the contract's `statusAnswer`, built from the manifest, the versions, one entry per alias, the problems
 * setup recorded and what `call.unguardedAgents()` answered. Each ready account's owner is read from Plaud through the
 * provider and kept for the pages; a read that fails leaves the owner out instead of failing status. Each status list
 * goes to the account recorder, and the call's `traceparent` and `tracestate` travel with it, so an `account.*@1` event
 * continues the host's trace instead of starting one.
 */
import { accountStatuses, createAccountTelemetry, statusAnswer, STATUS_SCHEMA, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { TOOLS } from "../provider/client.js"
import { ownerOf } from "../provider/owner.js"
import { rememberOwner } from "./account-binding.js"
import { EMPTY } from "./shared.js"
import { currentAccounts, type HandlerRuntime } from "./runtime.js"

/** `status`: name, version, host, state, one entry per alias with its signed-in owner, unguarded agents and a next step. */
export function statusHandler(runtime: HandlerRuntime): MethodHandler {
  // One recorder for the plugin's lifetime: it writes an account event only when that account's state changes.
  const accountEvents = createAccountTelemetry(runtime.manifest, { version: runtime.version })
  return {
    description:
      "Read the Plaud plugin's version, supported OpenCode host, each account alias with its signed-in owner, " +
      "unguarded agents and next step. Takes no input and needs no account; use before reads when sign-in or setup is unclear.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input, call) {
      const accounts = currentAccounts(runtime)
      const signals: Record<string, AccountSignal> = {}
      for (const account of accounts) {
        const signal = await runtime.accountSignal(account.alias)
        const owner = await ownerFor(runtime, account.alias, signal, call)
        signals[account.alias] = { ...signal, ...(owner === undefined ? {} : { owner }) }
      }
      const statuses = accountStatuses(accounts, signals)
      await runtime.onStatusUpdate?.(statuses)
      accountEvents.record(statuses, {
        traceparent: call.traceparent,
        ...(call.tracestate === undefined ? {} : { tracestate: call.tracestate }),
      })
      return statusAnswer({
        manifest: runtime.manifest,
        version: runtime.version,
        hostVersion: runtime.hostVersion,
        accounts: statuses,
        problems: runtime.accountProblems,
        // A failed agent list is unknown, never zero: statusAnswer turns `{ ok: false, error }` into a problem.
        unguardedAgents: await call.unguardedAgents(),
      })
    },
  }
}

/**
 * One account's signed-in owner: read from Plaud while the account is ready, so status names who it is without a
 * person probing first. A failed read leaves the owner out rather than failing status, and falls back to the one a
 * probe or an earlier status kept.
 */
async function ownerFor(runtime: HandlerRuntime, account: string, signal: AccountSignal, call: MethodCall): Promise<Owner | undefined> {
  const kept = runtime.owners.get(account)
  if (signal.state !== "ready") return kept
  try {
    const before = runtime.revisions.get(account)
    const captured = await runtime.persistedOwners?.capture(account)
    const owner = ownerOf(await runtime.provider.read(account, TOOLS.user, {}, call))
    if (runtime.revisions.get(account) !== before) return await runtime.persistedOwners?.get(account)
    if (owner !== undefined) rememberOwner(runtime, account, owner, captured)
    return owner ?? kept ?? (await runtime.persistedOwners?.get(account))
  } catch {
    return kept ?? (await runtime.persistedOwners?.get(account))
  }
}
