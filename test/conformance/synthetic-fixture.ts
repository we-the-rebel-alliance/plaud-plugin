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

const ACCOUNTS: readonly SyntheticAccountSpec[] = [
  { alias: "work", profile: {}, credential: "synthetic-plaud-work" },
  { alias: "personal", profile: {}, credential: "synthetic-plaud-personal" },
]

const MCP_TOOLS: readonly SyntheticMcpTool[] = [
  { name: "get_current_user", mutating: false, arguments: {} },
  { name: "list_files", mutating: false, arguments: { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 20 } },
  { name: "get_file", mutating: false, arguments: { file_id: "w-1" } },
  { name: "get_note", mutating: false, arguments: { file_id: "w-1" } },
  { name: "get_transcript", mutating: false, arguments: { file_id: "w-1", block: "transaction", limit: 500 } },
]

const INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  status: {},
  accounts_list: {},
  accounts_add: { alias: "fixturetemp", label: "Fixture temporary" },
  accounts_remove: { alias: "fixturetemp" },
  probe: { source: "recordings" },
  events_list: { source: "recordings", since: "2026-11-01T00:00:00.000Z", limit: 1 },
  recent: { limit: 2 },
  plan_export: { recordingId: "w-1", kind: "note" },
}

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord => typeof value === "object" && value !== null && !Array.isArray(value)

function invalid(what: string): never {
  throw new Error(`INPUT_INVALID: ${what}. Next step: pass valid synthetic Plaud fixture arguments.`)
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

function isoDate(value: unknown, key: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid(`${key} must be a UTC date in YYYY-MM-DD form`)
  if (!Number.isFinite(Date.parse(`${value}T00:00:00Z`))) invalid(`${key} must be a real date`)
  return value
}

function wholeNumber(value: unknown, key: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    invalid(`${key} must be a whole number from ${minimum} to ${maximum}`)
  }
  return value
}

function parsePlaudTime(value: string): number {
  const parsed = Date.parse(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value) ? `${value}Z` : value)
  if (!Number.isFinite(parsed)) invalid("the fixture state holds an invalid recording timestamp")
  return parsed
}

