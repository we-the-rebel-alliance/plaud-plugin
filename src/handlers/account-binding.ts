/**
 * The signed-in Plaud subject an export plan binds to, and the alias revision it binds with.
 *
 * An alias is reusable: OpenCode can sign a different Plaud account in under `work` between a plan and its commit, or
 * switch or revoke its credential while a read or download is in flight. The plan therefore binds the exact verified
 * subject id (as a digest, never the provider id itself) and the alias revision, and the commit re-checks both before
 * and after every asynchronous step.
 */
import { createHash } from "node:crypto"
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { OwnerCapture } from "../owner-cache.js"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { TOOLS, type ProviderCall } from "../provider/client.js"
import { ownerOf } from "../provider/owner.js"
import type { HandlerRuntime } from "./runtime.js"

/** What a plan binds: the alias, a digest of the exact Plaud subject, and the alias revision. */
export interface AccountBinding {
  readonly account: string
  readonly subject: string
  readonly revision: number
}

/** A digest of the exact provider subject id, so plan and cursor data never carry the provider id. */
export function subjectDigest(ownerId: string): string {
  return createHash("sha256").update(ownerId, "utf8").digest("hex")
}

function accountChanged(): never {
  throw new SourceError({
    code: "PLAN_INVALID",
    what: "the Plaud sign-in bound to this export plan changed since it was planned",
    next: "Plan the export again for the current sign-in, then commit the new planId.",
  })
}

function noOwner(account: string): never {
  throw new SourceError({
    code: "UNAVAILABLE",
    what: `Plaud did not name the signed-in user of the account "${account}"`,
    next: "Read status, and sign in to this account again if it shows a problem.",
  })
}

/** Keep a verified owner, bumping the alias revision when the subject changes. */
export function rememberOwner(
  runtime: HandlerRuntime,
  account: string,
  owner: Owner,
  captured?: OwnerCapture | undefined,
): void {
  const previous = runtime.owners.get(account)
  if (previous !== undefined && previous.id !== owner.id) runtime.revisions.bump(account)
  runtime.owners.set(account, owner)
  void runtime.persistedOwners?.remember(account, owner, captured)
}

/** Verify Plaud's signed-in user and bind the plan to its exact subject digest and current alias revision. */
export async function bindAccount(runtime: HandlerRuntime, account: string, call: ProviderCall): Promise<AccountBinding> {
  const before = runtime.revisions.get(account)
  const captured = await runtime.persistedOwners?.capture(account)
  const owner = ownerOf(await runtime.provider.read(account, TOOLS.user, {}, call))
  if (runtime.revisions.get(account) !== before) {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: "the Plaud account changed while its sign-in was being verified",
      next: "Retry once the sign-in is stable, then plan the export again.",
    })
  }
  if (owner === undefined) noOwner(account)
  rememberOwner(runtime, account, owner, captured)
  return { account, subject: subjectDigest(owner.id), revision: runtime.revisions.get(account) }
}

/** Refuse when the alias revision changed since the plan was bound; synchronous, for use around every await. */
export function assertRevision(runtime: HandlerRuntime, binding: AccountBinding): void {
  if (runtime.revisions.get(binding.account) !== binding.revision) accountChanged()
}

/** Re-verify the exact signed-in subject and revision around the identity read. */
export async function confirmBinding(runtime: HandlerRuntime, binding: AccountBinding, call: ProviderCall): Promise<void> {
  assertRevision(runtime, binding)
  const owner = ownerOf(await runtime.provider.read(binding.account, TOOLS.user, {}, call))
  assertRevision(runtime, binding)
  if (owner === undefined) noOwner(binding.account)
  if (subjectDigest(owner.id) !== binding.subject) accountChanged()
}
