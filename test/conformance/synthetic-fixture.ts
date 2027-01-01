/**
 * The programmatic Plaud synthetic provider fixture for plugin-contract conformance.
 *
 * The fixture is built with the public `syntheticProviderFixture(...)` factory and keeps the plugin's two synthetic
 * account profiles separate. Plaud's server is read only, so every raw MCP tool is marked read only, `expectedEffects`
 * stays empty, and no provider-mutation expectation is invented for the local export file or the host-local dynamic
 * accounts. The adapter derives every answer from the mutable fixture state and the exact validated caller arguments.
 *
 * Pinned contract v0.8.3 does not pass controlled fixture options or MCP connection status to the host and its generic
 * worker does not expose the mock MCP tools through the plugin's `ctx.tool.list()` boundary. This module therefore
 * exposes the same adapter functions directly and accepts newer-kit `options` and `mcpStatus` values as opt-in controls.
 */
import {
  syntheticProviderFixture,
  type SyntheticAccountSpec,
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticFetchRequest,
  type SyntheticFetchResponse,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { serverName } from "../../src/provider/client.js"

const ALIASES = ["work", "personal"] as const
type Alias = (typeof ALIASES)[number]

const TOOL_NAMES = ["get_current_user", "list_files", "get_file", "get_note", "get_transcript"] as const
type ToolName = (typeof TOOL_NAMES)[number]

const TRANSCRIPT_BLOCKS = ["transaction", "transaction_polish", "outline", "mark_memo"] as const
type TranscriptBlock = (typeof TRANSCRIPT_BLOCKS)[number]

const AUDIO_BASE = "https://files.plaud.test/audio"

interface OwnerRecord {
  readonly id: string
  readonly nickname: string
}

interface TranscriptSegment {
  readonly start_time: number
  readonly end_time?: number
  readonly content?: string
  readonly speaker?: string
  readonly topic?: string
}

interface NoteTabRecord {
  readonly data_id: string
  readonly data_type: string
  readonly data_tab_name: string
  readonly data_content: string
  readonly data_error_code: number
}

interface RecordingRecord {
  readonly id: string
  readonly name: string
  readonly start_at: string
  readonly created_at: string
  readonly duration: number
  readonly audio: string
  readonly note_tabs: readonly NoteTabRecord[]
  readonly transcript: Readonly<Record<TranscriptBlock, readonly TranscriptSegment[]>>
}

interface AccountState {
  readonly owner: OwnerRecord
  readonly recordings: readonly RecordingRecord[]
}

interface FixtureState {
  readonly accounts: Readonly<Record<Alias, AccountState>>
}

const transcript = (prefix: string, topic: string, highlight: string): Record<TranscriptBlock, readonly TranscriptSegment[]> => ({
  transaction: [
    { start_time: 0, end_time: 4_000, content: `${prefix} hello.`, speaker: "Alice" },
    { start_time: 5_000, end_time: 9_000, content: `${prefix} details.`, speaker: "Bob" },
    { start_time: 10_000, end_time: 12_000, content: `${prefix} closing.`, speaker: "Alice" },
  ],
  transaction_polish: [{ start_time: 0, end_time: 12_000, content: `${prefix} polished summary.`, speaker: "Alice" }],
  outline: [{ start_time: 0, end_time: 12_000, topic }],
  mark_memo: [{ start_time: 1_000, end_time: 2_000, content: highlight }],
})

const noteTab = (recordingId: string, content: string): NoteTabRecord => ({
  data_id: `${recordingId}-note`,
  data_type: "auto_sum_note",
  data_tab_name: "Summary",
  data_content: content,
  data_error_code: 0,
})

const recording = (
  id: string,
  name: string,
  start: string,
  seconds: number,
  note: string,
  prefix: string,
  topic: string,
  highlight: string,
): RecordingRecord => ({
  id,
  name,
  start_at: start,
  created_at: start,
  duration: seconds * 1_000,
  audio: `fixture audio ${id}\n`,
  note_tabs: [noteTab(id, note)],
  transcript: transcript(prefix, topic, highlight),
})

function createState(): FixtureState {
  return {
    accounts: {
      work: {
        owner: { id: "user-work", nickname: "Ana" },
        recordings: [
          recording("w-1", "Weekly sync", "2026-11-02T09:00:00", 63, "- Fixture note work w-1.", "Work", "Work planning", "Work highlight"),
          recording("w-2", "Customer call", "2026-11-03T10:00:00", 125, "- Fixture note work w-2.", "Customer", "Customer topics", "Customer highlight"),
        ],
      },
      personal: {
        owner: { id: "user-personal", nickname: "Sam" },
        recordings: [
          recording("p-1", "Weekly sync", "2026-11-02T09:00:00", 45, "- Fixture note personal p-1.", "Personal", "Personal planning", "Personal highlight"),
          recording("p-2", "Grocery list", "2026-11-05T18:00:00", 30, "- Fixture note personal p-2.", "Grocery", "Grocery topics", "Grocery highlight"),
        ],
      },
    },
  }
}

function createAccounts(): SyntheticAccountSpec[] {
  return [
    { alias: "work", profile: {}, credential: "synthetic-plaud-work" },
    { alias: "personal", profile: {}, credential: "synthetic-plaud-personal" },
  ]
}

function createMcpTools(): SyntheticMcpTool[] {
  return [
    { name: "get_current_user", mutating: false, arguments: {} },
    { name: "list_files", mutating: false, arguments: { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 20 } },
    { name: "get_file", mutating: false, arguments: { file_id: "w-1" } },
    { name: "get_note", mutating: false, arguments: { file_id: "w-1" } },
    { name: "get_transcript", mutating: false, arguments: { file_id: "w-1", block: "transaction", limit: 500 } },
  ]
}

function createInputs(): Record<string, Record<string, unknown>> {
  return {
    status: {},
    accounts_list: {},
    accounts_add: { alias: "fixturetemp", label: "Fixture temporary" },
    accounts_remove: { alias: "fixturetemp" },
    probe: { source: "recordings" },
    events_list: { source: "recordings", since: "2026-11-01T00:00:00.000Z", limit: 1 },
    recent: { limit: 2 },
    plan_export: { recordingId: "w-1", kind: "note" },
  }
}

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord => typeof value === "object" && value !== null && !Array.isArray(value)

function invalid(what: string): never {
  throw new Error(`INPUT_INVALID: ${what}. Next step: pass valid synthetic Plaud fixture arguments.`)
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return "undefined"
  if (value === null) return "null"
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`
  if (typeof value === "object") {
    const record = value as JsonRecord
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value)) deepFreeze(child, seen)
  return Object.freeze(value)
}

function copiedJson(value: unknown, what: string): unknown {
  try {
    return structuredClone(value)
  } catch {
    invalid(`${what} must be JSON-serializable`)
  }
}

function exactKeys(value: JsonRecord, keys: readonly string[], what: string): void {
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    invalid(`${what} must have exactly the keys ${expected.join(", ")}`)
  }
}

function allowedKeys(value: JsonRecord, keys: readonly string[], what: string): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) invalid(`${what} does not accept key ${key}`)
  }
}

function textField(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim() === "" || value.trim() !== value || /[\p{Cc}\p{Cf}]/u.test(value)) {
    invalid(`${what} must be a non-empty trimmed string without control characters`)
  }
  return value
}

function exactArguments(args: unknown, tool: ToolName, allowed: readonly string[], required: readonly string[] = []): JsonRecord {
  if (!isRecord(args)) invalid(`${tool} arguments must be an object`)
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) invalid(`${tool} does not accept argument ${key}`)
  }
  for (const key of required) {
    if (!Object.hasOwn(args, key)) invalid(`${tool} requires argument ${key}`)
  }
  return args
}

function textArgument(args: JsonRecord, key: string): string {
  const value = args[key]
  if (typeof value !== "string" || value.trim() === "") invalid(`${key} must be a non-empty string`)
  return value
}

function calendarDate(year: number, month: number, day: number): number | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return undefined
  const stamp = Date.UTC(year, month - 1, day)
  const date = new Date(stamp)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined
  return stamp
}

function isoDate(value: unknown, key: string): string {
  if (typeof value !== "string") invalid(`${key} must be a UTC date in YYYY-MM-DD form`)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match === null) invalid(`${key} must be a UTC date in YYYY-MM-DD form`)
  const stamp = calendarDate(Number(match[1]), Number(match[2]), Number(match[3]))
  if (stamp === undefined) invalid(`${key} must be a real calendar date`)
  return value
}

function wholeNumber(value: unknown, key: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    invalid(`${key} must be a whole number from ${minimum} to ${maximum}`)
  }
  return value
}

function parsePlaudTime(value: unknown, what: string): number {
  if (typeof value !== "string") invalid(`${what} must be a Plaud ISO timestamp`)
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(value)
  if (match === null) invalid(`${what} must be a Plaud ISO timestamp without a zone`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (calendarDate(year, month, day) === undefined || hour > 23 || minute > 59 || second > 59) {
    invalid(`${what} must be a real calendar date and time`)
  }
  const millis = match[7] === undefined ? 0 : Number(match[7].padEnd(3, "0"))
  return Date.UTC(year, month - 1, day, hour, minute, second, millis)
}

function validateTranscriptSegments(block: TranscriptBlock, segments: unknown, what: string): void {
  if (!Array.isArray(segments) || segments.length === 0) invalid(`${what}.${block} must be a non-empty list`)
  for (const [index, raw] of segments.entries()) {
    if (!isRecord(raw)) invalid(`${what}.${block}[${index}] must be an object`)
    const where = `${what}.${block}[${index}]`
    if (block === "outline") {
      exactKeys(raw, ["start_time", "end_time", "topic"], where)
      const start = wholeNumber(raw["start_time"], `${where}.start_time`, 0)
      const end = wholeNumber(raw["end_time"], `${where}.end_time`, start)
      if (end < start) invalid(`${where}.end_time must not be before start_time`)
      textField(raw["topic"], `${where}.topic`)
      continue
    }
    if (block === "mark_memo") {
      exactKeys(raw, ["start_time", "end_time", "content"], where)
      const start = wholeNumber(raw["start_time"], `${where}.start_time`, 0)
      const end = wholeNumber(raw["end_time"], `${where}.end_time`, start)
      if (end < start) invalid(`${where}.end_time must not be before start_time`)
      textField(raw["content"], `${where}.content`)
      continue
    }
    exactKeys(raw, ["start_time", "end_time", "content", "speaker"], where)
    const start = wholeNumber(raw["start_time"], `${where}.start_time`, 0)
    const end = wholeNumber(raw["end_time"], `${where}.end_time`, start)
    if (end < start) invalid(`${where}.end_time must not be before start_time`)
    textField(raw["content"], `${where}.content`)
    textField(raw["speaker"], `${where}.speaker`)
  }
}

function validateState(state: Record<string, unknown>): FixtureState {
  if (!isRecord(state)) invalid("fixture state must be an object")
  exactKeys(state, ["accounts"], "fixture state")
  const accounts = state["accounts"]
  if (!isRecord(accounts)) invalid("fixture state accounts must be an object")
  exactKeys(accounts, ALIASES, "fixture state accounts")
  for (const alias of ALIASES) {
    const account = accounts[alias]
    if (!isRecord(account)) invalid(`fixture state account ${alias} must be an object`)
    exactKeys(account, ["owner", "recordings"], `fixture state account ${alias}`)
    const owner = account["owner"]
    if (!isRecord(owner)) invalid(`fixture state account ${alias} owner must be an object`)
    exactKeys(owner, ["id", "nickname"], `fixture state account ${alias} owner`)
    textField(owner["id"], `fixture state account ${alias} owner.id`)
    textField(owner["nickname"], `fixture state account ${alias} owner.nickname`)
    const recordings = account["recordings"]
    if (!Array.isArray(recordings) || recordings.length === 0) invalid(`fixture state account ${alias} recordings must be a non-empty list`)
    const ids = new Set<string>()
    for (const [index, item] of recordings.entries()) {
      if (!isRecord(item)) invalid(`fixture state account ${alias} recording ${index} must be an object`)
      const where = `fixture state account ${alias} recording ${index}`
      exactKeys(item, ["id", "name", "start_at", "created_at", "duration", "audio", "note_tabs", "transcript"], where)
      const id = item["id"]
      if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id) || ids.has(id)) {
        invalid(`${where}.id must be a unique safe recording id`)
      }
      ids.add(id)
      textField(item["name"], `${where}.name`)
      parsePlaudTime(item["start_at"], `${where}.start_at`)
      parsePlaudTime(item["created_at"], `${where}.created_at`)
      wholeNumber(item["duration"], `${where}.duration`, 0)
      if (typeof item["audio"] !== "string" || item["audio"].length === 0) invalid(`${where}.audio must be a non-empty string`)
      const noteTabs = item["note_tabs"]
      if (!Array.isArray(noteTabs) || noteTabs.length === 0) invalid(`${where}.note_tabs must be a non-empty list`)
      const tabIds = new Set<string>()
      for (const [tabIndex, tab] of noteTabs.entries()) {
        if (!isRecord(tab)) invalid(`${where}.note_tabs[${tabIndex}] must be an object`)
        const tabWhere = `${where}.note_tabs[${tabIndex}]`
        exactKeys(tab, ["data_id", "data_type", "data_tab_name", "data_content", "data_error_code"], tabWhere)
        const tabId = textField(tab["data_id"], `${tabWhere}.data_id`)
        if (tabIds.has(tabId)) invalid(`${tabWhere}.data_id must be unique in the recording`)
        tabIds.add(tabId)
        textField(tab["data_type"], `${tabWhere}.data_type`)
        textField(tab["data_tab_name"], `${tabWhere}.data_tab_name`)
        textField(tab["data_content"], `${tabWhere}.data_content`)
        wholeNumber(tab["data_error_code"], `${tabWhere}.data_error_code`, 0)
      }
      const transcriptRecord = item["transcript"]
      if (!isRecord(transcriptRecord)) invalid(`${where}.transcript must be an object`)
      exactKeys(transcriptRecord, TRANSCRIPT_BLOCKS, `${where}.transcript`)
      for (const block of TRANSCRIPT_BLOCKS) validateTranscriptSegments(block, transcriptRecord[block], `${where}.transcript`)
    }
  }
  return state as unknown as FixtureState
}

function accountOf(account: unknown): string {
  if (typeof account !== "string" || !(ALIASES as readonly string[]).includes(account)) {
    invalid(`account ${JSON.stringify(account)} is not one of the fixture accounts`)
  }
  return account
}

function recordingOf(state: FixtureState, account: Alias, fileId: string): RecordingRecord {
  const found = state.accounts[account].recordings.find((item) => item.id === fileId)
  if (found === undefined) invalid(`Plaud has no recording ${fileId} on the ${account} account`)
  return found
}

function filePayload(state: FixtureState, account: Alias, fileId: string): JsonRecord {
  const item = recordingOf(state, account, fileId)
  return {
    id: item.id,
    name: item.name,
    created_at: item.created_at,
    start_at: item.start_at,
    duration: item.duration,
    presigned_url: `${AUDIO_BASE}/${account}/${item.id}.mp3`,
  }
}

/** Execute one of Plaud's five raw MCP tools against the mutable fixture state with strict account, server and argument routing. */
export async function callPlaudMcp(call: SyntheticMcpCall, context: SyntheticProviderContext): Promise<unknown> {
  if (!isRecord(call)) invalid("the mock MCP call must be an object")
  allowedKeys(call as unknown as JsonRecord, ["server", "account", "tool", "arguments"], "the mock MCP call")
  if (typeof call.tool !== "string" || !(TOOL_NAMES as readonly string[]).includes(call.tool)) {
    invalid(`the Plaud fixture has no tool ${String(call.tool)}`)
  }
  const tool = call.tool as ToolName
  if (typeof call.server !== "string" || call.server === "") invalid("the mock MCP server name is required")
  const rawAccount = Object.hasOwn(call, "account") ? call.account : context.account
  const account = accountOf(rawAccount) as Alias
  if (context.account !== undefined && context.account !== account) {
    invalid(`the MCP call account ${account} does not match the active account ${context.account}`)
  }
  if (call.server !== serverName(account)) {
    invalid(`the MCP server ${call.server} does not serve the ${account} account`)
  }
  const state = validateState(context.state)
  if (tool === "get_current_user") {
    exactArguments(call.arguments, tool, [])
    const owner = state.accounts[account].owner
    return { data: { id: owner.id, nickname: owner.nickname } }
  }
  if (tool === "list_files") {
    const args = exactArguments(call.arguments, tool, ["date_from", "date_to", "page", "page_size"])
    const from = args["date_from"] === undefined ? Number.NEGATIVE_INFINITY : Date.parse(`${isoDate(args["date_from"], "date_from")}T00:00:00Z`)
    const to = args["date_to"] === undefined ? Number.POSITIVE_INFINITY : Date.parse(`${isoDate(args["date_to"], "date_to")}T23:59:59.999Z`)
    if (from > to) invalid("date_from must not be after date_to")
    const page = args["page"] === undefined ? 1 : wholeNumber(args["page"], "page", 1)
    const pageSize = args["page_size"] === undefined ? 20 : wholeNumber(args["page_size"], "page_size", 10)
    const all = state.accounts[account].recordings
      .filter((item) => {
        const time = parsePlaudTime(item.start_at, "fixture state recording start_at")
        return time >= from && time <= to
      })
      .sort((left, right) => parsePlaudTime(left.start_at, "fixture state recording start_at") - parsePlaudTime(right.start_at, "fixture state recording start_at") || left.id.localeCompare(right.id))
    const data = all.slice((page - 1) * pageSize, page * pageSize).map((item) => ({
      id: item.id,
      name: item.name,
      start_at: item.start_at,
      created_at: item.created_at,
      duration: item.duration,
    }))
    return { type: "files", data, page, page_size: pageSize }
  }
  if (tool === "get_file") {
    const args = exactArguments(call.arguments, tool, ["file_id"], ["file_id"])
    return filePayload(state, account, textArgument(args, "file_id"))
  }
  if (tool === "get_note") {
    const args = exactArguments(call.arguments, tool, ["file_id"], ["file_id"])
    const item = recordingOf(state, account, textArgument(args, "file_id"))
    return structuredClone(item.note_tabs)
  }
  const args = exactArguments(call.arguments, tool, ["file_id", "block", "limit", "cursor"], ["file_id"])
  const fileId = textArgument(args, "file_id")
  const item = recordingOf(state, account, fileId)
  const blockValue = args["block"] === undefined ? "transaction" : args["block"]
  if (typeof blockValue !== "string" || !(TRANSCRIPT_BLOCKS as readonly string[]).includes(blockValue)) {
    invalid(`block must be one of ${TRANSCRIPT_BLOCKS.join(", ")}`)
  }
  const block = blockValue as TranscriptBlock
  const limit = args["limit"] === undefined ? 50 : wholeNumber(args["limit"], "limit", 1, 500)
  let offset = 0
  if (args["cursor"] !== undefined) {
    if (typeof args["cursor"] !== "string" || !/^cur_\d+$/.test(args["cursor"])) invalid("cursor must be a fixture transcript cursor")
    const parsed = Number(args["cursor"].slice(4))
    if (!Number.isSafeInteger(parsed) || parsed < 0) invalid("cursor must be a fixture transcript cursor")
    offset = parsed
  }
  const all = item.transcript[block]
  if (offset >= all.length) invalid("cursor must be a fixture transcript cursor")
  const page = all.slice(offset, offset + limit)
  const next = offset + limit < all.length ? `cur_${offset + limit}` : null
  const envelope = {
    file_id: fileId,
    block,
    total: all.length,
    offset,
    limit,
    returned: page.length,
    next_cursor: next,
  }
  return block === "mark_memo" ? { ...envelope, marks: structuredClone(page) } : { ...envelope, segments: structuredClone(page) }
}

/** Serve the fixture's synthetic audio bytes for the exact signed-link path and account, with no effect or state write. */
export async function fetchPlaudAudio(request: SyntheticFetchRequest, context: SyntheticProviderContext): Promise<SyntheticFetchResponse> {
  if (!isRecord(request)) invalid("audio fetch must be an object")
  allowedKeys(request as unknown as JsonRecord, ["url", "method", "headers", "body", "json", "account"], "audio fetch request")
  if (typeof request.method !== "string" || request.method.toUpperCase() !== "GET") invalid("audio fetch must be a GET request")
  if (typeof request.body !== "string" || request.body !== "") invalid("audio fetch must not carry a body")
  if (request.json !== undefined && request.json !== null) invalid("audio fetch must not carry a JSON body")
  if (!isRecord(request.headers) || Object.values(request.headers).some((value) => typeof value !== "string")) {
    invalid("audio fetch headers must be a map of strings")
  }
  if (typeof request.url !== "string") invalid("audio fetch needs a URL")
  const url = URL.parse(request.url)
  if (url === null || url.origin !== "https://files.plaud.test" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    invalid("audio fetch URL is not a fixture audio URL")
  }
  const match = /^\/audio\/(work|personal)\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})\.mp3$/.exec(url.pathname)
  if (match === null) invalid("audio fetch URL is not a fixture audio URL")
  const account = match[1] as Alias
  if (request.account !== undefined && request.account !== account) invalid(`the audio fetch request account does not match the URL account ${account}`)
  if (context.account !== undefined && context.account !== account) invalid(`the audio fetch account ${account} does not match the active account ${context.account}`)
  const state = validateState(context.state)
  const item = recordingOf(state, account, match[2] ?? "")
  return {
    status: 200,
    headers: { "content-type": "audio/mpeg", "content-length": String(Buffer.byteLength(item.audio, "utf8")) },
    body: item.audio,
  }
}

/** The deterministic fake person's answer to a permission ask: refusal denies and every other probe approves. */
export function answerPlaudAsk(ask: SyntheticAsk): SyntheticAskDecision {
  return ask.probe === "refusal" ? "deny" : "approve"
}

function buildSpec(controls: {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, unknown>> | undefined
}): Record<string, unknown> {
  const spec: Record<string, unknown> = {
    plugin: "plaud",
    accounts: createAccounts(),
    state: createState(),
    inputs: createInputs(),
    expectedEffects: {},
    fetch: fetchPlaudAudio,
    mcp: { tools: createMcpTools(), call: callPlaudMcp },
    answerAsk: answerPlaudAsk,
  }
  if (controls.options !== undefined) spec["options"] = copiedJson(controls.options, "options")
  if (controls.mcpStatus !== undefined) spec["mcpStatus"] = copiedJson(controls.mcpStatus, "mcpStatus")
  return spec
}

function frozenContentProblems(value: unknown, path: string, ancestors: WeakSet<object>): string[] {
  if (value === null || typeof value !== "object") {
    if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") return [`${path} is not JSON data`]
    return []
  }
  if (ancestors.has(value)) return [`${path} contains a cycle`]
  ancestors.add(value)
  const problems: string[] = []
  if (!Object.isFrozen(value)) problems.push(`${path} is not frozen`)
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) problems.push(`${path} has an unexpected prototype`)
  } else if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    problems.push(`${path} has an unexpected prototype`)
  }
  if (Object.getOwnPropertySymbols(value).length > 0) problems.push(`${path} has symbol keys`)
  for (const name of Object.getOwnPropertyNames(value)) {
    if (Array.isArray(value) && name === "length") continue
    if (Array.isArray(value) && !/^(?:0|[1-9]\d*)$/.test(name)) {
      problems.push(`${path}.${name} is not an array index`)
      continue
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, name)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) {
      problems.push(`${path}.${name} must be a data descriptor`)
      continue
    }
    if (descriptor.writable !== false || descriptor.configurable !== false || descriptor.enumerable !== true) {
      problems.push(`${path}.${name} must be a frozen enumerable data property`)
    }
    problems.push(...frozenContentProblems(descriptor.value, `${path}.${name}`, ancestors))
  }
  if (Array.isArray(value)) {
    const length = Object.getOwnPropertyDescriptor(value, "length")
    if (length === undefined || !("value" in length) || length.writable !== false || length.configurable !== false || length.enumerable !== false) {
      problems.push(`${path}.length must be a frozen data property`)
    }
  }
  ancestors.delete(value)
  return problems
}

function fixtureProblems(fixture: SyntheticProviderFixture, reference: Record<string, unknown>): string[] {
  const actual = fixture as unknown as Record<string, unknown>
  const problems: string[] = []
  if (!Object.isFrozen(actual)) problems.push("fixture is not frozen")
  if (Object.getOwnPropertySymbols(actual).length > 0) problems.push("fixture has symbol keys")
  if (Object.getPrototypeOf(actual) !== Object.prototype && Object.getPrototypeOf(actual) !== null) problems.push("fixture has an unexpected prototype")
  const allowed = new Set(["kind", "plugin", "accounts", "state", "inputs", "expectedEffects", "options", "mcpStatus"])
  const values = new Map<string, unknown>()
  for (const key of Object.getOwnPropertyNames(actual)) {
    if (!allowed.has(key)) problems.push(key)
    const descriptor = Object.getOwnPropertyDescriptor(actual, key)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) {
      problems.push(`${key} must be a data descriptor`)
      continue
    }
    if (descriptor.writable !== false || descriptor.configurable !== false || descriptor.enumerable !== true) {
      problems.push(`${key} must be a frozen enumerable data property`)
    }
    values.set(key, descriptor.value)
  }
  const required = ["kind", "plugin", "accounts", "state", "inputs", "expectedEffects"]
  for (const field of required) {
    if (!values.has(field)) problems.push(`missing ${field}`)
  }
  if (values.has("kind") && values.get("kind") !== "synthetic-provider-fixture") problems.push("kind")
  for (const field of ["plugin", "accounts", "state", "inputs", "expectedEffects"]) {
    if (values.has(field) && canonicalJson(values.get(field)) !== canonicalJson(reference[field])) problems.push(field)
  }
  if (values.has("options") && canonicalJson(values.get("options")) !== canonicalJson(reference["options"] ?? {})) problems.push("options")
  if (values.has("mcpStatus") && canonicalJson(values.get("mcpStatus")) !== canonicalJson(reference["mcpStatus"] ?? {})) problems.push("mcpStatus")
  for (const field of ["accounts", "state", "inputs", "expectedEffects", "options", "mcpStatus"]) {
    if (values.has(field)) problems.push(...frozenContentProblems(values.get(field), field, new WeakSet()))
  }
  return problems
}

/**
 * Create the trusted Plaud synthetic provider fixture through an injectable public factory. The optional controls add
 * the newer kit's plugin-specific non-secret options and controlled MCP connection statuses only when the caller opts in.
 * Every call builds a fresh independent reference and factory input, then checks the returned public fixture fields
 * without a local trust map so a separately loaded matching public factory keeps its caller-side identity.
 */
export function createFixture(
  factory: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture = syntheticProviderFixture,
  controls: {
    readonly options?: Readonly<Record<string, unknown>> | undefined
    readonly mcpStatus?: Readonly<Record<string, unknown>> | undefined
  } = {},
): SyntheticProviderFixture {
  const reference = deepFreeze(buildSpec(controls))
  const input = buildSpec(controls)
  const fixture = factory(input as unknown as SyntheticProviderFixtureSpec)
  if (typeof fixture !== "object" || fixture === null || Array.isArray(fixture)) {
    throw new Error("SYNTHETIC_FIXTURE_INVALID: the injected factory returned no fixture object. Next step: return the matching public factory value built from the supplied spec.")
  }
  const problems = fixtureProblems(fixture, reference)
  if (problems.length > 0) {
    throw new Error(`SYNTHETIC_FIXTURE_INVALID: the injected factory returned a fixture that does not match the Plaud fixture specification (${problems.join(", ")}). Next step: build the fixture from the supplied spec with the matching public factory.`)
  }
  return fixture
}
