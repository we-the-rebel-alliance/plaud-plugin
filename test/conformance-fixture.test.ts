/**
 * Direct tests for the programmatic Plaud synthetic provider fixture.
 *
 * They prove the trusted fixture shape, the independent immutable reference and factory field and callback identity,
 * the opt-in newer-kit controls, the exact adapter answers derived from state and caller arguments for all five raw
 * MCP tools, read-only effect counts, complete state validation, strict alias and server routing, malformed-call
 * rejection, ordered refused and successful attempts through the captured factory adapter, and deterministic asks.
 * No generic worker, network, real account or model turn is involved.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticFetchRequest,
  type SyntheticMcpCall,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { describe, expect, it } from "vitest"
import { answerPlaudAsk, callPlaudMcp, createFixture, fetchPlaudAudio } from "./conformance/synthetic-fixture.js"

type Json = Record<string, unknown>

interface CapturedFixture {
  readonly fixture: SyntheticProviderFixture
  readonly spec: Json
}

function captureFixture(controls?: { readonly options?: Readonly<Record<string, unknown>>; readonly mcpStatus?: Readonly<Record<string, unknown>> }): CapturedFixture {
  let captured: Json | undefined
  const fixture = createFixture((spec) => {
    captured = spec as unknown as Json
    return syntheticProviderFixture(spec)
  }, controls)
  if (captured === undefined) throw new Error("the injected factory was not called")
  return { fixture, spec: captured }
}

function cloneJson<T>(value: T): T {
  return structuredClone(value)
}

function freezeDeep<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value)) freezeDeep(child, seen)
  return Object.freeze(value)
}

function snapshot(value: unknown): unknown {
  return typeof value === "object" && value !== null ? structuredClone(value) : value
}

function recordingsOf(state: Json, account: string): readonly Json[] {
  const accounts = state["accounts"] as Json
  const entry = accounts[account] as Json
  return entry["recordings"] as readonly Json[]
}

function createContext(state: Json, account: unknown, effects: SyntheticEffectInput[]): SyntheticProviderContext {
  return {
    state,
    ...(account === undefined ? {} : { account: account as string }),
    credentials: { work: "synthetic-plaud-work", personal: "synthetic-plaud-personal" },
    recordEffect(input) {
      effects.push(input)
    },
  }
}

interface McpAttempt {
  readonly [key: string]: unknown
  ok: boolean
  output?: unknown
  error?: string
}

interface FetchAttempt {
  readonly request: unknown
  ok: boolean
  response?: unknown
  error?: string
}

function createBoundary(spec: Json, state: Json) {
  const adapter = spec["mcp"] as { readonly call: typeof callPlaudMcp }
  const fetchAdapter = spec["fetch"] as typeof fetchPlaudAudio
  const mcpAttempts: McpAttempt[] = []
  const fetchAttempts: FetchAttempt[] = []
  const effects: SyntheticEffectInput[] = []
  return {
    mcpAttempts,
    fetchAttempts,
    effects,
    async mcp(rawCall: Json, contextAccount: unknown = rawCall["account"] ?? "work") {
      const rawSnapshot = snapshot(rawCall)
      const attempt: McpAttempt = {
        ...(typeof rawSnapshot === "object" && rawSnapshot !== null && !Array.isArray(rawSnapshot) ? (rawSnapshot as Json) : {}),
        server: Object.hasOwn(rawCall, "server") ? rawCall["server"] : undefined,
        account: Object.hasOwn(rawCall, "account") ? rawCall["account"] : undefined,
        tool: Object.hasOwn(rawCall, "tool") ? rawCall["tool"] : undefined,
        arguments: snapshot(rawCall["arguments"]),
        ok: false,
      }
      mcpAttempts.push(attempt)
      try {
        const output = await adapter.call(rawCall as unknown as SyntheticMcpCall, createContext(state, contextAccount, effects))
        attempt.ok = true
        attempt.output = snapshot(output)
        return { ok: true as const, output, attempt }
      } catch (error) {
        attempt.error = error instanceof Error ? error.message : String(error)
        return { ok: false as const, error, attempt }
      }
    },
    async fetch(rawRequest: Json, contextAccount: unknown = "work") {
      const attempt: FetchAttempt = { request: snapshot(rawRequest), ok: false }
      fetchAttempts.push(attempt)
      try {
        const response = await fetchAdapter(rawRequest as unknown as SyntheticFetchRequest, createContext(state, contextAccount, effects))
        attempt.ok = true
        attempt.response = snapshot(response)
        return { ok: true as const, response, attempt }
      } catch (error) {
        attempt.error = error instanceof Error ? error.message : String(error)
        return { ok: false as const, error, attempt }
      }
    },
  }
}

const ACCOUNT_SPECS = [
  { alias: "work", profile: {}, credential: "synthetic-plaud-work" },
  { alias: "personal", profile: {}, credential: "synthetic-plaud-personal" },
]

const TOOL_SPECS = [
  { name: "get_current_user", mutating: false, arguments: {} },
  { name: "list_files", mutating: false, arguments: { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 20 } },
  { name: "get_file", mutating: false, arguments: { file_id: "w-1" } },
  { name: "get_note", mutating: false, arguments: { file_id: "w-1" } },
  { name: "get_transcript", mutating: false, arguments: { file_id: "w-1", block: "transaction", limit: 500 } },
]

const INPUT_SPEC = {
  status: {},
  accounts_list: {},
  accounts_add: { alias: "fixturetemp", label: "Fixture temporary" },
  accounts_remove: { alias: "fixturetemp" },
  probe: { source: "recordings" },
  events_list: { source: "recordings", since: "2026-11-01T00:00:00.000Z", limit: 1 },
  recent: { limit: 2 },
  plan_export: { recordingId: "w-1", kind: "note" },
}

describe("the programmatic Plaud synthetic fixture", () => {
  it("is trusted, free of shared mutable references, and matches its independent factory fields and callbacks", () => {
    const { fixture, spec } = captureFixture()
    expect(isTrustedSyntheticFixture(fixture)).toBe(true)
    expect(fixture.kind).toBe("synthetic-provider-fixture")
    expect(fixture.plugin).toBe("plaud")
    expect(fixture.accounts).toEqual(ACCOUNT_SPECS)
    for (const account of fixture.accounts) expect(account.credential).toMatch(/^synthetic-/)
    expect(fixture.expectedEffects).toEqual({})
    expect(fixture.inputs).toEqual(INPUT_SPEC)
    expect(Object.isFrozen(fixture.state)).toBe(true)
    expect(Object.isFrozen(fixture.inputs)).toBe(true)

    expect(spec["plugin"]).toBe("plaud")
    expect(spec["accounts"]).toEqual(ACCOUNT_SPECS)
    expect(spec["state"]).toEqual(fixture.state)
    expect(spec["inputs"]).toEqual(INPUT_SPEC)
    expect(spec["expectedEffects"]).toEqual({})
    expect(spec["fetch"]).toBe(fetchPlaudAudio)
    expect((spec["mcp"] as Json)["call"]).toBe(callPlaudMcp)
    expect((spec["mcp"] as Json)["tools"]).toEqual(TOOL_SPECS)
    expect(spec["answerAsk"]).toBe(answerPlaudAsk)
    expect(spec).not.toHaveProperty("options")
    expect(spec).not.toHaveProperty("mcpStatus")
    expect(Object.keys(INPUT_SPEC).sort()).toEqual(["accounts_add", "accounts_list", "accounts_remove", "events_list", "plan_export", "probe", "recent", "status"].sort())

    const later = createFixture()
    expect(later).not.toBe(fixture)
    expect(isTrustedSyntheticFixture(later)).toBe(true)
    ;(((spec["inputs"] as Json)["events_list"]) as Json)["limit"] = 77
    expect(((spec["state"] as Json)["accounts"] as Json)["work"]).toBeDefined()
    const afterMutation = createFixture()
    expect(afterMutation.inputs["events_list"]).toEqual({ source: "recordings", since: "2026-11-01T00:00:00.000Z", limit: 1 })
    expect(fixture.inputs["events_list"]).toEqual({ source: "recordings", since: "2026-11-01T00:00:00.000Z", limit: 1 })
    expect(((spec["inputs"] as Json)["events_list"] as Json)["limit"]).toBe(77)

    const options = { url: "https://mcp.plaud.test/mcp" }
    const mcpStatus = {
      "plaud-work": { status: "connected" },
      "plaud-personal": { status: "needs_auth", error: "Fixture sign-in required" },
    }
    const injected = captureFixture({ options, mcpStatus })
    expect(isTrustedSyntheticFixture(injected.fixture)).toBe(true)
    expect(injected.fixture).not.toBe(fixture)
    expect(injected.spec["options"]).toEqual(options)
    expect(injected.spec["mcpStatus"]).toEqual(mcpStatus)
    expect(injected.spec["plugin"]).toBe("plaud")

    expect(() => createFixture(() => ({ kind: "synthetic-provider-fixture", plugin: "plaud" }) as unknown as SyntheticProviderFixture)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(() => createFixture((supplied) => syntheticProviderFixture({ ...(supplied as unknown as Json), plugin: "other" } as unknown as SyntheticProviderFixtureSpec))).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(() => createFixture((supplied) => syntheticProviderFixture({ ...(supplied as unknown as Json), uncertain: { method: "export" } } as unknown as SyntheticProviderFixtureSpec))).toThrow(/uncertain/)
    expect(() => createFixture((supplied) => structuredClone(syntheticProviderFixture(supplied)) as SyntheticProviderFixture)).toThrow(/not frozen/)
    expect(() =>
      createFixture((supplied) => {
        const base = syntheticProviderFixture(supplied)
        const copy: Json = { ...(base as unknown as Json) }
        Object.defineProperty(copy, "plugin", {
          enumerable: true,
          configurable: true,
          get() {
            throw new Error("getter invoked")
          },
        })
        return Object.freeze(copy) as unknown as SyntheticProviderFixture
      }),
    ).toThrow(/plugin must be a data descriptor/)
    expect(() =>
      createFixture((supplied) => {
        const base = syntheticProviderFixture(supplied)
        const state = structuredClone(base.state) as Json
        ;((state["accounts"] as Json)["work"] as Json)["extra"] = undefined
        return freezeDeep({ ...(base as unknown as Json), state }) as unknown as SyntheticProviderFixture
      }),
    ).toThrow(/state/)
    expect(() =>
      createFixture((supplied) => freezeDeep({ ...(syntheticProviderFixture(supplied) as unknown as Json), options: { url: "https://extra.plaud.test/mcp" }, mcpStatus: {} }) as unknown as SyntheticProviderFixture),
    ).toThrow(/options/)
    expect(
      createFixture((supplied) => freezeDeep({ ...(syntheticProviderFixture(supplied) as unknown as Json), options: {}, mcpStatus: {} }) as unknown as SyntheticProviderFixture).plugin,
    ).toBe("plaud")
    expect(() =>
      createFixture((supplied) => {
        const inputs = supplied.inputs as unknown as Json
        ;(inputs["events_list"] as Json)["limit"] = 77
        return syntheticProviderFixture(supplied)
      }),
    ).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(() =>
      createFixture((supplied) => {
        const inputs = supplied.inputs ?? {}
        return syntheticProviderFixture({
          ...(supplied as unknown as Json),
          inputs: { ...inputs, events_list: { ...(inputs["events_list"] ?? {}), limit: 77 } },
        } as unknown as SyntheticProviderFixtureSpec)
      }),
    ).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(createFixture().inputs["events_list"]).toEqual({ source: "recordings", since: "2026-11-01T00:00:00.000Z", limit: 1 })
  })

  it("answers all five raw MCP tools exactly from immutable initial state and caller arguments with attempts separate from effects", async () => {
    const { fixture, spec } = captureFixture()
    const state = cloneJson(fixture.state) as Json
    const initial = cloneJson(state)
    const boundary = createBoundary(spec, state)

    const workUser = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {} })
    expect(workUser.ok).toBe(true)
    if (workUser.ok) expect(workUser.output).toEqual({ data: { id: "user-work", nickname: "Ana" } })
    expect(boundary.mcpAttempts.at(-1)).toEqual({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true, output: { data: { id: "user-work", nickname: "Ana" } } })
    expect(state).toEqual(initial)

    const personalUser = await boundary.mcp({ server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {} })
    expect(personalUser.ok).toBe(true)
    if (personalUser.ok) expect(personalUser.output).toEqual({ data: { id: "user-personal", nickname: "Sam" } })
    expect(state).toEqual(initial)

    const listed = await boundary.mcp({ server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 20 } })
    const expectedWorkList = {
      type: "files",
      data: recordingsOf(initial, "work").map((item) => ({
        id: item["id"],
        name: item["name"],
        start_at: item["start_at"],
        created_at: item["created_at"],
        duration: item["duration"],
      })),
      page: 1,
      page_size: 20,
    }
    expect(listed.ok).toBe(true)
    if (listed.ok) expect(listed.output).toEqual(expectedWorkList)

    const personalList = await boundary.mcp({ server: "plaud-personal", account: "personal", tool: "list_files", arguments: { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 10 } })
    expect(personalList.ok).toBe(true)
    if (personalList.ok) {
      expect(personalList.output).toEqual({
        type: "files",
        data: recordingsOf(initial, "personal").map((item) => ({
          id: item["id"],
          name: item["name"],
          start_at: item["start_at"],
          created_at: item["created_at"],
          duration: item["duration"],
        })),
        page: 1,
        page_size: 10,
      })
    }
    expect(state).toEqual(initial)

    const file = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1" } })
    expect(file.ok).toBe(true)
    if (file.ok) {
      expect(file.output).toEqual({
        id: "w-1",
        name: "Weekly sync",
        created_at: "2026-11-02T09:00:00",
        start_at: "2026-11-02T09:00:00",
        duration: 63_000,
        presigned_url: "https://files.plaud.test/audio/work/w-1.mp3",
      })
    }
    expect(state).toEqual(initial)

    const note = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_note", arguments: { file_id: "w-1" } })
    expect(note.ok).toBe(true)
    if (note.ok) {
      expect(note.output).toEqual([
        {
          data_id: "w-1-note",
          data_type: "auto_sum_note",
          data_tab_name: "Summary",
          data_content: "- Fixture note work w-1.",
          data_error_code: 0,
        },
      ])
    }
    expect(state).toEqual(initial)

    const transactionSegments = ((recordingsOf(initial, "work")[0]!["transcript"] as Json)["transaction"] as readonly Json[])
    const transcriptFirst = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "transaction", limit: 2 } })
    expect(transcriptFirst.ok).toBe(true)
    if (transcriptFirst.ok) {
      expect(transcriptFirst.output).toEqual({
        file_id: "w-1",
        block: "transaction",
        total: transactionSegments.length,
        offset: 0,
        limit: 2,
        returned: 2,
        next_cursor: "cur_2",
        segments: transactionSegments.slice(0, 2),
      })
    }
    const transcriptSecond = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "transaction", limit: 2, cursor: "cur_2" } })
    expect(transcriptSecond.ok).toBe(true)
    if (transcriptSecond.ok) {
      expect(transcriptSecond.output).toEqual({
        file_id: "w-1",
        block: "transaction",
        total: transactionSegments.length,
        offset: 2,
        limit: 2,
        returned: 1,
        next_cursor: null,
        segments: transactionSegments.slice(2),
      })
    }
    const outlineSegments = ((recordingsOf(initial, "work")[0]!["transcript"] as Json)["outline"] as readonly Json[])
    const outline = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "outline", limit: 500 } })
    expect(outline.ok).toBe(true)
    if (outline.ok) {
      expect(outline.output).toEqual({ file_id: "w-1", block: "outline", total: 1, offset: 0, limit: 500, returned: 1, next_cursor: null, segments: outlineSegments })
    }
    const marks = ((recordingsOf(initial, "work")[0]!["transcript"] as Json)["mark_memo"] as readonly Json[])
    const markResult = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "mark_memo", limit: 500 } })
    expect(markResult.ok).toBe(true)
    if (markResult.ok) {
      expect(markResult.output).toEqual({ file_id: "w-1", block: "mark_memo", total: 1, offset: 0, limit: 500, returned: 1, next_cursor: null, marks })
    }
    expect(state).toEqual(initial)

    const audio = await boundary.fetch({ url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "", json: null })
    expect(audio.ok).toBe(true)
    if (audio.ok) {
      expect(audio.response).toEqual({
        status: 200,
        headers: { "content-type": "audio/mpeg", "content-length": String(Buffer.byteLength("fixture audio w-1\n")) },
        body: "fixture audio w-1\n",
      })
    }
    expect(boundary.mcpAttempts).toHaveLength(10)
    expect(boundary.mcpAttempts.every((attempt) => attempt.ok)).toBe(true)
    expect(boundary.mcpAttempts.map((attempt) => [attempt.server, attempt.account, attempt.tool, attempt.arguments])).toEqual([
      ["plaud-work", "work", "get_current_user", {}],
      ["plaud-personal", "personal", "get_current_user", {}],
      ["plaud-work", "work", "list_files", { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 20 }],
      ["plaud-personal", "personal", "list_files", { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 10 }],
      ["plaud-work", "work", "get_file", { file_id: "w-1" }],
      ["plaud-work", "work", "get_note", { file_id: "w-1" }],
      ["plaud-work", "work", "get_transcript", { file_id: "w-1", block: "transaction", limit: 2 }],
      ["plaud-work", "work", "get_transcript", { file_id: "w-1", block: "transaction", limit: 2, cursor: "cur_2" }],
      ["plaud-work", "work", "get_transcript", { file_id: "w-1", block: "outline", limit: 500 }],
      ["plaud-work", "work", "get_transcript", { file_id: "w-1", block: "mark_memo", limit: 500 }],
    ])
    expect(boundary.fetchAttempts).toEqual([
      { request: { url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "", json: null }, ok: true, response: audio.response },
    ])
    expect(boundary.effects).toEqual([])
    expect(state).toEqual(initial)
  })

  it("rejects malformed calls, null values, impossible dates, wrong servers, foreign aliases, malformed sibling state and GET bodies before effects", async () => {
    const { fixture, spec } = captureFixture()
    const state = cloneJson(fixture.state) as Json
    const before = cloneJson(state)
    const boundary = createBoundary(spec, state)

    const cases: readonly { readonly call: Json; readonly contextAccount?: unknown; readonly pattern: RegExp }[] = [
      { call: { server: "plaud-work", account: "work", tool: "get_current_user", arguments: { extra: true } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "unknown_tool", arguments: {} }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, extra: true }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_current_user" }, pattern: /INPUT_INVALID/ },
      { call: { account: "work", tool: "get_current_user", arguments: {} }, pattern: /INPUT_INVALID/ },
      { call: { server: "", account: "work", tool: "get_current_user", arguments: {} }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-other", account: "work", tool: "get_current_user", arguments: {} }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1" } }, contextAccount: "personal", pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: null, tool: "get_current_user", arguments: {} }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "nobody", tool: "get_current_user", arguments: {} }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "p-1" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: null } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: 1 } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1", extra: "no" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-01", page_size: 5 } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-02-30" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_to: "2026-13-01" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "not-a-date" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "list_files", arguments: { page: null } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "bogus" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: null } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", limit: null } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", cursor: "bad" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", cursor: null } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", cursor: `cur_${"9".repeat(400)}` } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", cursor: "cur_9007199254740992" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", cursor: "cur_999" } }, pattern: /INPUT_INVALID/ },
      { call: { server: "plaud-work", account: "work", tool: "get_note", arguments: { file_id: "w-2", extra: true } }, pattern: /INPUT_INVALID/ },
    ]
    for (const item of cases) {
      const result = await boundary.mcp(item.call, item.contextAccount ?? item.call["account"])
      expect(result.ok, JSON.stringify(item.call)).toBe(false)
      expect((result as { readonly error?: unknown }).error).toBeInstanceOf(Error)
      expect((result as { readonly error: Error }).error.message).toMatch(item.pattern)
      expect(boundary.mcpAttempts.at(-1)).toEqual({
        ...(snapshot(item.call) as Json),
        server: Object.hasOwn(item.call, "server") ? item.call["server"] : undefined,
        account: Object.hasOwn(item.call, "account") ? item.call["account"] : undefined,
        tool: Object.hasOwn(item.call, "tool") ? item.call["tool"] : undefined,
        arguments: snapshot(item.call["arguments"]),
        ok: false,
        error: (result as { readonly error: Error }).error.message,
      })
      expect(state).toEqual(before)
      expect(boundary.effects).toEqual([])
    }

    const malformedStates: readonly ((copy: Json) => void)[] = [
      (copy) => {
        delete ((copy["accounts"] as Json)["personal"] as Json)["owner"]
      },
      (copy) => {
        const personal = (((copy["accounts"] as Json)["personal"] as Json)["recordings"] as Json[])[0]!
        ;(personal["note_tabs"] as Json[])[0]!["data_content"] = 42
      },
      (copy) => {
        const personal = (((copy["accounts"] as Json)["personal"] as Json)["recordings"] as Json[])[0]!
        const segment = (((personal["transcript"] as Json)["transaction"] as Json[])[0]!)
        segment["content"] = null
      },
      (copy) => {
        const personal = (((copy["accounts"] as Json)["personal"] as Json)["recordings"] as Json[])[0]!
        const segment = (((personal["transcript"] as Json)["transaction"] as Json[])[0]!)
        segment["speaker"] = 7
      },
      (copy) => {
        const personal = (((copy["accounts"] as Json)["personal"] as Json)["recordings"] as Json[])[0]!
        personal["start_at"] = "2026-02-30T09:00:00"
      },
      (copy) => {
        const personal = (((copy["accounts"] as Json)["personal"] as Json)["recordings"] as Json[])[0]!
        personal["extra"] = true
      },
    ]
    for (const mutate of malformedStates) {
      const malformed = cloneJson(fixture.state) as Json
      mutate(malformed)
      const malformedBefore = cloneJson(malformed)
      const malformedBoundary = createBoundary(spec, malformed)
      const result = await malformedBoundary.mcp({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {} }, "work")
      expect(result.ok).toBe(false)
      expect((result as { readonly error: Error }).error.message).toMatch(/INPUT_INVALID/)
      expect(malformed).toEqual(malformedBefore)
      expect(malformedBoundary.effects).toEqual([])
      expect(malformedBoundary.mcpAttempts).toHaveLength(1)
      expect(malformedBoundary.mcpAttempts[0]!.ok).toBe(false)
    }

    const fetchCases: readonly { readonly request: Json; readonly contextAccount?: unknown; readonly pattern: RegExp }[] = [
      { request: { url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "not empty", json: null }, pattern: /INPUT_INVALID/ },
      { request: { url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "", json: { any: true } }, pattern: /INPUT_INVALID/ },
      { request: { url: "https://files.plaud.test/audio/work/w-1.mp3", method: "POST", headers: {}, body: "", json: null }, pattern: /INPUT_INVALID/ },
      { request: { url: "https://files.plaud.test/audio/personal/p-1.mp3", method: "GET", headers: {}, body: "", json: null }, contextAccount: "work", pattern: /INPUT_INVALID/ },
      { request: { url: "https://files.plaud.test/audio/work/w-1.mp3?X-Amz-Signature=nope", method: "GET", headers: {}, body: "", json: null }, pattern: /INPUT_INVALID/ },
      { request: { url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "", json: null, extra: true }, pattern: /INPUT_INVALID/ },
    ]
    for (const item of fetchCases) {
      const result = await boundary.fetch(item.request, item.contextAccount ?? "work")
      expect(result.ok).toBe(false)
      expect((result as { readonly error: Error }).error.message).toMatch(item.pattern)
      expect(boundary.fetchAttempts.at(-1)).toMatchObject({ ok: false, request: item.request })
      expect(state).toEqual(before)
      expect(boundary.effects).toEqual([])
    }
  })

  it("records ordered refused and successful attempts before and after successes through the actual factory adapter", async () => {
    const { fixture, spec } = captureFixture()
    const state = cloneJson(fixture.state) as Json
    const initial = cloneJson(state)
    const boundary = createBoundary(spec, state)

    const refusedBefore = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: { extra: true } })
    expect(refusedBefore.ok).toBe(false)
    const successOne = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {} })
    expect(successOne).toMatchObject({ ok: true, output: { data: { id: "user-work", nickname: "Ana" } } })
    const refusedAfter = await boundary.mcp({ server: "plaud-work", account: null, tool: "get_current_user", arguments: {} })
    expect(refusedAfter.ok).toBe(false)
    const successTwo = await boundary.mcp({ server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1" } })
    expect(successTwo.ok).toBe(true)
    if (successTwo.ok) {
      expect(successTwo.output).toEqual({
        id: "w-1",
        name: "Weekly sync",
        created_at: "2026-11-02T09:00:00",
        start_at: "2026-11-02T09:00:00",
        duration: 63_000,
        presigned_url: "https://files.plaud.test/audio/work/w-1.mp3",
      })
    }

    expect(boundary.mcpAttempts).toEqual([
      {
        server: "plaud-work",
        account: "work",
        tool: "get_current_user",
        arguments: { extra: true },
        ok: false,
        error: "INPUT_INVALID: get_current_user does not accept argument extra. Next step: pass valid synthetic Plaud fixture arguments.",
      },
      {
        server: "plaud-work",
        account: "work",
        tool: "get_current_user",
        arguments: {},
        ok: true,
        output: { data: { id: "user-work", nickname: "Ana" } },
      },
      {
        server: "plaud-work",
        account: null,
        tool: "get_current_user",
        arguments: {},
        ok: false,
        error: "INPUT_INVALID: account null is not one of the fixture accounts. Next step: pass valid synthetic Plaud fixture arguments.",
      },
      {
        server: "plaud-work",
        account: "work",
        tool: "get_file",
        arguments: { file_id: "w-1" },
        ok: true,
        output: {
          id: "w-1",
          name: "Weekly sync",
          created_at: "2026-11-02T09:00:00",
          start_at: "2026-11-02T09:00:00",
          duration: 63_000,
          presigned_url: "https://files.plaud.test/audio/work/w-1.mp3",
        },
      },
    ])
    expect(boundary.effects).toEqual([])
    expect(state).toEqual(initial)
  })

  it("includes a fractional last millisecond of the inclusive date end", async () => {
    const { fixture, spec } = captureFixture()
    const state = cloneJson(fixture.state) as Json
    const recording = recordingsOf(state, "work")[0]!
    recording["start_at"] = "2026-11-30T23:59:59.500"
    recording["created_at"] = "2026-11-30T23:59:59.500"
    const boundary = createBoundary(spec, state)
    const result = await boundary.mcp(
      { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-30", date_to: "2026-11-30", page: 1, page_size: 10 } },
      "work",
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output).toEqual({
        type: "files",
        data: [
          {
            id: "w-1",
            name: "Weekly sync",
            start_at: "2026-11-30T23:59:59.500",
            created_at: "2026-11-30T23:59:59.500",
            duration: 63_000,
          },
        ],
        page: 1,
        page_size: 10,
      })
    }
  })

  it("works with genuine separate public factories and proves actual returned adapters, tools and combined substitution rejection through the matching observer", async () => {
    const copyRoot = mkdtempSync(join(tmpdir(), "plaud-contract-copy-"))
    try {
      const source = fileURLToPath(new URL("../node_modules/@we-the-rebel-alliance/plugin-contract", import.meta.url))
      const cleanRoot = join(copyRoot, "clean")
      const instrumentedRoot = join(copyRoot, "instrumented")
      cpSync(source, cleanRoot, { recursive: true })
      cpSync(source, instrumentedRoot, { recursive: true })
      const clean = (await import(pathToFileURL(join(cleanRoot, "dist", "conformance.js")).href)) as {
        readonly syntheticProviderFixture: typeof syntheticProviderFixture
        readonly isTrustedSyntheticFixture: (value: unknown) => boolean
      }
      const chunk = join(instrumentedRoot, "dist", "chunks", "chunk-QVJLQOP7.js")
      writeFileSync(chunk, `${readFileSync(chunk, "utf8")}\nexport { serializeSyntheticFixture };\n`)
      const conformanceFile = join(instrumentedRoot, "dist", "conformance.js")
      writeFileSync(conformanceFile, `${readFileSync(conformanceFile, "utf8")}\nexport { serializeSyntheticFixture } from "./chunks/chunk-QVJLQOP7.js";\n`)
      const instrumented = (await import(pathToFileURL(conformanceFile).href)) as {
        readonly syntheticProviderFixture: typeof syntheticProviderFixture
        readonly isTrustedSyntheticFixture: (value: unknown) => boolean
        readonly serializeSyntheticFixture: (fixture: unknown) => {
          readonly serialized: {
            readonly plugin: string
            readonly accounts: readonly Json[]
            readonly state: Json
            readonly inputs: Json
            readonly expectedEffects: Json
            readonly uncertain?: unknown
            readonly mcpTools: readonly Json[]
            readonly hasFetch: boolean
            readonly hasAnswerAsk: boolean
            readonly hasMcp: boolean
            readonly hasMcpCall: boolean
          }
          readonly adapters: {
            readonly fetch?: typeof fetchPlaudAudio
            readonly answerAsk?: typeof answerPlaudAsk
            readonly mcpCall?: typeof callPlaudMcp
          }
        }
      }
      expect(clean.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(instrumented.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(instrumented.syntheticProviderFixture).not.toBe(clean.syntheticProviderFixture)

      const cleanFixture = createFixture(clean.syntheticProviderFixture)
      expect(clean.isTrustedSyntheticFixture(cleanFixture)).toBe(true)
      expect(isTrustedSyntheticFixture(cleanFixture)).toBe(false)

      const fixture = createFixture(instrumented.syntheticProviderFixture)
      expect(instrumented.isTrustedSyntheticFixture(fixture)).toBe(true)
      expect(isTrustedSyntheticFixture(fixture)).toBe(false)
      const observed = instrumented.serializeSyntheticFixture(fixture)
      expect(observed.serialized.plugin).toBe("plaud")
      expect(observed.serialized.accounts).toEqual(ACCOUNT_SPECS)
      expect(observed.serialized.state).toEqual(fixture.state)
      expect(observed.serialized.inputs).toEqual(fixture.inputs)
      expect(observed.serialized.expectedEffects).toEqual({})
      expect(observed.serialized.uncertain).toBeUndefined()
      expect(observed.serialized.mcpTools).toEqual(TOOL_SPECS)
      expect(observed.serialized.hasFetch).toBe(true)
      expect(observed.serialized.hasAnswerAsk).toBe(true)
      expect(observed.serialized.hasMcp).toBe(true)
      expect(observed.serialized.hasMcpCall).toBe(true)
      expect(observed.adapters.fetch).toBe(fetchPlaudAudio)
      expect(observed.adapters.answerAsk).toBe(answerPlaudAsk)
      expect(observed.adapters.mcpCall).toBe(callPlaudMcp)
      const actualMcpCall = observed.adapters.mcpCall!
      const actualAsk = observed.adapters.answerAsk!
      const actualFetch = observed.adapters.fetch!

      const state = cloneJson(fixture.state) as Json
      const effects: SyntheticEffectInput[] = []
      const context = createContext(state, "work", effects)
      await expect(actualMcpCall({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: { extra: true } }, context)).rejects.toThrow(/INPUT_INVALID/)
      await expect(actualMcpCall({ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {} }, context)).resolves.toEqual({
        data: { id: "user-work", nickname: "Ana" },
      })
      expect(actualAsk({ action: "plaud.export", resources: ["work:get_file"], probe: "refusal" })).toBe("deny")
      expect(actualAsk({ action: "plaud.export", resources: ["work:get_file"], probe: "normal" })).toBe("approve")
      await expect(actualFetch({ url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "x", json: null }, context)).rejects.toThrow(/INPUT_INVALID/)
      await expect(actualFetch({ url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "", json: null }, context)).resolves.toEqual({
        status: 200,
        headers: { "content-type": "audio/mpeg", "content-length": String(Buffer.byteLength("fixture audio w-1\n")) },
        body: "fixture audio w-1\n",
      })
      expect(effects).toEqual([])
      expect(state).toEqual(cloneJson(fixture.state))

      const observeProblems = (candidate: SyntheticProviderFixture): string[] => {
        const problems: string[] = []
        if (!instrumented.isTrustedSyntheticFixture(candidate)) problems.push("trust")
        if (candidate.plugin !== "plaud") problems.push("ownership")
        const bundle = instrumented.serializeSyntheticFixture(candidate)
        if (bundle.serialized.plugin !== "plaud") problems.push("ownership")
        if (bundle.serialized.uncertain !== undefined) problems.push("uncertain")
        if (canonicalJson(bundle.serialized.mcpTools) !== canonicalJson(TOOL_SPECS)) problems.push("tools")
        if (bundle.adapters.fetch !== fetchPlaudAudio) problems.push("fetch")
        if (bundle.adapters.answerAsk !== answerPlaudAsk) problems.push("answerAsk")
        if (bundle.adapters.mcpCall !== callPlaudMcp) problems.push("mcpCall")
        return problems
      }
      const canonicalJson = (value: unknown): string => JSON.stringify(value)
      expect(observeProblems(fixture)).toEqual([])

      const substitutions: readonly {
        readonly name: string
        readonly expected: readonly string[]
        readonly substitute: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
        readonly publicRejected?: boolean
      }[] = [
        {
          name: "fetch",
          expected: ["fetch"],
          substitute: (spec) => instrumented.syntheticProviderFixture({ ...(spec as unknown as Json), fetch: () => ({ status: 200, body: "substituted" }) } as never),
        },
        {
          name: "answerAsk",
          expected: ["answerAsk"],
          substitute: (spec) => instrumented.syntheticProviderFixture({ ...(spec as unknown as Json), answerAsk: () => "approve" } as never),
        },
        {
          name: "mcpCall",
          expected: ["mcpCall"],
          substitute: (spec) =>
            instrumented.syntheticProviderFixture({
              ...(spec as unknown as Json),
              mcp: { ...((spec as unknown as Json)["mcp"] as Json), call: () => ({ data: { id: "substituted" } }) },
            } as never),
        },
        {
          name: "tools",
          expected: ["tools"],
          substitute: (spec) =>
            instrumented.syntheticProviderFixture({
              ...(spec as unknown as Json),
              mcp: { ...((spec as unknown as Json)["mcp"] as Json), tools: [{ name: "get_current_user", mutating: false, arguments: {} }] },
            } as never),
        },
        {
          name: "uncertain",
          expected: ["public"],
          publicRejected: true,
          substitute: (spec) => instrumented.syntheticProviderFixture({ ...(spec as unknown as Json), uncertain: { method: "export" } } as never),
        },
        {
          name: "ownership",
          expected: ["public"],
          publicRejected: true,
          substitute: (spec) => instrumented.syntheticProviderFixture({ ...(spec as unknown as Json), plugin: "other" } as never),
        },
      ]
      for (const item of substitutions) {
        let suppliedSpec: SyntheticProviderFixtureSpec | undefined
        let combinedFailed = false
        try {
          const candidate = createFixture((supplied) => {
            suppliedSpec = supplied
            return item.substitute(supplied)
          })
          const problems = observeProblems(candidate)
          if (problems.length > 0) combinedFailed = true
          for (const expected of item.expected) expect(problems, item.name).toContain(expected)
        } catch (error) {
          combinedFailed = true
          if (item.publicRejected !== true) throw error
          expect((error as Error).message).toMatch(/SYNTHETIC_FIXTURE_INVALID/)
        }
        expect(combinedFailed, item.name).toBe(true)
        if (suppliedSpec === undefined) throw new Error(`the supplied spec for ${item.name} was not captured`)
        expect(suppliedSpec.plugin, item.name).toBe("plaud")
        expect(suppliedSpec.uncertain, item.name).toBeUndefined()
        expect(suppliedSpec.fetch, item.name).toBe(fetchPlaudAudio)
        expect(suppliedSpec.answerAsk, item.name).toBe(answerPlaudAsk)
        expect((suppliedSpec.mcp as { readonly call?: unknown }).call, item.name).toBe(callPlaudMcp)
        expect((suppliedSpec.mcp as { readonly tools?: unknown }).tools, item.name).toEqual(TOOL_SPECS)
        const later = createFixture(instrumented.syntheticProviderFixture)
        expect(observeProblems(later), item.name).toEqual([])
      }
    } finally {
      rmSync(copyRoot, { recursive: true, force: true })
    }
  })

  it("answers permission asks deterministically for refusals and approvals", () => {
    const { spec } = captureFixture()
    expect(spec["answerAsk"]).toBe(answerPlaudAsk)
    expect(answerPlaudAsk({ action: "plaud.export", resources: ["work:get_current_user", "work:get_file"], probe: "refusal" })).toBe("deny")
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      expect(answerPlaudAsk({ action: "plaud.accounts_remove", resources: ["default:*"], probe })).toBe("approve")
    }
  })
})
