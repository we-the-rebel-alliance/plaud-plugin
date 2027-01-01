/**
 * Host-level proofs for the programmatic Plaud synthetic fixture through the byte-checked packed plugin entry and the
 * faithful public registration harness.
 *
 * The tests drive the plugin's real registered RPC and tool callbacks against the fixture state and the fixture
 * factory's actual captured adapters, with the contract's public host registration and a disposable SQLite execution
 * journal. They verify exact provider requests, answers, outcomes and ordered attempts; declined versus approved asks
 * with full resources and no early dispatch; plan replay with zero second attempts; complete export trees with
 * directories, symlinks, bytes and modes in disposable directories; the second alias; all five raw MCP tools; cursor
 * continuation and owner refusal across restarts including the final cursor; durable host-local account add, removal
 * and refusal across reopen; and genuine negative controls through the actual boundaries. No embedded SDK, model turn,
 * network, real account or release qualification is involved.
 */
import { createHash } from "node:crypto"
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isTrustedSyntheticFixture, syntheticProviderFixture, type SyntheticProviderFixtureSpec } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { makeEvent } from "@we-the-rebel-alliance/plugin-contract/events"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { manifest, packageName, version } from "../../src/manifest.js"
import { createFixture } from "../conformance/synthetic-fixture.js"
import { packPlugin, type PackedPlugin } from "../support/packed-plugin.js"
import { startRegistrationHarness, type RegistrationHarness, type RpcResult } from "./registration-harness.js"

const NOW = Date.parse("2026-11-20T00:00:00.000Z")
let capturedSpec: SyntheticProviderFixtureSpec | undefined
const FIXTURE = createFixture((spec) => {
  capturedSpec = spec
  return syntheticProviderFixture(spec)
})
if (capturedSpec === undefined) throw new Error("the Plaud fixture factory did not expose its specification")
const FIXTURE_SPEC = capturedSpec
const roots: string[] = []
let packRoot = ""
let packed: PackedPlugin

function freshRoot(prefix = "plaud-fixture-host-"): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  roots.push(root)
  return root
}

function fixtureState(): Record<string, unknown> {
  return structuredClone(FIXTURE.state) as Record<string, unknown>
}

