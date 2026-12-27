/** Plaud's `get_current_user`: whose an account is, by the scheme the manifest declares (`plaud`). */
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { isRecord, nonEmpty } from "./client.js"

/** At most the contract's owner label length. */
const LABEL_MAX = 200
/** The contract's owner id includes the `plaud:` prefix, 6 characters, within 320. */
const SUBJECT_MAX = 314

/**
 * The exact subject id Plaud's `get_current_user` names: `id`, or `user_id` when `id` is absent. An address or an
 * e-mail field is never a subject, an id is never trimmed or case-folded, and a malformed id is refused rather than
 * repaired into a different subject.
 */
function subjectOf(user: Record<string, unknown>): string | undefined {
  for (const key of ["id", "user_id"] as const) {
    const value = user[key]
    if (value === undefined || value === null) continue
    if (typeof value !== "string" || value.length === 0 || value.length > SUBJECT_MAX) return undefined
    if (value.trim() !== value || /[\s\p{Cc}]/u.test(value)) return undefined
    return value
  }
  return undefined
}

/**
 * The signed-in account from `get_current_user`: `plaud:` and its exact subject id, and the e-mail as the label, or the
 * nickname, name or id when Plaud gives no e-mail. Undefined when Plaud gives no valid subject id; an e-mail never
 * substitutes for one.
 */
export function ownerOf(payload: unknown): Owner | undefined {
  const user = isRecord(payload) && isRecord(payload["data"]) ? payload["data"] : payload
  if (!isRecord(user)) return undefined
  const id = subjectOf(user)
  if (id === undefined) return undefined
  const email = nonEmpty(user["email"])?.toLowerCase()
  const label = email ?? nonEmpty(user["nickname"]) ?? nonEmpty(user["name"]) ?? id
  return { id: `plaud:${id}`, label: label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX) || id }
}
