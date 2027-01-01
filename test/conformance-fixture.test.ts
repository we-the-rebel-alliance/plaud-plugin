/**
 * Direct tests for the programmatic Plaud synthetic provider fixture.
 *
 * They prove the trusted fixture shape, the opt-in newer-kit controls, the exact adapter answers derived from state
 * and caller arguments for all five raw MCP tools, read-only effect counts, complete state validation, strict alias and
 * server routing, malformed-call rejection, and the deterministic permission ask answers. No generic worker, network,
 * real account or model turn is involved.
 */
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticMcpCall,
  type SyntheticProviderContext,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { describe, expect, it } from "vitest"
import { serverName } from "../src/provider/client.js"
import { answerPlaudAsk, callPlaudMcp, createFixture, fetchPlaudAudio } from "./conformance/synthetic-fixture.js"

type Json = Record<string, unknown>

function cloneState(fixture: ReturnType<typeof createFixture>): Json {
  return structuredClone(fixture.state) as Json
}

function contextFor(state: Json, account: string, effects: SyntheticEffectInput[]): SyntheticProviderContext {
  return {
    state,
    account,
    credentials: { work: "synthetic-plaud-work", personal: "synthetic-plaud-personal" },
    recordEffect(input) {
      effects.push(input)
    },
  }
}

async function callAdapter(state: Json, account: string, tool: string, args: Record<string, unknown>) {
  const effects: SyntheticEffectInput[] = []
  const attempts: Record<string, unknown>[] = []
  const call: SyntheticMcpCall = { server: serverName(account), account, tool, arguments: args }
  attempts.push({ server: call.server, account, tool, arguments: structuredClone(args) })
  try {
    const output = await callPlaudMcp(call, contextFor(state, account, effects))
    return { output, effects, attempts }
  } catch (error) {
    return { error, effects, attempts }
  }
}

function recordingsOf(state: Json, account: string): readonly Json[] {
  const accounts = state["accounts"] as Json
  const entry = accounts[account] as Json
  return entry["recordings"] as readonly Json[]
}

