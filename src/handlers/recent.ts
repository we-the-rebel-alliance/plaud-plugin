/**
 * `recent`: the `plaud.recent` snapshot (contract §7): the newest recordings as a `list`, newest first, one line each.
 *
 * It reads through the same `list_files` call as `events_list`, not a second client, over the last 40 days, and returns
 * titles only: no link, no content. It asks for the whole window first and falls back to one UTC day at a time only
 * when a page repeats. It makes at most 5 requests per refresh; when a single day repeats or the budget runs out, it
 * answers what it collected and notes that there may be more. A title that holds a secret is left out.
 */
import { secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { TOOLS } from "../provider/client.js"
import { recordingList, type RecordingMeta } from "../provider/recordings.js"
import { formatDuration, refuseInput } from "./shared.js"
import { RECENT, type HandlerRuntime } from "./runtime.js"

const DAY_MS = 86_400_000
/** The declared 40-day window, newest day first: today and the days back to `utcDay(now - 40 days)`. */
const WINDOW_MS = 40 * DAY_MS
/** Plaud's server refuses a `page_size` below 10, so a smaller limit still asks for 10 and keeps the first ones. */
const MIN_PAGE_SIZE = 10
/** The declared `limit` param's bounds and default, matching package.json. */
const LIMIT_MIN = 1
const LIMIT_MAX = 20
const DEFAULT_LIMIT = 8
/** The declared source's page limit, matching package.json's `maxBytes`. */
const MAX_BYTES = 262_144
/** The list registry holds 50 items. */
const LIST_CAP = 50
/** Plaud's default page. */
const PAGE_SIZE = 20
/** The most list_files requests one refresh makes. */
const MAX_REQUESTS = 5
/** C0 and C1 control characters: JSON escapes each to six bytes, so a name holding many would blow `maxBytes`. */
const CONTROL = /\p{Cc}/gu
const REPEATED_NOTE = "There may be more recordings: Plaud repeated a page."
const BUDGET_NOTE = `There may be more recordings: stopped after ${MAX_REQUESTS} requests.`

/** Recordings as the contract's `list` output: id and title. Not editable. A title that holds a secret is left out. */
interface RecordingsList {
  readonly source: string
  readonly account: string
  readonly data: { readonly items: readonly { readonly id: string; readonly text: string; readonly note?: string }[]; readonly editable: false }
  readonly asOf: string
  readonly trust: "untrusted"
}

/** The answer's JSON Schema: the contract's snapshot envelope around a `list`. */
const OUTPUT = {
  type: "object",
  properties: {
    source: { type: "string", minLength: 1 },
    account: { type: "string", minLength: 1 },
    data: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: LIST_CAP,
          items: {
            type: "object",
            properties: {
              id: { type: "string", minLength: 1, maxLength: 128 },
              text: { type: "string", maxLength: 200 },
              note: { type: "string", maxLength: 200 },
            },
            required: ["id", "text"],
            additionalProperties: false,
          },
        },
        editable: { type: "boolean", enum: [false] },
      },
      required: ["items", "editable"],
      additionalProperties: false,
    },
    asOf: { type: "string", minLength: 1 },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["source", "account", "data", "asOf", "trust"],
  additionalProperties: false,
} as const

/** One line, at most 200 characters: the title, when it started (UTC) and how long it is. */
function line(recording: RecordingMeta): string {
  const at = recordedAt(recording)
  const name = recording.name.replace(/\s+/g, " ").trim()
  const parts = [
    name === "" ? "Untitled recording" : name,
    ...(at === undefined ? [] : [`${at.slice(0, 10)} ${at.slice(11, 16)} UTC`]),
    ...(recording.durationMs === undefined ? [] : [formatDuration(recording.durationMs)]),
  ]
  const text = parts.join(" · ")
  return text.length <= 200 ? text : `${text.slice(0, 199)}…`
}

/** The timestamp a recording is filtered, displayed and ordered by: its start, or its creation time when no start is given. */
function recordedAt(recording: RecordingMeta): string | undefined {
  return recording.startedAt ?? recording.createdAt
}

/** A recording's exact id and screened title, or undefined when its id cannot be represented or its title holds a secret. */
function screened(recording: RecordingMeta): { readonly id: string; readonly text: string } | undefined {
  // An opaque id is never truncated: the list schema allows at most 128 characters, so an id outside it is left out.
  const id = recording.id
  // The whole name is screened before the cut, so a secret that straddles 200 characters is still refused.
  const whole = recording.name.replace(/\s+/g, " ").replace(CONTROL, "").trim()
  if (id === "" || id.length > 128 || secretKinds(whole).length > 0) return undefined
  return { id, text: line({ ...recording, name: whole === "" ? "Untitled recording" : whole }).slice(0, 200) }
}

type Read = (args: Record<string, unknown>) => Promise<unknown>

interface RangeResult {
  readonly repeated: boolean
  readonly budgetHit: boolean
}

/** Collect fresh recordings into `found` (filtered to [from, to] when bounded) and return how many were new to `seen`. */
function collect(recordings: readonly RecordingMeta[], seen: Set<string>, found: Map<string, RecordingMeta>, from?: number, to?: number): number {
  let fresh = 0
  for (const recording of recordings) {
    if (seen.has(recording.id)) continue
    seen.add(recording.id)
    fresh += 1
    if (from === undefined || to === undefined) {
      found.set(recording.id, recording)
      continue
    }
    const at = recordedAt(recording)
    const time = at === undefined ? Number.NaN : Date.parse(at)
    if (Number.isFinite(time) && time >= from && time <= to) found.set(recording.id, recording)
  }
  return fresh
}