function cloneJson<T>(value: T): T {
  return structuredClone(value)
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

function attemptsSince(harness: RegistrationHarness, mark: number): readonly { readonly server: string; readonly account: string; readonly tool: string; readonly arguments: unknown; readonly ok: boolean; readonly error?: string }[] {
  return harness.attempts.slice(mark).map((call) => ({
    server: call.server,
    account: call.account,
    tool: call.tool,
    arguments: call.arguments,
    ok: call.ok,
    ...(call.error === undefined ? {} : { error: call.error }),
  }))
}

function expectAsk(
  harness: RegistrationHarness,
  attemptMark: number,
  askMark: number,
  expected: { readonly action: string; readonly resources: readonly string[]; readonly decision: "approve" | "deny" },
): void {
  expect(harness.asks).toHaveLength(askMark + 1)
  const ask = harness.asks[askMark]!
  expect(ask).toMatchObject({
    action: expected.action,
    resources: expected.resources,
    decision: expected.decision,
    attemptsBefore: attemptMark,
    metadata: { required: true },
  })
  if (askMark > 0) expect(ask.order).toBeGreaterThan(harness.asks[askMark - 1]!.order)
  if (harness.attempts.length > attemptMark) expect(ask.order).toBeLessThan(harness.attempts[attemptMark]!.order)
}

interface TreeEntry {
  readonly path: string
  readonly type: "directory" | "file" | "symlink" | "other"
  readonly mode: string
  readonly bytes?: number
  readonly sha256?: string
  readonly content?: string
  readonly target?: string
}

const hash = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex")
const byPath = (left: TreeEntry, right: TreeEntry): number => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
const modeOf = (mode: number): string => `0${(mode & 0o777).toString(8).padStart(3, "0")}`

function treeOf(root: string): readonly TreeEntry[] {
  if (!existsSync(root)) return []
  const entries: TreeEntry[] = []
  const walk = (absolute: string, relative: string): void => {
    const stat = lstatSync(absolute)
    if (stat.isSymbolicLink()) {
      entries.push({ path: relative, type: "symlink", mode: modeOf(stat.mode), target: readlinkSync(absolute) })
      return
    }
    if (stat.isDirectory()) {
      entries.push({ path: relative, type: "directory", mode: modeOf(stat.mode) })
      for (const name of readdirSync(absolute).sort()) walk(join(absolute, name), relative === "." ? name : `${relative}/${name}`)
      return
    }
    if (stat.isFile()) {
      const data = readFileSync(absolute)
      entries.push({ path: relative, type: "file", mode: modeOf(stat.mode), bytes: data.length, sha256: hash(data), content: data.toString("utf8") })
      return
    }
    entries.push({ path: relative, type: "other", mode: modeOf(stat.mode) })
  }
  walk(root, ".")
  return entries.sort(byPath)
}

function dirEntry(path: string): TreeEntry {
  return { path, type: "directory", mode: "0700" }
}

function fileEntry(path: string, content: string): TreeEntry {
  const bytes = Buffer.from(content, "utf8")
  return { path, type: "file", mode: "0600", bytes: bytes.length, sha256: hash(bytes), content }
}

function linkEntry(path: string, target: string): TreeEntry {
  return { path, type: "symlink", mode: "0777", target }
}

function expectedTree(entries: readonly TreeEntry[]): readonly TreeEntry[] {
  return [...entries].sort(byPath)
}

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
    const state = fixtureState()
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state })
      try {
        expect(isTrustedSyntheticFixture(FIXTURE)).toBe(true)
        expect(FIXTURE_SPEC.plugin).toBe("plaud")
        expect(typeof FIXTURE_SPEC.mcp?.call).toBe("function")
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
        expect(treeOf(harness.exportRoot)).toEqual(expectedTree([dirEntry(".")]))
      } finally {
        await harness.close()
      }
    })
  })

  it("declines an export with no attempt or file, approves one exact file, replays with zero second attempts, and routes both aliases", async () => {
    const root = freshRoot()
    const state = fixtureState()
    let decision: "approve" | "deny" = "approve"
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state, ask: () => decision })
      try {
        const session = harness.session()
        const workDest = join(harness.exportRoot, "work", "weekly.md")
        const personalDest = join(harness.exportRoot, "personal", "grocery.md")
        const initialTree = expectedTree([dirEntry(".")])
        expect(treeOf(harness.exportRoot)).toEqual(initialTree)

        let mark = harness.attempts.length
        const workPlan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination: workDest })
        const { planId: workPlanId, ...workPlanShown } = workPlan.answer
        expect(typeof workPlanId).toBe("string")
        expect(workPlanShown).toEqual({
          method: "export",
          output: { account: "work", recordingId: "w-1", kind: "note", path: workDest, overwrite: false },
          changes: [`Write ${workDest} for Plaud account work.`],
          trust: "untrusted",
        })
        expect(attemptsSince(harness, mark)).toEqual([{ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true }])
        expect(harness.asks).toHaveLength(0)
        expect(treeOf(harness.exportRoot)).toEqual(initialTree)

        mark = harness.attempts.length
        const personalPlan = await successfulPlan(harness, session, { account: "personal", recordingId: "p-1", kind: "note", destination: personalDest })
        const { planId: personalPlanId, ...personalPlanShown } = personalPlan.answer
        expect(typeof personalPlanId).toBe("string")
        expect(personalPlanShown).toEqual({
          method: "export",
          output: { account: "personal", recordingId: "p-1", kind: "note", path: personalDest, overwrite: false },
          changes: [`Write ${personalDest} for Plaud account personal.`],
          trust: "untrusted",
        })
        expect(attemptsSince(harness, mark)).toEqual([{ server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true }])
        expect(harness.asks).toHaveLength(0)
        expect(treeOf(harness.exportRoot)).toEqual(initialTree)

        mark = harness.attempts.length
        const askCount = harness.asks.length
        const wrongAccount = await harness.rpc("export", { planId: workPlanId, account: "personal" }, session)
        expect(wrongAccount).toMatchObject({ ok: false, code: "PLAN_INVALID" })
        expect(attemptsSince(harness, mark)).toEqual([])
        expect(harness.asks).toHaveLength(askCount)
        expect(treeOf(harness.exportRoot)).toEqual(initialTree)

        decision = "deny"
        mark = harness.attempts.length
        let askMark = harness.asks.length
        const declined = await harness.rpc("export", { planId: workPlanId }, session)
        expect(declined).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expectAsk(harness, mark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "deny" })
        expect(attemptsSince(harness, mark)).toEqual([])
        expect(treeOf(harness.exportRoot)).toEqual(initialTree)

        decision = "approve"
        mark = harness.attempts.length
        askMark = harness.asks.length
        const approved = await harness.rpc("export", { planId: workPlanId }, session)
        expect(approved.ok, approved.ok ? "" : approved.message).toBe(true)
        if (!approved.ok) return
        const expectedWorkText = noteText("w-1", "Weekly sync", "2026-11-02", 63_000, "- Fixture note work w-1.")
        const expectedWorkBytes = Buffer.from(expectedWorkText, "utf8")
        expect(approved.answer).toEqual({
          output: { path: workDest, bytes: expectedWorkBytes.length, sha256: hash(expectedWorkBytes) },
          trust: "untrusted",
        })
        expectAsk(harness, mark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" })
        expect(attemptsSince(harness, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1" }, ok: true },
          { server: "plaud-work", account: "work", tool: "get_note", arguments: { file_id: "w-1" }, ok: true },
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
        ])
        const workTree = expectedTree([dirEntry("."), dirEntry("work"), fileEntry("work/weekly.md", expectedWorkText)])
        expect(treeOf(harness.exportRoot)).toEqual(workTree)
        expect(readFileSync(workDest, "utf8")).toBe(expectedWorkText)
        expect(statSync(workDest).mode & 0o777).toBe(0o600)
        expect(statSync(join(harness.exportRoot, "work")).mode & 0o777).toBe(0o700)

        const inodeBefore = statSync(workDest).ino
        const mtimeBefore = statSync(workDest).mtimeMs
        const bytesBefore = readFileSync(workDest)
        mark = harness.attempts.length
        askMark = harness.asks.length
        const replayed = await harness.rpc("export", { planId: workPlanId }, session)
        expect(replayed).toEqual(approved)
        expectAsk(harness, mark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" })
        expect(attemptsSince(harness, mark)).toEqual([])
        expect(statSync(workDest).ino).toBe(inodeBefore)
        expect(statSync(workDest).mtimeMs).toBe(mtimeBefore)
        expect(readFileSync(workDest).equals(bytesBefore)).toBe(true)
        expect(treeOf(harness.exportRoot)).toEqual(workTree)

        mark = harness.attempts.length
        askMark = harness.asks.length
        const personalExport = await harness.rpc("export", { planId: personalPlanId }, session)
        expect(personalExport.ok, personalExport.ok ? "" : personalExport.message).toBe(true)
        if (!personalExport.ok) return
        const expectedPersonalText = noteText("p-1", "Weekly sync", "2026-11-02", 45_000, "- Fixture note personal p-1.")
        const expectedPersonalBytes = Buffer.from(expectedPersonalText, "utf8")
        expect(personalExport.answer).toEqual({
          output: { path: personalDest, bytes: expectedPersonalBytes.length, sha256: hash(expectedPersonalBytes) },
          trust: "untrusted",
        })
        expectAsk(harness, mark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("personal"), decision: "approve" })
        expect(attemptsSince(harness, mark)).toEqual([
          { server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-personal", account: "personal", tool: "get_file", arguments: { file_id: "p-1" }, ok: true },
          { server: "plaud-personal", account: "personal", tool: "get_note", arguments: { file_id: "p-1" }, ok: true },
          { server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true },
        ])
        expect(treeOf(harness.exportRoot)).toEqual(
          expectedTree([dirEntry("."), dirEntry("work"), fileEntry("work/weekly.md", expectedWorkText), dirEntry("personal"), fileEntry("personal/grocery.md", expectedPersonalText)]),
        )
        expect(readFileSync(workDest, "utf8")).toBe(expectedWorkText)
        expect(readFileSync(personalDest, "utf8")).toBe(expectedPersonalText)
        expect(harness.effects).toEqual([])
      } finally {
        await harness.close()
      }
    })
  })

  it("continues recordings from a restart, returns distinguishable pages, consumes the final cursor after another restart, rejects another alias or owner and loses no ids", async () => {
    const root = freshRoot()
    await withClock(async () => {
      let cursor1 = ""
      let cursor2 = ""
      const listedIds: string[] = []
      const firstState = fixtureState()
      const first = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: firstState })
      try {
        const session = first.session()
        let mark = first.attempts.length
        const page1 = await first.rpc("events_list", { source: "recordings", account: "work", since: "2026-11-01T00:00:00.000Z", limit: 1 }, session)
        expect(page1.ok, page1.ok ? "" : page1.message).toBe(true)
        if (!page1.ok) return
        const expectedFirstEvent = makeEvent({
          source: "recordings",
          account: "work",
          external_id: "w-1",
          kind: "meeting",
          occurred_at: Date.parse("2026-11-02T09:00:00Z"),
          thread: null,
          actors: [],
          title: "Weekly sync",
          text: "Recorded for 1 min.",
          url: null,
          labels: [],
          ids: { recordingId: "w-1" },
        })
        const { cursor: page1Cursor, ...page1Shown } = page1.answer
        expect(typeof page1Cursor).toBe("string")
        expect(String(page1Cursor).length).toBeGreaterThan(0)
        cursor1 = String(page1Cursor)
        listedIds.push("w-1")
        expect(page1Shown).toEqual({
          plugin: packageName,
          source: "recordings",
          account: "work",
          owner: { id: "plaud:user-work", label: "Ana" },
          events: [expectedFirstEvent],
          more: true,
          asOf: new Date(NOW).toISOString(),
          trust: "untrusted",
        })
        expect(attemptsSince(first, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 }, ok: true },
        ])

        mark = first.attempts.length
        const wrongAlias = await first.rpc("events_list", { source: "recordings", account: "personal", cursor: cursor1 }, session)
        expect(wrongAlias).toMatchObject({ ok: false, code: "CURSOR_INVALID" })
        expect(attemptsSince(first, mark)).toEqual([{ server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true }])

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
        expect(attemptsSince(first, mark)).toEqual([
          { server: "plaud-personal", account: "personal", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 }, ok: true },
        ])
        expect(firstState).toEqual(fixtureState())
      } finally {
        await first.close()
      }

      const restartedState = fixtureState()
      const restarted = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: restartedState })
      try {
        const session = restarted.session()
        const mark = restarted.attempts.length
        const page2 = await restarted.rpc("events_list", { source: "recordings", account: "work", cursor: cursor1, limit: 1 }, session)
        expect(page2.ok, page2.ok ? "" : page2.message).toBe(true)
        if (!page2.ok) return
        const expectedSecondEvent = makeEvent({
          source: "recordings",
          account: "work",
          external_id: "w-2",
          kind: "meeting",
          occurred_at: Date.parse("2026-11-03T10:00:00Z"),
          thread: null,
          actors: [],
          title: "Customer call",
          text: "Recorded for 2 min.",
          url: null,
          labels: [],
          ids: { recordingId: "w-2" },
        })
        const { cursor: page2Cursor, ...page2Shown } = page2.answer
        expect(typeof page2Cursor).toBe("string")
        expect(String(page2Cursor).length).toBeGreaterThan(0)
        expect(page2Cursor).not.toBe(cursor1)
        cursor2 = String(page2Cursor)
        listedIds.push("w-2")
        expect(page2Shown).toEqual({
          plugin: packageName,
          source: "recordings",
          account: "work",
          owner: { id: "plaud:user-work", label: "Ana" },
          events: [expectedSecondEvent],
          more: false,
          asOf: new Date(NOW).toISOString(),
          trust: "untrusted",
        })
        expect(attemptsSince(restarted, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 }, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-07", date_to: "2026-11-16", page: 1, page_size: 20 }, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-14", date_to: "2026-11-20", page: 1, page_size: 20 }, ok: true },
        ])
        expect(new Set(listedIds).size).toBe(listedIds.length)
        const fixtureAccounts = FIXTURE.state["accounts"] as Record<string, unknown>
        const fixtureWork = fixtureAccounts["work"] as { readonly recordings: readonly { readonly id: string }[] }
        expect([...listedIds].sort()).toEqual(fixtureWork.recordings.map((recording) => recording.id).sort())
        expect(restartedState).toEqual(fixtureState())
      } finally {
        await restarted.close()
      }

      const finalState = fixtureState()
      const finalHarness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: finalState })
      try {
        const session = finalHarness.session()
        const mark = finalHarness.attempts.length
        const finalPage = await finalHarness.rpc("events_list", { source: "recordings", account: "work", cursor: cursor2, limit: 1 }, session)
        expect(finalPage.ok, finalPage.ok ? "" : finalPage.message).toBe(true)
        if (!finalPage.ok) return
        const { cursor: finalCursor, ...finalShown } = finalPage.answer
        expect(typeof finalCursor).toBe("string")
        expect(String(finalCursor).length).toBeGreaterThan(0)
        expect(finalShown).toEqual({
          plugin: packageName,
          source: "recordings",
          account: "work",
          owner: { id: "plaud:user-work", label: "Ana" },
          events: [],
          more: false,
          asOf: new Date(NOW).toISOString(),
          trust: "untrusted",
        })
        expect(attemptsSince(finalHarness, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 }, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-07", date_to: "2026-11-16", page: 1, page_size: 20 }, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-14", date_to: "2026-11-20", page: 1, page_size: 20 }, ok: true },
        ])
        expect(finalState).toEqual(fixtureState())
      } finally {
        await finalHarness.close()
      }

      const addedRoot = freshRoot("plaud-fixture-added-")
      const addedState = fixtureState()
      const addedAccounts = addedState["accounts"] as Record<string, Record<string, unknown>>
      const addedRecordings = addedAccounts["work"]!["recordings"] as Record<string, unknown>[]
      const template = structuredClone(addedRecordings[1]!)
      template["id"] = "w-3"
      template["name"] = "Added call"
      template["start_at"] = "2026-11-06T09:00:00"
      template["created_at"] = "2026-11-06T09:00:00"
      template["duration"] = 90_000
      template["audio"] = "fixture audio w-3\n"
      template["note_tabs"] = [
        {
          data_id: "w-3-note",
          data_type: "auto_sum_note",
          data_tab_name: "Summary",
          data_content: "- Added note w-3.",
          data_error_code: 0,
        },
      ]
      addedRecordings.push(template)
      const added = await startRegistrationHarness({ entryUrl: packed.entryUrl, root: addedRoot, fixtureSpec: FIXTURE_SPEC, state: addedState })
      try {
        const session = added.session()
        const mark = added.attempts.length
        const addedPage = await added.rpc("events_list", { source: "recordings", account: "work", cursor: cursor2, limit: 1 }, session)
        expect(addedPage.ok, addedPage.ok ? "" : addedPage.message).toBe(true)
        if (!addedPage.ok) return
        const expectedEvent = makeEvent({
          source: "recordings",
          account: "work",
          external_id: "w-3",
          kind: "meeting",
          occurred_at: Date.parse("2026-11-06T09:00:00Z"),
          thread: null,
          actors: [],
          title: "Added call",
          text: "Recorded for 2 min.",
          url: null,
          labels: [],
          ids: { recordingId: "w-3" },
        })
        const { cursor: addedCursor, ...addedShown } = addedPage.answer
        expect(typeof addedCursor).toBe("string")
        expect(String(addedCursor).length).toBeGreaterThan(0)
        expect(addedShown).toEqual({
          plugin: packageName,
          source: "recordings",
          account: "work",
          owner: { id: "plaud:user-work", label: "Ana" },
          events: [expectedEvent],
          more: false,
          asOf: new Date(NOW).toISOString(),
          trust: "untrusted",
        })
        expect(attemptsSince(added, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-10-31", date_to: "2026-11-09", page: 1, page_size: 20 }, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-07", date_to: "2026-11-16", page: 1, page_size: 20 }, ok: true },
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-11-14", date_to: "2026-11-20", page: 1, page_size: 20 }, ok: true },
        ])
        expect(addedState).toEqual((() => {
          const expected = fixtureState()
          const expectedAccounts = expected["accounts"] as Record<string, Record<string, unknown>>
          ;(expectedAccounts["work"]!["recordings"] as Record<string, unknown>[]).push(structuredClone(template))
          return expected
        })())
      } finally {
        await added.close()
      }

      const ownerRoot = freshRoot("plaud-fixture-owner-")
      const swapped = fixtureState()
      const accounts = swapped["accounts"] as Record<string, Record<string, unknown>>
      accounts["work"]!["owner"] = { id: "user-other", nickname: "Other" }
      const before = structuredClone(swapped)
      const third = await startRegistrationHarness({ entryUrl: packed.entryUrl, root: ownerRoot, fixtureSpec: FIXTURE_SPEC, state: swapped })
      try {
        const session = third.session()
        const mark = third.attempts.length
        const wrongOwner = await third.rpc("events_list", { source: "recordings", account: "work", cursor: cursor2 }, session)
        expect(wrongOwner).toMatchObject({ ok: false, code: "CURSOR_INVALID" })
        expect(attemptsSince(third, mark)).toEqual([{ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true }])
        expect(swapped).toEqual(before)
      } finally {
        await third.close()
      }
    })
  })

  it("runs all five raw MCP tools with exact attempts, exports note and transcript files independently and leaves the complete tree with the earlier note intact", async () => {
    const root = freshRoot()
    const state = fixtureState()
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state, ask: () => "approve" })
      try {
        const session = harness.session()
        symlinkSync("sentinel-target", join(harness.exportRoot, "sentinel"))
        const baseTree = expectedTree([dirEntry("."), linkEntry("sentinel", "sentinel-target")])
        expect(treeOf(harness.exportRoot)).toEqual(baseTree)

        let mark = harness.attempts.length
        const status = await harness.rpc("status", {}, session)
        expect(status.ok, status.ok ? "" : status.message).toBe(true)
        if (status.ok) {
          expect(status.answer).toEqual({
            name: "plaud",
            version,
            host: {
              version: "2.6.7",
              range: "2.6.7",
              tested: [],
              note: "OpenCode 2.6.7 is the supported target for plaud, and has not been recorded as tested yet.",
            },
            state: "ready",
            accounts: [
              { alias: "work", state: "ready", owner: { id: "plaud:user-work", label: "Ana" } },
              { alias: "personal", state: "ready", owner: { id: "plaud:user-personal", label: "Sam" } },
            ],
            unguardedAgents: [],
            nextStep: null,
          })
        }
        expect(attemptsSince(harness, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true },
        ])

        mark = harness.attempts.length
        const recent = await harness.rpc("recent", { account: "work", limit: 2 }, session)
        expect(recent.ok, recent.ok ? "" : recent.message).toBe(true)
        if (recent.ok) {
          expect(recent.answer).toEqual({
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
        expect(attemptsSince(harness, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "list_files", arguments: { date_from: "2026-10-11", date_to: "2026-11-20", page: 1, page_size: 20 }, ok: true },
        ])
        expect(treeOf(harness.exportRoot)).toEqual(baseTree)

        const noteDest = join(harness.exportRoot, "all-tools", "w-1.md")
        const expectedNote = noteText("w-1", "Weekly sync", "2026-11-02", 63_000, "- Fixture note work w-1.")
        mark = harness.attempts.length
        let askMark = harness.asks.length
        const notePlan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination: noteDest })
        expect(attemptsSince(harness, mark)).toEqual([{ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true }])
        expect(harness.asks).toHaveLength(askMark)
        mark = harness.attempts.length
        askMark = harness.asks.length
        const noteExport = await harness.rpc("export", { planId: notePlan.planId }, session)
        expect(noteExport.ok, noteExport.ok ? "" : noteExport.message).toBe(true)
        expectAsk(harness, mark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" })
        expect(attemptsSince(harness, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1" }, ok: true },
          { server: "plaud-work", account: "work", tool: "get_note", arguments: { file_id: "w-1" }, ok: true },
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
        ])
        if (noteExport.ok) {
          expect(noteExport.answer).toEqual({ output: { path: noteDest, bytes: Buffer.byteLength(expectedNote), sha256: hash(expectedNote) }, trust: "untrusted" })
        }
        const noteTree = expectedTree([dirEntry("."), linkEntry("sentinel", "sentinel-target"), dirEntry("all-tools"), fileEntry("all-tools/w-1.md", expectedNote)])
        expect(treeOf(harness.exportRoot)).toEqual(noteTree)
        expect(readFileSync(noteDest, "utf8")).toBe(expectedNote)
        expect(statSync(noteDest).mode & 0o777).toBe(0o600)

        const transcriptDest = join(harness.exportRoot, "all-tools", "w-1.transaction.md")
        mark = harness.attempts.length
        askMark = harness.asks.length
        const transcriptPlan = await successfulPlan(harness, session, {
          account: "work",
          recordingId: "w-1",
          kind: "transcript",
          block: "transaction",
          destination: transcriptDest,
        })
        const { planId: transcriptPlanId, ...transcriptPlanShown } = transcriptPlan.answer
        expect(typeof transcriptPlanId).toBe("string")
        expect(transcriptPlanShown).toEqual({
          method: "export",
          output: { account: "work", recordingId: "w-1", kind: "transcript", block: "transaction", path: transcriptDest, overwrite: false },
          changes: [`Write ${transcriptDest} for Plaud account work.`],
          trust: "untrusted",
        })
        expect(attemptsSince(harness, mark)).toEqual([{ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true }])
        expect(harness.asks).toHaveLength(askMark)
        mark = harness.attempts.length
        askMark = harness.asks.length
        const transcriptExport = await harness.rpc("export", { planId: transcriptPlanId }, session)
        expect(transcriptExport.ok, transcriptExport.ok ? "" : transcriptExport.message).toBe(true)
        expectAsk(harness, mark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" })
        expect(attemptsSince(harness, mark)).toEqual([
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "get_file", arguments: { file_id: "w-1" }, ok: true },
          { server: "plaud-work", account: "work", tool: "get_transcript", arguments: { file_id: "w-1", block: "transaction", limit: 500 }, ok: true },
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
          { server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true },
        ])
        const expectedTranscript = transcriptText("w-1", "Weekly sync", "2026-11-02", 63_000, "transaction", [
          "- [00:00:00] Alice: Work hello.",
          "- [00:00:05] Bob: Work details.",
          "- [00:00:10] Alice: Work closing.",
        ])
        if (transcriptExport.ok) {
          expect(transcriptExport.answer).toEqual({
            output: { path: transcriptDest, bytes: Buffer.byteLength(expectedTranscript), sha256: hash(expectedTranscript) },
            trust: "untrusted",
          })
        }
        const finalTree = expectedTree([
          dirEntry("."),
          linkEntry("sentinel", "sentinel-target"),
          dirEntry("all-tools"),
          fileEntry("all-tools/w-1.md", expectedNote),
          fileEntry("all-tools/w-1.transaction.md", expectedTranscript),
        ])
        expect(treeOf(harness.exportRoot)).toEqual(finalTree)
        expect(readFileSync(noteDest, "utf8")).toBe(expectedNote)
        expect(statSync(noteDest).mode & 0o777).toBe(0o600)
        expect(statSync(noteDest).size).toBe(Buffer.byteLength(expectedNote))
        expect(readFileSync(noteDest).equals(Buffer.from(expectedNote, "utf8"))).toBe(true)
        expect(readFileSync(transcriptDest, "utf8")).toBe(expectedTranscript)
        expect(statSync(transcriptDest).mode & 0o777).toBe(0o600)
        expect([...new Set(harness.attempts.map((call) => call.tool))].sort()).toEqual(["get_current_user", "get_file", "get_note", "get_transcript", "list_files"])
        expect(harness.effects).toEqual([])
      } finally {
        await harness.close()
      }
    })
  })

  it("persists host-local account add and removal across reopen with complete alias lists, siblings and refusal checks", async () => {
    const root = freshRoot()
    let decision: "approve" | "deny" = "deny"
    const listAccounts = async (harness: RegistrationHarness, session: string): Promise<readonly Record<string, unknown>[]> => {
      const listed = await harness.rpc("accounts_list", {}, session)
      expect(listed.ok, listed.ok ? "" : listed.message).toBe(true)
      return listed.ok ? (listed.answer["accounts"] as readonly Record<string, unknown>[]) : []
    }
    let initialEntries: readonly Record<string, unknown>[] = []
    let afterAddEntries: readonly Record<string, unknown>[] = []
    let initialServers: readonly string[] = []
    await withClock(async () => {
      const first = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: fixtureState(), ask: () => decision })
      try {
        const session = first.session()
        initialEntries = structuredClone(await listAccounts(first, session))
        expect(initialEntries).toEqual([
          { account: "work", server: "plaud-work", integrationID: "plaud-work", credentialID: "fixture-credential-plaud-work", label: "Fixture plaud-work", active: true },
          { account: "personal", server: "plaud-personal", integrationID: "plaud-personal", credentialID: "fixture-credential-plaud-personal", label: "Fixture plaud-personal", active: true },
        ])
        initialServers = first.mcpServers()
        expect(initialServers).toEqual(["plaud-personal", "plaud-work"])
        const effectMark = first.effects.length

        let attemptMark = first.attempts.length
        let askMark = first.asks.length
        const declinedAdd = await first.rpc("accounts_add", { alias: "fixturetemp", label: "Fixture temporary" }, session)
        expect(declinedAdd).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expectAsk(first, attemptMark, askMark, { action: "plaud.accounts_add", resources: ["default:*"], decision: "deny" })
        expect(attemptsSince(first, attemptMark)).toEqual([])
        expect(await listAccounts(first, session)).toEqual(initialEntries)
        expect(first.mcpServers()).toEqual(initialServers)

        decision = "approve"
        attemptMark = first.attempts.length
        askMark = first.asks.length
        const added = await first.rpc("accounts_add", { alias: "fixturetemp", label: "Fixture temporary" }, session)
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
        expectAsk(first, attemptMark, askMark, { action: "plaud.accounts_add", resources: ["default:*"], decision: "approve" })
        expect(attemptsSince(first, attemptMark)).toEqual([])
        afterAddEntries = structuredClone(await listAccounts(first, session))
        expect(afterAddEntries).toEqual([
          ...initialEntries,
          {
            account: "fixturetemp",
            server: "plaud-fixturetemp",
            integrationID: "plaud-fixturetemp",
            credentialID: "fixture-credential-plaud-fixturetemp",
            label: "Fixture plaud-fixturetemp",
            active: true,
          },
        ])
        for (const sibling of afterAddEntries.filter((entry) => entry["account"] !== "fixturetemp")) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }
        expect(first.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])
        expect(first.effects.length).toBe(effectMark)
        expect(readdirSync(root)).toContain("host-storage.json")
      } finally {
        await first.close()
      }

      const reopened = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: fixtureState(), ask: () => decision })
      try {
        const session = reopened.session()
        expect(await listAccounts(reopened, session)).toEqual(afterAddEntries)
        expect(reopened.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])
        for (const sibling of (await listAccounts(reopened, session)).filter((entry) => entry["account"] !== "fixturetemp")) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }

        decision = "deny"
        let attemptMark = reopened.attempts.length
        let askMark = reopened.asks.length
        const declinedOtherAdd = await reopened.rpc("accounts_add", { alias: "anothertemp", label: "Other temporary" }, session)
        expect(declinedOtherAdd).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expectAsk(reopened, attemptMark, askMark, { action: "plaud.accounts_add", resources: ["default:*"], decision: "deny" })
        expect(attemptsSince(reopened, attemptMark)).toEqual([])
        expect(await listAccounts(reopened, session)).toEqual(afterAddEntries)
        expect(reopened.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])

        attemptMark = reopened.attempts.length
        askMark = reopened.asks.length
        const declinedRemove = await reopened.rpc("accounts_remove", { alias: "fixturetemp" }, session)
        expect(declinedRemove).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expectAsk(reopened, attemptMark, askMark, { action: "plaud.accounts_remove", resources: ["default:*"], decision: "deny" })
        expect(attemptsSince(reopened, attemptMark)).toEqual([])
        expect(await listAccounts(reopened, session)).toEqual(afterAddEntries)
        expect(reopened.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])
        expect(reopened.effects).toEqual([])
      } finally {
        await reopened.close()
      }

      const afterDeclinedRemoval = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: fixtureState(), ask: () => decision })
      try {
        const session = afterDeclinedRemoval.session()
        expect(await listAccounts(afterDeclinedRemoval, session)).toEqual(afterAddEntries)
        expect(afterDeclinedRemoval.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])
        for (const sibling of (await listAccounts(afterDeclinedRemoval, session)).filter((entry) => entry["account"] !== "fixturetemp")) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }

        decision = "approve"
        let attemptMark = afterDeclinedRemoval.attempts.length
        let askMark = afterDeclinedRemoval.asks.length
        const staticRemove = await afterDeclinedRemoval.rpc("accounts_remove", { alias: "work" }, session)
        expect(staticRemove).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expectAsk(afterDeclinedRemoval, attemptMark, askMark, { action: "plaud.accounts_remove", resources: ["default:*"], decision: "approve" })
        expect(attemptsSince(afterDeclinedRemoval, attemptMark)).toEqual([])
        expect(await listAccounts(afterDeclinedRemoval, session)).toEqual(afterAddEntries)
        expect(afterDeclinedRemoval.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])

        attemptMark = afterDeclinedRemoval.attempts.length
        askMark = afterDeclinedRemoval.asks.length
        const unknownRemove = await afterDeclinedRemoval.rpc("accounts_remove", { alias: "missingalias" }, session)
        expect(unknownRemove).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
        expectAsk(afterDeclinedRemoval, attemptMark, askMark, { action: "plaud.accounts_remove", resources: ["default:*"], decision: "approve" })
        expect(attemptsSince(afterDeclinedRemoval, attemptMark)).toEqual([])
        expect(await listAccounts(afterDeclinedRemoval, session)).toEqual(afterAddEntries)
        expect(afterDeclinedRemoval.mcpServers()).toEqual(["plaud-fixturetemp", "plaud-personal", "plaud-work"])

        attemptMark = afterDeclinedRemoval.attempts.length
        askMark = afterDeclinedRemoval.asks.length
        const removed = await afterDeclinedRemoval.rpc("accounts_remove", { alias: "fixturetemp" }, session)
        expect(removed).toMatchObject({
          ok: true,
          answer: { alias: "fixturetemp", name: "plaud-fixturetemp", removed: true, problems: [] },
        })
        expectAsk(afterDeclinedRemoval, attemptMark, askMark, { action: "plaud.accounts_remove", resources: ["default:*"], decision: "approve" })
        expect(attemptsSince(afterDeclinedRemoval, attemptMark)).toEqual([])
        const afterRemove = await listAccounts(afterDeclinedRemoval, session)
        expect(afterRemove).toEqual(initialEntries)
        for (const sibling of afterRemove) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }
        expect(afterDeclinedRemoval.mcpServers()).toEqual(initialServers)
        expect(afterDeclinedRemoval.effects).toEqual([])
      } finally {
        await afterDeclinedRemoval.close()
      }

      const final = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state: fixtureState(), ask: () => decision })
      try {
        const session = final.session()
        expect(await listAccounts(final, session)).toEqual(initialEntries)
        expect(final.mcpServers()).toEqual(initialServers)
        for (const sibling of await listAccounts(final, session)) {
          expect(sibling).toEqual(initialEntries.find((entry) => entry["account"] === sibling["account"]))
        }
        const goneMark = final.attempts.length
        const gone = await final.rpc("events_list", { source: "recordings", account: "fixturetemp", since: "2026-11-01T00:00:00.000Z" }, session)
        expect(gone).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
        expect(attemptsSince(final, goneMark)).toEqual([])
        const probeMark = final.attempts.length
        const probe = await final.rpc("probe", { source: "recordings", account: "work" }, session)
        expect(probe).toMatchObject({ ok: true, answer: { account: "work", owner: { id: "plaud:user-work", label: "Ana" } } })
        expect(attemptsSince(final, probeMark)).toEqual([{ server: "plaud-work", account: "work", tool: "get_current_user", arguments: {}, ok: true }])
        expect(final.effects).toEqual([])
      } finally {
        await final.close()
      }
    })
  })
})