function validateState(state: Record<string, unknown>): FixtureState {
  const accounts = state["accounts"]
  if (!isRecord(accounts)) invalid("fixture state accounts must be an object")
  const keys = Object.keys(accounts).sort()
  if (keys.length !== ALIASES.length || keys.some((key, index) => key !== [...ALIASES].sort()[index])) {
    invalid("fixture state must hold exactly the work and personal accounts")
  }
  for (const alias of ALIASES) {
    const account = accounts[alias]
    if (!isRecord(account)) invalid(`fixture state account ${alias} must be an object`)
    const owner = account["owner"]
    if (!isRecord(owner) || typeof owner["id"] !== "string" || owner["id"] === "" || typeof owner["nickname"] !== "string" || owner["nickname"] === "") {
      invalid(`fixture state account ${alias} owner is malformed`)
    }
    const recordings = account["recordings"]
    if (!Array.isArray(recordings)) invalid(`fixture state account ${alias} recordings must be a list`)
    const ids = new Set<string>()
    for (const [index, item] of recordings.entries()) {
      if (!isRecord(item)) invalid(`fixture state account ${alias} recording ${index} must be an object`)
      const id = item["id"]
      if (typeof id !== "string" || id.trim() !== id || id === "" || ids.has(id)) invalid(`fixture state account ${alias} has an invalid or duplicate recording id`)
      ids.add(id)
      if (typeof item["name"] !== "string" || typeof item["start_at"] !== "string" || typeof item["created_at"] !== "string" || typeof item["duration"] !== "number") {
        invalid(`fixture state account ${alias} recording ${id} metadata is malformed`)
      }
      parsePlaudTime(item["start_at"])
      parsePlaudTime(item["created_at"])
      if (!Number.isSafeInteger(item["duration"]) || item["duration"] < 0) invalid(`fixture state account ${alias} recording ${id} duration is malformed`)
      if (typeof item["audio"] !== "string") invalid(`fixture state account ${alias} recording ${id} audio is malformed`)
      const noteTabs = item["note_tabs"]
      if (!Array.isArray(noteTabs)) invalid(`fixture state account ${alias} recording ${id} note tabs must be a list`)
      for (const tab of noteTabs) {
        if (!isRecord(tab) || typeof tab["data_id"] !== "string" || typeof tab["data_type"] !== "string" || typeof tab["data_tab_name"] !== "string" || typeof tab["data_content"] !== "string" || typeof tab["data_error_code"] !== "number") {
          invalid(`fixture state account ${alias} recording ${id} note tab is malformed`)
        }
      }
      const transcriptRecord = item["transcript"]
      if (!isRecord(transcriptRecord)) invalid(`fixture state account ${alias} recording ${id} transcript must be an object`)
      for (const block of TRANSCRIPT_BLOCKS) {
        const segments = transcriptRecord[block]
        if (!Array.isArray(segments)) invalid(`fixture state account ${alias} recording ${id} lacks transcript block ${block}`)
        for (const segment of segments) {
          if (!isRecord(segment) || typeof segment["start_time"] !== "number") invalid(`fixture state account ${alias} recording ${id} transcript segment is malformed`)
        }
      }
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
  if (typeof call.tool !== "string" || !(TOOL_NAMES as readonly string[]).includes(call.tool)) {
    invalid(`the Plaud fixture has no tool ${String(call.tool)}`)
  }
  const tool = call.tool as ToolName
  if (typeof call.server !== "string" || call.server === "") invalid("the mock MCP server name is required")
  const account = accountOf(call.account ?? context.account) as Alias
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
    const to = args["date_to"] === undefined ? Number.POSITIVE_INFINITY : Date.parse(`${isoDate(args["date_to"], "date_to")}T23:59:59Z`)
    if (from > to) invalid("date_from must not be after date_to")
    const page = args["page"] === undefined ? 1 : wholeNumber(args["page"], "page", 1)
    const pageSize = args["page_size"] === undefined ? 20 : wholeNumber(args["page_size"], "page_size", 10)
    const all = state.accounts[account].recordings
      .filter((item) => {
        const time = parsePlaudTime(item.start_at)
        return time >= from && time <= to
      })
      .sort((left, right) => parsePlaudTime(left.start_at) - parsePlaudTime(right.start_at) || left.id.localeCompare(right.id))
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
  const blockValue = args["block"] ?? "transaction"
  if (typeof blockValue !== "string" || !(TRANSCRIPT_BLOCKS as readonly string[]).includes(blockValue)) {
    invalid(`block must be one of ${TRANSCRIPT_BLOCKS.join(", ")}`)
  }
  const block = blockValue as TranscriptBlock
  const limit = args["limit"] === undefined ? 50 : wholeNumber(args["limit"], "limit", 1, 500)
  let offset = 0
  if (args["cursor"] !== undefined) {
    if (typeof args["cursor"] !== "string" || !/^cur_\d+$/.test(args["cursor"])) invalid("cursor must be a fixture transcript cursor")
    offset = Number(args["cursor"].slice(4))
  }
  const all = item.transcript[block]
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
  if (!isRecord(request) || String(request.method).toUpperCase() !== "GET") invalid("audio fetch must be a GET request")
  if (typeof request.url !== "string") invalid("audio fetch needs a URL")
  const url = URL.parse(request.url)
  if (url === null || url.origin !== "https://files.plaud.test" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    invalid("audio fetch URL is not a fixture audio URL")
  }
  const match = /^\/audio\/(work|personal)\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})\.mp3$/.exec(url.pathname)
  if (match === null) invalid("audio fetch URL is not a fixture audio URL")
  const account = match[1] as Alias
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

/**
 * Create the trusted Plaud synthetic provider fixture through an injectable public factory. The optional controls add
 * the newer kit's plugin-specific non-secret options and controlled MCP connection statuses only when the caller opts in.
 */
export function createFixture(
  factory: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture = syntheticProviderFixture,
  controls: {
    readonly options?: Readonly<Record<string, unknown>> | undefined
    readonly mcpStatus?: Readonly<Record<string, unknown>> | undefined
  } = {},
): SyntheticProviderFixture {
  const spec: Record<string, unknown> = {
    plugin: "plaud",
    accounts: ACCOUNTS,
    state: createState(),
    inputs: INPUTS,
    expectedEffects: {},
    fetch: fetchPlaudAudio,
    mcp: { tools: MCP_TOOLS, call: callPlaudMcp },
    answerAsk: answerPlaudAsk,
  }
  if (controls.options !== undefined) spec["options"] = controls.options
  if (controls.mcpStatus !== undefined) spec["mcpStatus"] = controls.mcpStatus
  return factory(spec as unknown as SyntheticProviderFixtureSpec)
}