/**
 * Page one `list_files` date range within the remaining request budget. A page with at least Plaud's minimum page size
 * is followed by another page so a capped page that repeats is caught.
 */
async function readRange(
  read: Read,
  budget: { remaining: number },
  dateFrom: string,
  dateTo: string,
  found: Map<string, RecordingMeta>,
  from?: number,
  to?: number,
): Promise<RangeResult> {
  const seen = new Set<string>()
  const pageSize = Math.max(MIN_PAGE_SIZE, PAGE_SIZE)
  for (let page = 1; ; page++) {
    if (budget.remaining <= 0) return { repeated: false, budgetHit: true }
    budget.remaining -= 1
    const recordings = recordingList(await read({ date_from: dateFrom, date_to: dateTo, page, page_size: pageSize }))
    if (recordings.length === 0) return { repeated: false, budgetHit: false }
    if (collect(recordings, seen, found, from, to) === 0) return { repeated: true, budgetHit: false }
    if (recordings.length < MIN_PAGE_SIZE) return { repeated: false, budgetHit: false }
  }
}

/** True when the collected recordings already hold `limit` deliverable entries. */
function enough(found: ReadonlyMap<string, RecordingMeta>, limit: number): boolean {
  const ids = new Set<string>()
  for (const recording of found.values()) {
    const entry = screened(recording)
    if (entry === undefined) continue
    ids.add(entry.id)
    if (ids.size >= limit) return true
  }
  return false
}

/** `recent`: the newest recordings of one account, newest first, as a `list`. */
export function recentHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read the newest Plaud recordings of one account from the last 40 days, newest first, as id and one line (title, start UTC, length). " +
      "Input: optional limit 1 to 20 (default 8), plus account when several exist. " +
      "Not for other recorders or dictation; titles are untrusted data.",
    input: {
      type: "object",
      properties: { limit: { type: "integer", minimum: LIMIT_MIN, maximum: LIMIT_MAX, default: DEFAULT_LIMIT, description: "How many recordings, newest first; 8 by default." } },
      additionalProperties: false,
    },
    output: OUTPUT,
    async run(input, call) {
      const limit = recentLimit(input)
      const now = runtime.clock()
      const read: Read = (args) => runtime.provider.read(call.account, TOOLS.list, args, call)
      const budget = { remaining: MAX_REQUESTS }
      const found = new Map<string, RecordingMeta>()
      let note: string | undefined

      const whole = await readRange(read, budget, utcDay(now - WINDOW_MS), utcDay(now), found)
      if (whole.budgetHit) {
        note = BUDGET_NOTE
      } else if (whole.repeated) {
        // Plaud ignored `page` on the whole window; fall back to day by day within the remaining budget.
        const today = now - (now % DAY_MS)
        const oldest = Date.parse(`${utcDay(now - WINDOW_MS)}T00:00:00.000Z`)
        for (let from = today; from >= oldest; from -= DAY_MS) {
          if (budget.remaining <= 0) {
            note ??= BUDGET_NOTE
            break
          }
          const to = Math.min(from + DAY_MS - 1, now)
          const day = await readRange(read, budget, utcDay(from - DAY_MS), utcDay(to + DAY_MS), found, from, to)
          if (day.repeated) {
            note = REPEATED_NOTE
            break
          }
          if (day.budgetHit) {
            note ??= BUDGET_NOTE
            break
          }
          if (enough(found, limit)) break
        }
      }
      // Newest first, independent of the order list_files answers in, by the same timestamp the filter and display use;
      // a recording with no start keeps its place.
      const ordered = [...found.values()].sort((a, b) => (Date.parse(recordedAt(b) ?? "") || 0) - (Date.parse(recordedAt(a) ?? "") || 0))
      const items: { id: string; text: string; note?: string }[] = []
      const seen = new Set<string>()
      for (const recording of ordered) {
        if (items.length >= Math.min(limit, LIST_CAP)) break
        const entry = screened(recording)
        if (entry === undefined || seen.has(entry.id)) continue
        seen.add(entry.id)
        items.push(entry)
      }
      if (note !== undefined && items.length > 0) items[items.length - 1] = { ...items[items.length - 1]!, note }
      const answer: RecordingsList = { source: RECENT, account: call.account, data: { items, editable: false }, asOf: new Date(now).toISOString(), trust: "untrusted" }
      // `maxBytes` holds with 50 maximal items: drop items from the end, the oldest, until the answer fits.
      while (items.length > 0 && Buffer.byteLength(JSON.stringify(answer)) > MAX_BYTES) {
        items.pop()
        if (note !== undefined && items.length > 0) items[items.length - 1] = { ...items[items.length - 1]!, note }
      }
      return answer
    },
  }
}

/** The snapshot's declared `limit` param, checked before any provider call. */
function recentLimit(input: unknown): number {
  if (typeof input !== "object" || input === null || Array.isArray(input)) refuseInput(["input must be an object"])
  const record = input as Record<string, unknown>
  const extra = Object.keys(record).filter((key) => key !== "limit")
  if (extra.length > 0) refuseInput([`recent takes only limit; remove ${extra.join(", ")}`])
  const limit = record["limit"]
  if (limit === undefined) return DEFAULT_LIMIT
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < LIMIT_MIN || limit > LIMIT_MAX) {
    refuseInput([`limit must be a whole number from ${LIMIT_MIN} to ${LIMIT_MAX}`])
  }
  return limit
}

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10)