describe("the Plaud synthetic fixture negative controls", () => {
  it("fails on wrong results, accounts, permissions, cursors, state, rejections and attempt counts through the actual boundaries", async () => {
    const root = freshRoot()
    const state = fixtureState()
    const initial = fixtureState()
    await withClock(async () => {
      const harness = await startRegistrationHarness({ entryUrl: packed.entryUrl, root, fixtureSpec: FIXTURE_SPEC, state, ask: () => "approve" })
      try {
        const session = harness.session()
        const rawMark = harness.attempts.length
        const nullInput = await harness.tool("plaud-work_get_current_user", null, session)
        expect(nullInput).toMatchObject({ ok: false, message: expect.stringContaining("INPUT_INVALID") })
        const validOne = await harness.tool("plaud-work_get_current_user", {}, session)
        expect(validOne).toEqual({ ok: true, output: { data: { id: "user-work", nickname: "Ana" } } })
        const extraInput = await harness.tool("plaud-work_get_current_user", { extra: true }, session)
        expect(extraInput).toMatchObject({ ok: false, message: expect.stringContaining("INPUT_INVALID") })
        const validTwo = await harness.tool("plaud-work_get_file", { file_id: "w-1" }, session)
        expect(validTwo).toEqual({
          ok: true,
          output: {
            id: "w-1",
            name: "Weekly sync",
            created_at: "2026-11-02T09:00:00",
            start_at: "2026-11-02T09:00:00",
            duration: 63_000,
            presigned_url: "https://files.plaud.test/audio/work/w-1.mp3",
          },
        })
        const nullBlock = await harness.tool("plaud-work_get_transcript", { file_id: "w-1", block: null }, session)
        expect(nullBlock).toMatchObject({ ok: false, message: expect.stringContaining("INPUT_INVALID") })
        expect(harness.attempts.slice(rawMark).map((attempt) => ({
          server: attempt.server,
          account: attempt.account,
          tool: attempt.tool,
          arguments: attempt.arguments,
          ok: attempt.ok,
          ...(attempt.error === undefined ? {} : { error: attempt.error }),
          ...(attempt.output === undefined ? {} : { output: attempt.output }),
        }))).toEqual([
          {
            server: "plaud-work",
            account: "work",
            tool: "get_current_user",
            arguments: null,
            ok: false,
            error: "INPUT_INVALID: get_current_user arguments must be an object. Next step: pass valid synthetic Plaud fixture arguments.",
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
            account: "work",
            tool: "get_current_user",
            arguments: { extra: true },
            ok: false,
            error: "INPUT_INVALID: get_current_user does not accept argument extra. Next step: pass valid synthetic Plaud fixture arguments.",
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
          {
            server: "plaud-work",
            account: "work",
            tool: "get_transcript",
            arguments: { file_id: "w-1", block: null },
            ok: false,
            error: "INPUT_INVALID: block must be one of transaction, transaction_polish, outline, mark_memo. Next step: pass valid synthetic Plaud fixture arguments.",
          },
        ])
        expect(state).toEqual(initial)
        expect(harness.effects).toEqual([])

        const noteDest = join(harness.exportRoot, "negative", "note.md")
        const plan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination: noteDest })
        const treeBefore = treeOf(harness.exportRoot)
        const wrongAccountMark = harness.attempts.length
        const wrongAccountAskMark = harness.asks.length
        const wrong = await harness.rpc("export", { planId: plan.planId, account: "personal" }, session)
        expect(wrong).toMatchObject({ ok: false, code: "PLAN_INVALID" })
        expect(attemptsSince(harness, wrongAccountMark)).toEqual([])
        expect(harness.asks).toHaveLength(wrongAccountAskMark)
        expect(treeOf(harness.exportRoot)).toEqual(treeBefore)

        const deniedSession = harness.session([{ action: "plaud.probe", resource: "*", effect: "deny" }])
        const deniedMark = harness.attempts.length
        const denied = await harness.rpc("probe", { source: "recordings", account: "work" }, deniedSession)
        expect(denied).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
        expect(attemptsSince(harness, deniedMark)).toEqual([])

        const wrongCursorMark = harness.attempts.length
        const wrongRejection: RpcResult = await harness.rpc("events_list", { source: "recordings", account: "personal", cursor: "broken" }, session)
        expect(wrongRejection).toMatchObject({ ok: false, code: "CURSOR_INVALID" })
        expect(wrongRejection).not.toMatchObject({ ok: false, code: "INPUT_INVALID" })
        expect(attemptsSince(harness, wrongCursorMark)).toEqual([{ server: "plaud-personal", account: "personal", tool: "get_current_user", arguments: {}, ok: true }])

        const missingMark = harness.attempts.length
        const missing = await harness.rpc("events_list", { source: "recordings", account: "missingalias", since: "2026-11-01T00:00:00.000Z" }, session)
        expect(missing).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
        expect(attemptsSince(harness, missingMark)).toEqual([])
        expect(state).toEqual(initial)
        expect(treeOf(harness.exportRoot)).toEqual(treeBefore)
      } finally {
        await harness.close()
      }
    })
  })

  it("counts only completed ask decisions and dispatches, changes state or writes storage only after resolution", async () => {
    const root = freshRoot()
    const state = fixtureState()
    let markAsked: (() => void) | undefined
    let resolveAsk: ((decision: "approve" | "deny") => void) | undefined
    const asked = new Promise<void>((resolve) => {
      markAsked = resolve
    })
    const answer = new Promise<"approve" | "deny">((resolve) => {
      resolveAsk = resolve
    })
    await withClock(async () => {
      const harness = await startRegistrationHarness({
        entryUrl: packed.entryUrl,
        root,
        fixtureSpec: FIXTURE_SPEC,
        state,
        ask: () => {
          markAsked?.()
          return answer
        },
      })
      try {
        const session = harness.session()
        const destination = join(harness.exportRoot, "pending", "note.md")
        const plan = await successfulPlan(harness, session, { account: "work", recordingId: "w-1", kind: "note", destination })
        const stateBefore = cloneJson(state)
        const treeBefore = treeOf(harness.exportRoot)
        const storagePath = join(root, "host-storage.json")
        const storageBefore = existsSync(storagePath) ? readFileSync(storagePath) : null
        const attemptMark = harness.attempts.length
        const effectMark = harness.effects.length
        const askMark = harness.asks.length
        let settled = false
        const pending = harness.rpc("export", { planId: plan.planId }, session).then((result) => {
          settled = true
          return result
        })
        await asked
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(settled).toBe(false)
        expect(harness.asks).toHaveLength(askMark)
        expect(harness.attempts).toHaveLength(attemptMark)
        expect(harness.effects).toHaveLength(effectMark)
        expect(state).toEqual(stateBefore)
        expect(treeOf(harness.exportRoot)).toEqual(treeBefore)
        expect(existsSync(storagePath) ? readFileSync(storagePath) : null).toEqual(storageBefore)
        resolveAsk?.("approve")
        const result = await pending
        expect(result.ok, result.ok ? "" : result.message).toBe(true)
        expect(harness.asks).toHaveLength(askMark + 1)
        expectAsk(harness, attemptMark, askMark, { action: "plaud.export", resources: EXPORT_RESOURCES("work"), decision: "approve" })
        expect(harness.attempts.length).toBeGreaterThan(attemptMark)
        expect(treeOf(harness.exportRoot)).not.toEqual(treeBefore)
        expect(state).toEqual(stateBefore)
      } finally {
        resolveAsk?.("deny")
        await harness.close()
      }
    })
  })
})