describe("the programmatic Plaud synthetic fixture", () => {
  it("is trusted, has two synthetic aliases, declares no provider mutation, and keeps newer options opt-in", () => {
    const fixture = createFixture()
    expect(isTrustedSyntheticFixture(fixture)).toBe(true)
    expect(fixture.kind).toBe("synthetic-provider-fixture")
    expect(fixture.plugin).toBe("plaud")
    expect(fixture.accounts).toEqual([
      { alias: "work", profile: {}, credential: "synthetic-plaud-work" },
      { alias: "personal", profile: {}, credential: "synthetic-plaud-personal" },
    ])
    for (const account of fixture.accounts) expect(account.credential).toMatch(/^synthetic-/)
    expect(fixture.expectedEffects).toEqual({})
    expect(Object.isFrozen(fixture.state)).toBe(true)
    expect(Object.isFrozen(fixture.inputs)).toBe(true)

    let defaultSpec: Json | undefined
    const defaultAgain = createFixture((spec) => {
      defaultSpec = spec as unknown as Json
      return syntheticProviderFixture(spec)
    })
    expect(isTrustedSyntheticFixture(defaultAgain)).toBe(true)
    if (defaultSpec === undefined) throw new Error("the injected factory was not called")
    const spec = defaultSpec
    expect(spec).not.toHaveProperty("options")
    expect(spec).not.toHaveProperty("mcpStatus")
    expect(Object.keys(spec["inputs"] as Json).sort()).toEqual(
      ["accounts_add", "accounts_list", "accounts_remove", "events_list", "plan_export", "probe", "recent", "status"].sort(),
    )
    expect((spec["inputs"] as Json)["accounts_add"]).toEqual({ alias: "fixturetemp", label: "Fixture temporary" })
    expect((spec["inputs"] as Json)["accounts_remove"]).toEqual({ alias: "fixturetemp" })
    expect(spec["expectedEffects"]).toEqual({})
    const tools = (spec["mcp"] as Json)["tools"] as readonly Json[]
    expect(tools.map((tool) => tool["name"]).sort()).toEqual(["get_current_user", "get_file", "get_note", "get_transcript", "list_files"])
    expect(tools.every((tool) => tool["mutating"] === false)).toBe(true)

    const options = { url: "https://mcp.plaud.test/mcp" }
    const mcpStatus = {
      "plaud-work": { status: "connected" },
      "plaud-personal": { status: "needs_auth", error: "Fixture sign-in required" },
    }
    let injectedSpec: Json | undefined
    const injected = createFixture(
      (spec) => {
        injectedSpec = spec as unknown as Json
        return syntheticProviderFixture(spec)
      },
      { options, mcpStatus },
    )
    expect(isTrustedSyntheticFixture(injected)).toBe(true)
    expect(injected).not.toBe(fixture)
    if (injectedSpec === undefined) throw new Error("the injected factory was not called with controls")
    expect(injectedSpec["options"]).toEqual(options)
    expect(injectedSpec["mcpStatus"]).toEqual(mcpStatus)
    expect(injectedSpec["plugin"]).toBe("plaud")
  })

  it("answers all five raw MCP tools from state and caller arguments with attempts separate from effects", async () => {
    const fixture = createFixture()
    const state = cloneState(fixture)
    const before = structuredClone(state)

    const workUser = await callAdapter(state, "work", "get_current_user", {})
    expect(workUser.error).toBeUndefined()
    expect(workUser.output).toEqual({ data: { id: "user-work", nickname: "Ana" } })
    expect(workUser.attempts).toEqual([{ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {} }])
    expect(workUser.effects).toEqual([])

    const personalUser = await callAdapter(state, "personal", "get_current_user", {})
    expect(personalUser.output).toEqual({ data: { id: "user-personal", nickname: "Sam" } })
    expect(personalUser.effects).toEqual([])

    const listed = await callAdapter(state, "work", "list_files", { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 20 })
    expect(listed.error).toBeUndefined()
    expect(listed.output).toEqual({
      type: "files",
      data: recordingsOf(state, "work").map((item) => ({
        id: item["id"],
        name: item["name"],
        start_at: item["start_at"],
        created_at: item["created_at"],
        duration: item["duration"],
      })),
      page: 1,
      page_size: 20,
    })
    expect(listed.effects).toEqual([])
    expect(listed.attempts).toHaveLength(1)

    const personalList = await callAdapter(state, "personal", "list_files", { date_from: "2026-11-01", date_to: "2026-11-30", page: 1, page_size: 10 })
    expect(personalList.output).toMatchObject({ page: 1, page_size: 10 })
    expect((personalList.output as Json)["data"]).toHaveLength(2)
    expect(JSON.stringify(personalList.output)).not.toContain("w-1")
    expect(personalList.effects).toEqual([])

    const file = await callAdapter(state, "work", "get_file", { file_id: "w-1" })
    expect(file.error).toBeUndefined()
    expect(file.output).toEqual({
      id: "w-1",
      name: "Weekly sync",
      created_at: "2026-11-02T09:00:00",
      start_at: "2026-11-02T09:00:00",
      duration: 63_000,
      presigned_url: "https://files.plaud.test/audio/work/w-1.mp3",
    })
    expect(file.effects).toEqual([])

    const note = await callAdapter(state, "work", "get_note", { file_id: "w-1" })
    expect(note.output).toEqual([
      {
        data_id: "w-1-note",
        data_type: "auto_sum_note",
        data_tab_name: "Summary",
        data_content: "- Fixture note work w-1.",
        data_error_code: 0,
      },
    ])
    expect(note.effects).toEqual([])

    const transcriptFirst = await callAdapter(state, "work", "get_transcript", { file_id: "w-1", block: "transaction", limit: 2 })
    expect(transcriptFirst.error).toBeUndefined()
    expect(transcriptFirst.output).toMatchObject({
      file_id: "w-1",
      block: "transaction",
      total: 3,
      offset: 0,
      limit: 2,
      returned: 2,
      next_cursor: "cur_2",
    })
    expect((transcriptFirst.output as Json)["segments"]).toHaveLength(2)
    expect(transcriptFirst.effects).toEqual([])

    const transcriptSecond = await callAdapter(state, "work", "get_transcript", { file_id: "w-1", block: "transaction", limit: 2, cursor: "cur_2" })
    expect(transcriptSecond.output).toMatchObject({ offset: 2, limit: 2, returned: 1, next_cursor: null })
    expect((transcriptSecond.output as Json)["segments"]).toHaveLength(1)
    expect(transcriptSecond.effects).toEqual([])

    const outline = await callAdapter(state, "work", "get_transcript", { file_id: "w-1", block: "outline", limit: 500 })
    expect((outline.output as Json)["segments"]).toEqual([{ start_time: 0, end_time: 12_000, topic: "Work planning" }])
    const marks = await callAdapter(state, "work", "get_transcript", { file_id: "w-1", block: "mark_memo", limit: 500 })
    expect((marks.output as Json)["marks"]).toEqual([{ start_time: 1_000, end_time: 2_000, content: "Work highlight" }])

    const fetchEffects: SyntheticEffectInput[] = []
    const audio = await fetchPlaudAudio(
      { url: "https://files.plaud.test/audio/work/w-1.mp3", method: "GET", headers: {}, body: "", json: null },
      contextFor(state, "work", fetchEffects),
    )
    expect(audio).toEqual({
      status: 200,
      headers: { "content-type": "audio/mpeg", "content-length": String(Buffer.byteLength("fixture audio w-1\n")) },
      body: "fixture audio w-1\n",
    })
    expect(fetchEffects).toEqual([])
    expect(state).toEqual(before)
  })

  it("rejects malformed calls, wrong aliases or servers, extra arguments and malformed state without effects", async () => {
    const fixture = createFixture()
    const state = cloneState(fixture)
    const before = structuredClone(state)

    const cases: readonly { readonly account: string; readonly tool: string; readonly args: Record<string, unknown>; readonly server?: string; readonly contextAccount?: string; readonly pattern: RegExp }[] = [
      { account: "work", tool: "get_current_user", args: { extra: true }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "unknown_tool", args: {}, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_current_user", args: {}, server: "plaud-other", pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_file", args: { file_id: "w-1" }, server: "plaud-personal", pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_current_user", args: {}, contextAccount: "personal", pattern: /INPUT_INVALID/ },
      { account: "nobody", tool: "get_current_user", args: {}, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_file", args: { file_id: "p-1" }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_file", args: { file_id: 1 }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_file", args: { file_id: "w-1", extra: "no" }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "list_files", args: { date_from: "2026-11-01", page_size: 5 }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "list_files", args: { date_from: "not-a-date" }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_transcript", args: { file_id: "w-1", block: "bogus" }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_transcript", args: { file_id: "w-1", cursor: "bad" }, pattern: /INPUT_INVALID/ },
      { account: "work", tool: "get_note", args: { file_id: "w-2", extra: true }, pattern: /INPUT_INVALID/ },
    ]
    for (const item of cases) {
      const effects: SyntheticEffectInput[] = []
      const attempts: Record<string, unknown>[] = []
      const account = item.account
      const contextAccount = item.contextAccount ?? account
      const call = {
        server: item.server ?? serverName(account),
        account,
        tool: item.tool,
        arguments: structuredClone(item.args),
      }
      attempts.push({ account, tool: item.tool, arguments: structuredClone(item.args) })
      await expect(callPlaudMcp(call, contextFor(state, contextAccount, effects))).rejects.toThrow(item.pattern)
      expect(attempts).toHaveLength(1)
      expect(effects).toEqual([])
      expect(state).toEqual(before)
    }

    const malformed = cloneState(fixture)
    delete ((malformed["accounts"] as Json)["personal"] as Json)["owner"]
    await expect(callAdapter(malformed, "work", "get_current_user", {}).then((result) => result.error)).resolves.toMatchObject({
      message: expect.stringContaining("INPUT_INVALID"),
    })
    expect(state).toEqual(before)

    const fetchEffects: SyntheticEffectInput[] = []
    await expect(
      fetchPlaudAudio(
        { url: "https://files.plaud.test/audio/personal/p-1.mp3", method: "GET", headers: {}, body: "", json: null },
        contextFor(state, "work", fetchEffects),
      ),
    ).rejects.toThrow(/INPUT_INVALID/)
    await expect(
      fetchPlaudAudio(
        { url: "https://files.plaud.test/audio/work/w-1.mp3?X-Amz-Signature=nope", method: "GET", headers: {}, body: "", json: null },
        contextFor(state, "work", fetchEffects),
      ),
    ).rejects.toThrow(/INPUT_INVALID/)
    expect(fetchEffects).toEqual([])
  })

  it("answers permission asks deterministically for refusals and approvals", () => {
    expect(answerPlaudAsk({ action: "plaud.export", resources: ["work:get_current_user", "work:get_file"], probe: "refusal" })).toBe("deny")
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      expect(answerPlaudAsk({ action: "plaud.accounts_remove", resources: ["default:*"], probe })).toBe("approve")
    }
  })
})
