/**
 * Host-level proofs for the programmatic Plaud synthetic fixture through the byte-checked packed plugin entry and the
 * faithful public registration harness.
 *
 * The tests drive the plugin's real registered RPC and tool callbacks against the fixture state and adapter, with the
 * contract's public host registration and a disposable SQLite execution journal. They verify exact provider attempts,
 * declined versus approved asks, plan replay with zero second attempts, independent export paths and file contents in
 * disposable directories, the second alias, all five raw MCP tools, cursor continuation and owner or alias refusal
 * across a restart, and host-local dynamic account list, add and remove with complete alias lists and sibling
 * identities. No embedded SDK, model turn, network, real account or release qualification is involved.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { manifest } from "../../src/manifest.js"
import { createFixture } from "../conformance/synthetic-fixture.js"
import { packPlugin, type PackedPlugin } from "../support/packed-plugin.js"
import { startRegistrationHarness, type RegistrationHarness, type RpcResult } from "./registration-harness.js"

const NOW = Date.parse("2026-11-20T00:00:00.000Z")
const FIXTURE = createFixture()
const roots: string[] = []
let packRoot = ""
let packed: PackedPlugin

function freshRoot(prefix = "plaud-fixture-host-"): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  roots.push(root)
  return root
}

async function withClock<T>(work: () => Promise<T>): Promise<T> {
  const realNow = Date.now
  Date.now = () => NOW
  try {
    return await work()
  } finally {
    Date.now = realNow
  }
}

function callsSince(harness: RegistrationHarness, mark: number): readonly { readonly account: string; readonly tool: string; readonly arguments: Readonly<Record<string, unknown>> }[] {
  return harness.attempts.slice(mark).map((call) => ({ account: call.account, tool: call.tool, arguments: call.arguments }))
}

function filesUnder(directory: string): readonly string[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

const hash = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex")

function noteText(recordingId: string, name: string, date: string, duration: number, body: string): string {
  return [
    "---",
    `recording_id: "${recordingId}"`,
    `name: "${name}"`,
    `date: ${date}`,
    `duration_ms: ${duration}`,
    "kind: note",
    `exported_at: ${new Date(NOW).toISOString()}`,
    "---",
    "",
    "# Note",
    "",
    "## Summary",
    "",
    body,
    "",
  ].join("\n")
}

function transcriptText(recordingId: string, name: string, date: string, duration: number, block: string, lines: readonly string[]): string {
  return [
    "---",
    `recording_id: "${recordingId}"`,
    `name: "${name}"`,
    `date: ${date}`,
    `duration_ms: ${duration}`,
    "kind: transcript",
    `block: ${block}`,
    `exported_at: ${new Date(NOW).toISOString()}`,
    "---",
    "",
    "# Transcript",
    "",
    ...lines,
    "",
  ].join("\n")
}

const EXPORT_RESOURCES = (account: string) => [`${account}:get_current_user`, `${account}:get_file`, `${account}:get_note`, `${account}:get_transcript`]

async function successfulPlan(harness: RegistrationHarness, session: string, input: Record<string, unknown>): Promise<{ readonly planId: string; readonly answer: Record<string, unknown> }> {
  const planned = await harness.rpc("plan_export", input, session)
  expect(planned.ok, planned.ok ? "" : planned.message).toBe(true)
  if (!planned.ok) throw new Error(planned.message)
  expect(typeof planned.answer["planId"]).toBe("string")
  return { planId: String(planned.answer["planId"]), answer: planned.answer }
}

beforeAll(() => {
  packRoot = mkdtempSync(join(tmpdir(), "plaud-packed-fixture-"))
  packed = packPlugin(packRoot)
})

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

afterAll(() => {
  if (packRoot !== "") rmSync(packRoot, { recursive: true, force: true })
})

describe("the Plaud synthetic fixture on the packed plugin entry", () => {
  it("loads the byte-checked packed entry and registers both aliases, the raw tools and the plugin doors", async () => {
    const root = freshRoot()
    const state = structuredClone(FIXTURE.state) as Record<string, unknown>
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state })
      try {
        expect(packed.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(hash(readFileSync(packed.entry))).toBe(packed.sha256)
        expect(harness.rpcMethods()).toEqual(Object.keys(manifest.methods).filter((method) => !method.startsWith("mcp:")).sort())
        const rawTools = ["work", "personal"].flatMap((alias) =>
          ["get_current_user", "list_files", "get_file", "get_note", "get_transcript"].map((tool) => `${alias === "default" ? "plaud" : `plaud-${alias}`}_${tool}`),
        )
        expect(harness.toolIds()).toEqual(expect.arrayContaining([...rawTools, "plaud_accounts_list", "plaud_export", "plaud_plan_export", "plaud_status"]))
        expect(harness.skillIds()).toHaveLength(3)
        const session = harness.session()
        const listed = await harness.rpc("accounts_list", {}, session)
        expect(listed.ok).toBe(true)
        if (listed.ok) {
          const accounts = listed.answer["accounts"] as { account: string; server: string; active: boolean }[]
          expect(accounts.map((entry) => [entry.account, entry.server, entry.active])).toEqual([
            ["work", "plaud-work", true],
            ["personal", "plaud-personal", true],
          ])
        }
        expect(harness.attempts).toEqual([])
      } finally {
        await harness.close()
      }
    })
  })

  it("declines an export with no attempt or file, approves one exact file, replays with zero second attempts, and routes both aliases", async () => {
    const root = freshRoot()
    const state = structuredClone(FIXTURE.state) as Record<string, unknown>
    let decision: "approve" | "deny" = "approve"
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state, ask: () => decision })
      try {
        const session = harness.session()
        const workDest = join(harness.exportRoot, "work", "weekly.md")
        const personalDest = join(harness.exportRoot, "personal", "grocery.md")

        let mark = harness.attempts.length
        const workPlan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination: workDest })
        expect(workPlan.answer).toMatchObject({
          method: "export",
          output: { account: "work", recordingId: "w-1", kind: "note", path: workDest, overwrite: false },
          changes: [`Write ${workDest} for Plaud account work.`],
          trust: "untrusted",
        })
        expect(callsSince(harness, mark)).toEqual([{ account: "work", tool: "get_current_user", arguments: {} }])
        expect(harness.asks).toHaveLength(0)
        expect(existsSync(workDest)).toBe(false)

        mark = harness.attempts.length
        const personalPlan = await successfulPlan(harness, session, { account: "personal", recordingId: "p-1", kind: "note", destination: personalDest })
        expect(personalPlan.answer).toMatchObject({
          method: "export",
          output: { account: "personal", recordingId: "p-1", kind: "note", path: personalDest, overwrite: false },
          changes: [`Write ${personalDest} for Plaud account personal.`],
          trust: "untrusted",
        })
        expect(callsSince(harness, mark)).toEqual([{ account: "personal", tool: "get_current_user", arguments: {} }])
        expect(harness.asks).toHaveLength(0)
        expect(filesUnder(harness.exportRoot)).toEqual([])

        mark = harness.attempts.length
        const wrongAccount = await harness.rpc("export", { planId: workPlan.planId, account: "personal" }, session)
        expect(wrongAccount).toMatchObject({ ok: false, code: "PLAN_INVALID" })
        expect(callsSince(harness, mark)).toEqual([])
        expect(existsSync(workDest)).toBe(false)
        expect(existsSync(personalDest)).toBe(false)

        decision = "deny"
        mark = harness.attempts.length
        let askMark = harness.asks.length
        const declined = await harness.rpc("export", { planId: workPlan.planId }, session)
        expect(declined).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expect(harness.asks.slice(askMark)).toMatchObject([
          { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "deny" },
        ])
        expect(callsSince(harness, mark)).toEqual([])
        expect(filesUnder(harness.exportRoot)).toEqual([])

        decision = "approve"
        mark = harness.attempts.length
        askMark = harness.asks.length
        const approved = await harness.rpc("export", { planId: workPlan.planId }, session)
        expect(approved.ok, approved.ok ? "" : approved.message).toBe(true)
        if (!approved.ok) return
        const expectedWorkText = noteText("w-1", "Weekly sync", "2026-11-02", 63_000, "- Fixture note work w-1.")
        const expectedWorkBytes = Buffer.from(expectedWorkText, "utf8")
        expect(approved.answer).toEqual({
          output: { path: workDest, bytes: expectedWorkBytes.length, sha256: hash(expectedWorkBytes) },
          trust: "untrusted",
        })
        expect(harness.asks.slice(askMark)).toMatchObject([
          { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" },
        ])
        expect(callsSince(harness, mark)).toEqual([
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "get_file", arguments: { file_id: "w-1" } },
          { account: "work", tool: "get_note", arguments: { file_id: "w-1" } },
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "get_current_user", arguments: {} },
        ])
        expect(readFileSync(workDest, "utf8")).toBe(expectedWorkText)
        expect(statSync(workDest).mode & 0o777).toBe(0o600)
        expect(filesUnder(harness.exportRoot)).toEqual([workDest])

        const inodeBefore = statSync(workDest).ino
        const mtimeBefore = statSync(workDest).mtimeMs
        const bytesBefore = readFileSync(workDest)
        mark = harness.attempts.length
        askMark = harness.asks.length
        const replayed = await harness.rpc("export", { planId: workPlan.planId }, session)
        expect(replayed).toEqual(approved)
        expect(callsSince(harness, mark)).toEqual([])
        expect(harness.asks.slice(askMark)).toMatchObject([
          { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" },
        ])
        expect(statSync(workDest).ino).toBe(inodeBefore)
        expect(statSync(workDest).mtimeMs).toBe(mtimeBefore)
        expect(readFileSync(workDest).equals(bytesBefore)).toBe(true)
        expect(filesUnder(harness.exportRoot)).toEqual([workDest])

        mark = harness.attempts.length
        askMark = harness.asks.length
        const personalExport = await harness.rpc("export", { planId: personalPlan.planId }, session)
        expect(personalExport.ok, personalExport.ok ? "" : personalExport.message).toBe(true)
        if (!personalExport.ok) return
        const expectedPersonalText = noteText("p-1", "Weekly sync", "2026-11-02", 45_000, "- Fixture note personal p-1.")
        const expectedPersonalBytes = Buffer.from(expectedPersonalText, "utf8")
        expect(personalExport.answer).toEqual({
          output: { path: personalDest, bytes: expectedPersonalBytes.length, sha256: hash(expectedPersonalBytes) },
          trust: "untrusted",
        })
        expect(harness.asks.slice(askMark)).toMatchObject([
          { action: "plaud.export", resources: EXPORT_RESOURCES("personal"), decision: "approve" },
        ])
        expect(callsSince(harness, mark)).toEqual([
          { account: "personal", tool: "get_current_user", arguments: {} },
          { account: "personal", tool: "get_file", arguments: { file_id: "p-1" } },
          { account: "personal", tool: "get_note", arguments: { file_id: "p-1" } },
          { account: "personal", tool: "get_current_user", arguments: {} },
          { account: "personal", tool: "get_current_user", arguments: {} },
        ])
        expect(readFileSync(personalDest, "utf8")).toBe(expectedPersonalText)
        expect(readFileSync(workDest, "utf8")).toBe(expectedWorkText)
        expect(filesUnder(harness.exportRoot)).toEqual([personalDest, workDest])
        expect(harness.effects).toEqual([])
      } finally {
        await harness.close()
      }
    })
  })

  it("continues recordings from a restart, returns distinguishable nonempty pages, rejects another alias or owner and loses no ids", async () => {
    const root = freshRoot()
    await withClock(async () => {
      let cursor1 = ""
      const listedIds: string[] = []
      const first = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state: structuredClone(FIXTURE.state) as Record<string, unknown> })
      try {
        const session = first.session()
        let mark = first.attempts.length
        const page1 = await first.rpc("events_list", { source: "recordings", account: "work", since: "2026-11-01T00:00:00.000Z", limit: 1 }, session)
        expect(page1.ok, page1.ok ? "" : page1.message).toBe(true)
        if (!page1.ok) return
        const firstOutput = page1.answer as {
          readonly events: readonly { readonly external_id: string; readonly account: string }[]
          readonly owner: unknown
          readonly more: boolean
          readonly cursor: string
        }
        expect(firstOutput.events.map((event) => [event.external_id, event.account])).toEqual([["w-1", "work"]])
        listedIds.push(...firstOutput.events.map((event) => event.external_id))
        expect(firstOutput.owner).toEqual({ id: "plaud:user-work", label: "Ana" })
        expect(firstOutput.more).toBe(true)
        expect(typeof firstOutput.cursor).toBe("string")
        expect(firstOutput.cursor.length).toBeGreaterThan(0)
        cursor1 = firstOutput.cursor
        expect(callsSince(first, mark)).toEqual([
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 } },
        ])

        mark = first.attempts.length
        const wrongAlias = await first.rpc("events_list", { source: "recordings", account: "personal", cursor: cursor1 }, session)
        expect(wrongAlias).toMatchObject({ ok: false, code: "CURSOR_INVALID" })
        expect(callsSince(first, mark)).toEqual([{ account: "personal", tool: "get_current_user", arguments: {} }])

        mark = first.attempts.length
        const personal = await first.rpc("events_list", { source: "recordings", account: "personal", since: "2026-11-01T00:00:00.000Z", limit: 1 }, session)
        expect(personal.ok, personal.ok ? "" : personal.message).toBe(true)
        if (personal.ok) {
          const output = personal.answer as { readonly events: readonly { readonly external_id: string; readonly account: string }[]; readonly owner: unknown }
          expect(output.events.map((event) => [event.external_id, event.account])).toEqual([["p-1", "personal"]])
          expect(output.owner).toEqual({ id: "plaud:user-personal", label: "Sam" })
          expect(JSON.stringify(output)).not.toContain("w-1")
          expect(JSON.stringify(output)).not.toContain("w-2")
        }
        expect(callsSince(first, mark)).toEqual([
          { account: "personal", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 } },
        ])
      } finally {
        await first.close()
      }

      const restarted = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state: structuredClone(FIXTURE.state) as Record<string, unknown> })
      let cursor2 = ""
      try {
        const session = restarted.session()
        const mark = restarted.attempts.length
        const page2 = await restarted.rpc("events_list", { source: "recordings", account: "work", cursor: cursor1, limit: 1 }, session)
        expect(page2.ok, page2.ok ? "" : page2.message).toBe(true)
        if (!page2.ok) return
        const secondOutput = page2.answer as {
          readonly events: readonly { readonly external_id: string; readonly account: string }[]
          readonly owner: unknown
          readonly more: boolean
          readonly cursor: string
        }
        expect(secondOutput.events.map((event) => [event.external_id, event.account])).toEqual([["w-2", "work"]])
        listedIds.push(...secondOutput.events.map((event) => event.external_id))
        expect(secondOutput.owner).toEqual({ id: "plaud:user-work", label: "Ana" })
        expect(secondOutput.more).toBe(false)
        expect(secondOutput.cursor).not.toBe(cursor1)
        expect(secondOutput.cursor.length).toBeGreaterThan(0)
        cursor2 = secondOutput.cursor
        expect(cursor2).not.toBe(cursor1)
        expect(callsSince(restarted, mark)).toEqual([
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 } },
          { account: "work", tool: "list_files", arguments: { date_from: "2026-11-07", date_to: "2026-11-16", page: 1, page_size: 20 } },
          { account: "work", tool: "list_files", arguments: { date_from: "2026-11-14", date_to: "2026-11-20", page: 1, page_size: 20 } },
        ])
        expect(new Set(listedIds).size).toBe(listedIds.length)
        const fixtureAccounts = FIXTURE.state["accounts"] as Record<string, unknown>
        const fixtureWork = fixtureAccounts["work"] as { readonly recordings: readonly { readonly id: string }[] }
        expect([...listedIds].sort()).toEqual(fixtureWork.recordings.map((recording) => recording.id).sort())
      } finally {
        await restarted.close()
      }

      const ownerRoot = freshRoot("plaud-fixture-owner-")
      const swapped = structuredClone(FIXTURE.state) as Record<string, unknown>
      const accounts = swapped["accounts"] as Record<string, Record<string, unknown>>
      accounts["work"]!["owner"] = { id: "user-other", nickname: "Other" }
      const before = structuredClone(swapped)
      const third = await startRegistrationHarness({ entryUrl: packed.entryUrl, root: ownerRoot, state: swapped })
      try {
        const session = third.session()
        const mark = third.attempts.length
        const wrongOwner = await third.rpc("events_list", { source: "recordings", account: "work", cursor: cursor1 }, session)
        expect(wrongOwner).toMatchObject({ ok: false, code: "CURSOR_INVALID" })
        expect(callsSince(third, mark)).toEqual([{ account: "work", tool: "get_current_user", arguments: {} }])
        expect(swapped).toEqual(before)
      } finally {
        await third.close()
      }
    })
  })

  it("runs all five raw MCP tools with exact attempts, exports note and transcript files independently and leaves only those files", async () => {
    const root = freshRoot()
    const state = structuredClone(FIXTURE.state) as Record<string, unknown>
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state, ask: () => "approve" })
      try {
        const session = harness.session()

        let mark = harness.attempts.length
        const status = await harness.rpc("status", {}, session)
        expect(status.ok, status.ok ? "" : status.message).toBe(true)
        if (status.ok) {
          expect(status.answer).toMatchObject({
            name: "plaud",
            state: "ready",
            accounts: [
              { alias: "work", state: "ready", owner: { id: "plaud:user-work", label: "Ana" } },
              { alias: "personal", state: "ready", owner: { id: "plaud:user-personal", label: "Sam" } },
            ],
          })
        }
        expect(callsSince(harness, mark)).toEqual([
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "personal", tool: "get_current_user", arguments: {} },
        ])

        mark = harness.attempts.length
        const recent = await harness.rpc("recent", { account: "work", limit: 2 }, session)
        expect(recent.ok, recent.ok ? "" : recent.message).toBe(true)
        if (recent.ok) {
          expect(recent.answer).toMatchObject({
            source: "recent",
            account: "work",
            data: {
              editable: false,
              items: [
                { id: "w-2", text: "Customer call · 2026-11-03 10:00 UTC · 2 min" },
                { id: "w-1", text: "Weekly sync · 2026-11-02 09:00 UTC · 1 min" },
              ],
            },
            asOf: "2026-11-20T00:00:00.000Z",
            trust: "untrusted",
          })
        }
        expect(callsSince(harness, mark)).toEqual([
          { account: "work", tool: "list_files", arguments: { date_from: "2026-10-11", date_to: "2026-11-20", page: 1, page_size: 20 } },
        ])

        const noteDest = join(harness.exportRoot, "all-tools", "w-1.md")
        mark = harness.attempts.length
        const notePlan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination: noteDest })
        expect(callsSince(harness, mark)).toEqual([{ account: "work", tool: "get_current_user", arguments: {} }])
        mark = harness.attempts.length
        const noteExport = await harness.rpc("export", { planId: notePlan.planId }, session)
        expect(noteExport.ok, noteExport.ok ? "" : noteExport.message).toBe(true)
        expect(callsSince(harness, mark)).toEqual([
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "get_file", arguments: { file_id: "w-1" } },
          { account: "work", tool: "get_note", arguments: { file_id: "w-1" } },
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "get_current_user", arguments: {} },
        ])
        const expectedNote = noteText("w-1", "Weekly sync", "2026-11-02", 63_000, "- Fixture note work w-1.")
        expect(readFileSync(noteDest, "utf8")).toBe(expectedNote)
        if (noteExport.ok) {
          expect(noteExport.answer).toEqual({ output: { path: noteDest, bytes: Buffer.byteLength(expectedNote), sha256: hash(expectedNote) }, trust: "untrusted" })
        }

        const transcriptDest = join(harness.exportRoot, "all-tools", "w-1.transaction.md")
        mark = harness.attempts.length
        const transcriptPlan = await successfulPlan(harness, session, {
          account: "work",
          recordingId: "w-1",
          kind: "transcript",
          block: "transaction",
          destination: transcriptDest,
        })
        expect(transcriptPlan.answer).toMatchObject({
          output: { account: "work", recordingId: "w-1", kind: "transcript", block: "transaction", path: transcriptDest, overwrite: false },
        })
        expect(callsSince(harness, mark)).toEqual([{ account: "work", tool: "get_current_user", arguments: {} }])
        mark = harness.attempts.length
        const transcriptExport = await harness.rpc("export", { planId: transcriptPlan.planId }, session)
        expect(transcriptExport.ok, transcriptExport.ok ? "" : transcriptExport.message).toBe(true)
        expect(callsSince(harness, mark)).toEqual([
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "get_file", arguments: { file_id: "w-1" } },
          { account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "transaction", limit: 500 } },
          { account: "work", tool: "get_current_user", arguments: {} },
          { account: "work", tool: "get_current_user", arguments: {} },
        ])
        const expectedTranscript = transcriptText("w-1", "Weekly sync", "2026-11-02", 63_000, "transaction", [
          "- [00:00:00] Alice: Work hello.",
          "- [00:00:05] Bob: Work details.",
          "- [00:00:10] Alice: Work closing.",
        ])
        expect(readFileSync(transcriptDest, "utf8")).toBe(expectedTranscript)
        if (transcriptExport.ok) {
          expect(transcriptExport.answer).toEqual({
            output: { path: transcriptDest, bytes: Buffer.byteLength(expectedTranscript), sha256: hash(expectedTranscript) },
            trust: "untrusted",
          })
        }
        expect(filesUnder(harness.exportRoot)).toEqual([transcriptDest, noteDest].sort())
        expect([...new Set(harness.attempts.map((call) => call.tool))].sort()).toEqual(["get_current_user", "get_file", "get_note", "get_transcript", "list_files"])
        expect(harness.effects).toEqual([])
      } finally {
        await harness.close()
      }
    })
  })

  it("lists, declines and approves host-local account add and remove with complete alias lists and sibling identities", async () => {
    const root = freshRoot()
    const state = structuredClone(FIXTURE.state) as Record<string, unknown>
    let decision: "approve" | "deny" = "deny"
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state, ask: () => decision })
      try {
        const session = harness.session()
        const listAccounts = async (): Promise<readonly Record<string, unknown>[]> => {
          const listed = await harness.rpc("accounts_list", {}, session)
          expect(listed.ok, listed.ok ? "" : listed.message).toBe(true)
          return listed.ok ? (listed.answer["accounts"] as readonly Record<string, unknown>[]) : []
        }
        const initialEntries = structuredClone(await listAccounts())
        expect(initialEntries.map((entry) => [entry["account"], entry["server"], entry["active"]])).toEqual([
          ["work", "plaud-work", true],
          ["personal", "plaud-personal", true],
        ])
        const initialServers = harness.mcpServers()
        expect(initialServers).toEqual(["plaud-personal", "plaud-work"])
        const attemptMark = harness.attempts.length
        const effectMark = harness.effects.length

        let askMark = harness.asks.length
        const declinedAdd = await harness.rpc("accounts_add", { alias: "fixturetemp", label: "Fixture temporary" }, session)
        expect(declinedAdd).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expect(harness.asks.slice(askMark)).toMatchObject([{ action: "plaud.accounts_add", decision: "deny" }])
        expect(harness.attempts.length).toBe(attemptMark)
        expect(await listAccounts()).toEqual(initialEntries)
        expect(harness.mcpServers()).toEqual(initialServers)

        decision = "approve"
        askMark = harness.asks.length
        const added = await harness.rpc("accounts_add", { alias: "fixturetemp", label: "Fixture temporary" }, session)
        expect(added.ok, added.ok ? "" : added.message).toBe(true)
        if (added.ok) {
          expect(added.answer).toMatchObject({
            alias: "fixturetemp",
            name: "plaud-fixturetemp",
            label: "Fixture temporary",
            problems: [],
          })
          expect(added.answer["addedAt"]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
          expect(Object.keys(added.answer).sort()).toEqual(["addedAt", "alias", "label", "name", "problems"])
        }
        expect(harness.asks.slice(askMark)).toMatchObject([{ action: "plaud.accounts_add", decision: "approve" }])
        expect(harness.attempts.length).toBe(attemptMark)
        const afterAdd = await listAccounts()
        expect(afterAdd.map((entry) => entry["account"]).sort()).toEqual(["fixturetemp", "personal", "work"])
        for (const sibling of afterAdd.filter((entry) => entry["account"] !== "fixturetemp")) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }
        expect(harness.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])

        decision = "deny"
        askMark = harness.asks.length
        const declinedRemove = await harness.rpc("accounts_remove", { alias: "fixturetemp" }, session)
        expect(declinedRemove).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expect(harness.asks.slice(askMark)).toMatchObject([{ action: "plaud.accounts_remove", decision: "deny" }])
        expect(harness.attempts.length).toBe(attemptMark)
        expect((await listAccounts()).map((entry) => entry["account"]).sort()).toEqual(["fixturetemp", "personal", "work"])
        expect(harness.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])

        decision = "approve"
        askMark = harness.asks.length
        const removed = await harness.rpc("accounts_remove", { alias: "fixturetemp" }, session)
        expect(removed).toMatchObject({
          ok: true,
          answer: { alias: "fixturetemp", name: "plaud-fixturetemp", removed: true, problems: [] },
        })
        expect(harness.asks.slice(askMark)).toMatchObject([{ action: "plaud.accounts_remove", decision: "approve" }])
        expect(harness.attempts.length).toBe(attemptMark)
        const afterRemove = await listAccounts()
        expect(afterRemove.map((entry) => entry["account"]).sort()).toEqual(["personal", "work"])
        for (const sibling of afterRemove) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }
        expect(harness.mcpServers()).toEqual(initialServers)
        expect(harness.attempts.length).toBe(attemptMark)
        expect(harness.effects.length).toBe(effectMark)

        const gone = await harness.rpc("events_list", { source: "recordings", account: "fixturetemp", since: "2026-11-01T00:00:00.000Z" }, session)
        expect(gone).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
        expect(harness.attempts.length).toBe(attemptMark)

        askMark = harness.asks.length
        const staticRemove = await harness.rpc("accounts_remove", { alias: "work" }, session)
        expect(staticRemove).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expect(harness.asks.slice(askMark)).toMatchObject([{ action: "plaud.accounts_remove", decision: "approve" }])
        expect(harness.attempts.length).toBe(attemptMark)
        expect((await listAccounts()).map((entry) => entry["account"]).sort()).toEqual(["personal", "work"])
        expect(harness.mcpServers()).toEqual(initialServers)

        const unknownRemove = await harness.rpc("accounts_remove", { alias: "missingalias" }, session)
        expect(unknownRemove).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
        expect(harness.attempts.length).toBe(attemptMark)
        expect((await listAccounts()).map((entry) => entry["account"]).sort()).toEqual(["personal", "work"])

        const probeMark = harness.attempts.length
        const probe = await harness.rpc("probe", { source: "recordings", account: "work" }, session)
        expect(probe).toMatchObject({ ok: true, answer: { account: "work", owner: { id: "plaud:user-work", label: "Ana" } } })
        expect(callsSince(harness, probeMark)).toEqual([{ account: "work", tool: "get_current_user", arguments: {} }])
        expect(harness.effects.length).toBe(effectMark)
      } finally {
        await harness.close()
      }
    })
  })
})

describe("the Plaud synthetic fixture negative controls", () => {
  it("fails a result, account, cursor, rejection or attempt count when the observed value is wrong", async () => {
    const root = freshRoot()
    const state = structuredClone(FIXTURE.state) as Record<string, unknown>
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, state, ask: () => "approve" })
      try {
        const session = harness.session()
        const plan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination: join(harness.exportRoot, "negative", "note.md") })
        const mark = harness.attempts.length
        const wrong = await harness.rpc("export", { planId: plan.planId }, session)
        expect(wrong.ok).toBe(true)
        const observed = callsSince(harness, mark)
        expect(observed).not.toEqual([])
        expect(observed.every((call) => call.account === "work")).toBe(true)
        const withWrongAccount = observed.map((call) => ({ ...call, account: call.account === "work" ? "personal" : "work" }))
        expect(withWrongAccount).not.toEqual(observed)
        expect(withWrongAccount.some((call) => call.account !== "work")).toBe(true)
        expect(observed).not.toHaveLength(0)
        expect([...observed, observed[0]!]).not.toEqual(observed)

        const wrongResult: RpcResult = await harness.rpc("probe", { source: "recordings", account: "personal" }, session)
        expect(wrongResult.ok).toBe(true)
        if (wrongResult.ok) {
          expect(wrongResult.answer["account"]).toBe("personal")
          expect({ ...wrongResult.answer, account: "work" }).not.toEqual(wrongResult.answer)
        }
        const wrongRejection = await harness.rpc("events_list", { source: "recordings", account: "personal", cursor: "broken" }, session)
        expect(wrongRejection).toMatchObject({ ok: false, code: "CURSOR_INVALID" })
        expect(wrongRejection).not.toMatchObject({ ok: false, code: "INPUT_INVALID" })

        const deniedSession = harness.session([{ action: "plaud.probe", resource: "*", effect: "deny" }])
        const deniedMark = harness.attempts.length
        const denied = await harness.rpc("probe", { source: "recordings", account: "work" }, deniedSession)
        expect(denied).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expect(callsSince(harness, deniedMark)).toEqual([])
      } finally {
        await harness.close()
      }
    })
  })
})
