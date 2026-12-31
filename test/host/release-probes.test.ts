/**
 * The four release probes through the built plugin in the real embedded OpenCode 2.6.7 host on the synthetic
 * two-account loopback fake:
 * - two aliases with similarly titled recordings show the exact account, recording id and destination, and a declined
 *   export writes nothing and downloads nothing;
 * - the actual RPC door refuses an asked export and accounts_remove and an explicit deny with PERMISSION_DENIED and no
 *   provider calls, file effects or alias changes;
 * - an approved export replayed across a restart keeps one intact output with the same receipt;
 * - accounts_remove asks, a cancelled removal keeps the alias, and a removed alias is refused and never falls through;
 * - a recordings cursor resumes across a restart and overlapping same-start pages without skipped or moved ids.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Rpc } from "@opencode/plugin/rpc"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { startHost, type Harness } from "./harness.js"

const EXPORT = { action: "plaud.export", resources: ["work:get_current_user", "work:get_file", "work:get_note", "work:get_transcript"] }
const FILES = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort() : []
const SHA = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")
const MODE = (path: string) => statSync(path).mode & 0o777

type RpcCall = (input: { readonly sessionID: string; readonly input: unknown }, options: { readonly location: unknown }) => Promise<unknown>
type RpcOutcome = { readonly ok: true; readonly answer: Record<string, unknown> } | { readonly ok: false; readonly code: string; readonly message: string }
const RpcClient = Rpc.define({
  id: "plaud",
  methods: {
    plan_export: { input: { type: "object" }, output: { type: "object" } },
    export: { input: { type: "object" }, output: { type: "object" } },
    accounts_remove: { input: { type: "object" }, output: { type: "object" } },
  },
  events: {},
})
const rpcClient = (host: Harness) => (host.opencode as unknown as { rpc: (definition: unknown) => Record<string, RpcCall> }).rpc(RpcClient)

async function rpcCall(host: Harness, method: string, input: unknown, sessionID: string): Promise<RpcOutcome> {
  const fn = rpcClient(host)[method]
  if (fn === undefined) throw new Error(`the host has no RPC method ${method}`)
  try {
    return { ok: true, answer: ((await fn({ sessionID, input }, { location: host.location })) ?? {}) as Record<string, unknown> }
  } catch (error) {
    const held = error as { readonly message?: unknown; readonly data?: unknown; readonly code?: unknown }
    const data = typeof held?.data === "object" && held.data !== null ? (held.data as Record<string, unknown>) : {}
    const parts = [held?.message, data["message"], data["next"], String(error)].filter((part): part is string => typeof part === "string")
    const message = parts.join(" ")
    const code = typeof data["code"] === "string" ? data["code"] : typeof held?.code === "string" ? held.code : (/(?:^|\s)([A-Z][A-Z0-9_]+):/.exec(message)?.[1] ?? "UNAVAILABLE")
    return { ok: false, code, message }
  }
}

async function accountAliases(host: Harness, sessionID: string): Promise<string[]> {
  const listed = (await host.call(sessionID, "plaud_accounts_list", {}, "build")) as { ok: true; result: { output: { accounts: { account: string }[] } } }
  expect(listed).toMatchObject({ ok: true })
  return listed.result.output.accounts.map((entry) => entry.account).sort()
}

/** Two similarly titled synthetic recordings, old enough for the recordings source's settle window. */
const RECORDINGS = [
  { id: "rec-2", name: "Weekly sync", start: "2026-11-02T09:00:00", createdAt: "2026-11-02T09:00:00", duration: 63_500 },
  { id: "rec-3", name: "Weekly sync", start: "2026-11-02T09:00:00", createdAt: "2026-11-02T09:00:00", duration: 63_500 },
]

const OPTIONS = { accounts: { work: {}, personal: {} }, access: "ask-changes" }
const CONFIG = { permissions: [{ action: "external_directory", resource: "*", effect: "allow" }] }

async function ready(host: Harness, aliases: readonly string[]): Promise<void> {
  await host.until("the Plaud servers to connect", async () => {
    const { data } = await host.opencode.mcp.list({ location: host.location })
    return aliases.every((alias) => data.find((server) => server.name === `plaud-${alias}`)?.status.status === "connected") ? true : undefined
  })
  await host.until("the Plaud tools", async () => {
    const ids = (await host.tools()).map((tool) => tool.id)
    return aliases.every((alias) => ids.includes(`plaud-${alias}_list_files`)) ? true : undefined
  })
}

describe("release probes on the built plugin", () => {
  let host: Harness

  beforeAll(async () => {
    host = await startHost({ options: OPTIONS, config: CONFIG, fake: { recordings: RECORDINGS } })
    await ready(host, ["work", "personal"])
  })

  afterAll(async () => {
    await host?.close()
  })

  it("previews the exact account, recording id and destination for two aliases with similarly titled recordings, and a declined export writes and downloads nothing", async () => {
    const sessionID = await host.session()
    const workDestination = join(host.exportRoot, "declined", "rec-2.mp3")
    const personalDestination = join(host.exportRoot, "declined", "rec-3.md")
    const filesBefore = FILES(host.exportRoot)
    const downloadsBefore = host.fake.downloads.length
    const callsBefore = host.fake.calls.length

    const work = (await host.call(sessionID, "plaud_plan_export", { account: "work", recordingId: "rec-2", kind: "audio", destination: workDestination }, "build")) as {
      result: { output: { planId: string; output: { account: string; recordingId: string; kind: string; path: string; overwrite: boolean }; changes: string[] } }
    }
    const personal = (await host.call(sessionID, "plaud_plan_export", { account: "personal", recordingId: "rec-3", kind: "note", destination: personalDestination }, "build")) as {
      result: { output: { planId: string; output: { account: string; recordingId: string; kind: string; path: string; overwrite: boolean }; changes: string[] } }
    }
    expect(work.result.output.output).toEqual({ account: "work", recordingId: "rec-2", kind: "audio", path: workDestination, overwrite: false })
    expect(work.result.output.changes).toEqual([`Write ${workDestination} for Plaud account work.`])
    expect(personal.result.output.output).toEqual({ account: "personal", recordingId: "rec-3", kind: "note", path: personalDestination, overwrite: false })
    expect(personal.result.output.changes).toEqual([`Write ${personalDestination} for Plaud account personal.`])
    expect(FILES(host.exportRoot)).toEqual(filesBefore)
    expect(host.fake.downloads.length).toBe(downloadsBefore)
    expect(host.fake.calls.slice(callsBefore).map((call) => [call.tool, call.arguments])).toEqual([
      ["get_current_user", {}],
      ["get_current_user", {}],
    ])

    const callsAfterPlan = host.fake.calls.length
    const running = host.call(sessionID, "plaud_export", { planId: work.result.output.planId }, "build")
    const ask = await host.asked(sessionID)
    expect(ask).toMatchObject(EXPORT)
    await host.opencode.permission.reply({ sessionID, requestID: ask.id, decision: "reject" })
    expect(await running).toMatchObject({ ok: false })
    expect(await host.pending(sessionID)).toBe(0)
    expect(FILES(host.exportRoot)).toEqual(filesBefore)
    expect(host.fake.downloads.length).toBe(downloadsBefore)
    expect(host.fake.calls.length).toBe(callsAfterPlan)
  })

  it("refuses export over the actual RPC door on a rejected ask and an explicit deny, with no provider call or file", async () => {
    const destination = join(host.exportRoot, "rpc-declined", "rec-2.md")
    const filesBefore = FILES(host.exportRoot)
    const planSession = await host.session()
    const planned = await rpcCall(host, "plan_export", { account: "work", recordingId: "rec-2", kind: "note", destination }, planSession)
    expect(planned.ok).toBe(true)
    if (!planned.ok) return
    expect(planned.answer["output"]).toEqual({ account: "work", recordingId: "rec-2", kind: "note", path: destination, overwrite: false })
    expect(planned.answer["changes"]).toEqual([`Write ${destination} for Plaud account work.`])
    const planId = planned.answer["planId"]
    expect(typeof planId).toBe("string")
    if (typeof planId !== "string") return

    const callsBefore = host.fake.calls.length
    const downloadsBefore = host.fake.downloads.length
    const rejectSession = await host.session()
    const asking = rpcCall(host, "export", { planId }, rejectSession)
    const ask = await host.asked(rejectSession)
    expect(ask).toMatchObject(EXPORT)
    await host.opencode.permission.reply({ sessionID: rejectSession, requestID: ask.id, decision: "reject" })
    expect(await asking).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
    expect(await host.pending(rejectSession)).toBe(0)
    expect(host.fake.calls.length).toBe(callsBefore)
    expect(host.fake.downloads.length).toBe(downloadsBefore)
    expect(FILES(host.exportRoot)).toEqual(filesBefore)

    const denySession = (await host.opencode.sessions.create({ agent: "build", location: host.location, permissions: [{ action: "plaud.export", resource: "*", effect: "deny" }] })).id
    expect(await rpcCall(host, "export", { planId }, denySession)).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
    expect(await host.pending(denySession)).toBe(0)
    expect(host.fake.calls.length).toBe(callsBefore)
    expect(host.fake.downloads.length).toBe(downloadsBefore)
    expect(FILES(host.exportRoot)).toEqual(filesBefore)
  })

  it("asks before accounts_remove, keeps the alias when cancelled, and revokes it without fallthrough to another account", async () => {
    const sessionID = await host.session()
    const adding = host.call(sessionID, "plaud_accounts_add", { label: "Temporary" }, "build")
    const addAsk = await host.asked(sessionID)
    expect(addAsk.action).toBe("plaud.accounts_add")
    await host.opencode.permission.reply({ sessionID, requestID: addAsk.id, decision: "once" })
    const added = (await adding) as { ok: true; result: { output: { alias: string; name: string; removed?: boolean } } }
    expect(added).toMatchObject({ ok: true })
    const alias = added.result.output.alias
    expect(alias).toMatch(/^a[0-9a-f]{12}$/)
    await ready(host, ["work", "personal", alias])

    const destination = join(host.exportRoot, "revoked", "rec-2.md")
    const planned = (await host.call(sessionID, "plaud_plan_export", { account: alias, recordingId: "rec-2", kind: "note", destination }, "build")) as {
      ok: true
      result: { output: { planId: string; output: { account: string; recordingId: string; path: string } } }
    }
    expect(planned.result.output.output).toEqual({ account: alias, recordingId: "rec-2", kind: "note", path: destination, overwrite: false })

    const filesBeforeRpc = FILES(host.exportRoot)
    const callsBeforeRpc = host.fake.calls.length
    const downloadsBeforeRpc = host.fake.downloads.length
    const aliasesBeforeRpc = await accountAliases(host, sessionID)
    expect(aliasesBeforeRpc).toContain(alias)
    const rejectRemoveSession = await host.session()
    const rejectingRemove = rpcCall(host, "accounts_remove", { alias }, rejectRemoveSession)
    const rejectRemoveAsk = await host.asked(rejectRemoveSession)
    expect(rejectRemoveAsk.action).toBe("plaud.accounts_remove")
    await host.opencode.permission.reply({ sessionID: rejectRemoveSession, requestID: rejectRemoveAsk.id, decision: "reject" })
    expect(await rejectingRemove).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
    expect(await host.pending(rejectRemoveSession)).toBe(0)
    expect(await accountAliases(host, sessionID)).toEqual(aliasesBeforeRpc)
    expect(host.fake.calls.length).toBe(callsBeforeRpc)
    expect(host.fake.downloads.length).toBe(downloadsBeforeRpc)
    expect(FILES(host.exportRoot)).toEqual(filesBeforeRpc)

    const denyRemoveSession = (await host.opencode.sessions.create({ agent: "build", location: host.location, permissions: [{ action: "plaud.accounts_remove", resource: "*", effect: "deny" }] })).id
    expect(await rpcCall(host, "accounts_remove", { alias }, denyRemoveSession)).toMatchObject({ ok: false, code: "PERMISSION_DENIED" })
    expect(await host.pending(denyRemoveSession)).toBe(0)
    expect(await accountAliases(host, sessionID)).toEqual(aliasesBeforeRpc)
    expect(host.fake.calls.length).toBe(callsBeforeRpc)
    expect(host.fake.downloads.length).toBe(downloadsBeforeRpc)
    expect(FILES(host.exportRoot)).toEqual(filesBeforeRpc)

    const filesBefore = FILES(host.exportRoot)
    const cancelling = host.call(sessionID, "plaud_accounts_remove", { alias }, "build")
    const cancelAsk = await host.asked(sessionID)
    expect(cancelAsk.action).toBe("plaud.accounts_remove")
    expect(await host.pending(sessionID)).toBe(1)
    await host.opencode.permission.reply({ sessionID, requestID: cancelAsk.id, decision: "reject" })
    expect(await cancelling).toMatchObject({ ok: false })
    expect(await host.pending(sessionID)).toBe(0)
    const stillListed = (await host.call(sessionID, "plaud_accounts_list", {}, "build")) as { ok: true; result: { output: { accounts: { account: string }[] } } }
    expect(stillListed.result.output.accounts.map((entry) => entry.account)).toContain(alias)
    expect(await host.call(sessionID, "plaud_events_list", { source: "recordings", account: alias, since: "2026-11-01T00:00:00Z" }, "build")).toMatchObject({
      ok: true,
      result: { output: { account: alias } },
    })

    const removing = host.call(sessionID, "plaud_accounts_remove", { alias }, "build")
    const removeAsk = await host.asked(sessionID)
    expect(removeAsk.action).toBe("plaud.accounts_remove")
    await host.opencode.permission.reply({ sessionID, requestID: removeAsk.id, decision: "once" })
    expect(await removing).toMatchObject({ ok: true, result: { output: { alias, removed: true } } })
    const afterRemoval = (await host.call(sessionID, "plaud_accounts_list", {}, "build")) as { ok: true; result: { output: { accounts: { account: string }[] } } }
    expect(afterRemoval.result.output.accounts.map((entry) => entry.account).sort()).toEqual(["personal", "work"])

    const fallthrough = await host.call(sessionID, "plaud_events_list", { source: "recordings", account: alias, since: "2026-11-01T00:00:00Z" }, "build")
    expect(fallthrough).toMatchObject({ ok: false, error: expect.stringContaining("ACCOUNT_UNKNOWN") })
    const revokedCommit = await host.call(sessionID, "plaud_export", { planId: planned.result.output.planId }, "build")
    expect(revokedCommit).toMatchObject({ ok: false, error: expect.stringContaining("ACCOUNT_UNKNOWN") })
    expect(await host.pending(sessionID)).toBe(0)
    expect(FILES(host.exportRoot)).toEqual(filesBefore)
    expect(existsSync(destination)).toBe(false)
    expect(await host.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", since: "2026-11-01T00:00:00Z", limit: 1 }, "build")).toMatchObject({
      ok: true,
      result: { output: { account: "work" } },
    })
  })

  it("resumes events_list across overlapping same-start pages within one alias and refuses another alias's cursor", async () => {
    const sessionID = await host.session()
    const first = (await host.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", since: "2026-11-01T00:00:00Z", limit: 1 }, "build")) as {
      ok: true
      result: { output: { events: { external_id: string; account: string }[]; cursor: string; more: boolean } }
    }
    expect(first.result.output.events.map((event) => [event.external_id, event.account])).toEqual([["rec-2", "work"]])
    expect(first.result.output.more).toBe(true)
    const second = (await host.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", cursor: first.result.output.cursor, limit: 1 }, "build")) as {
      ok: true
      result: { output: { events: { external_id: string; account: string }[]; cursor: string; more: boolean } }
    }
    expect(second.result.output.events.map((event) => [event.external_id, event.account])).toEqual([["rec-3", "work"]])
    expect(second.result.output.more).toBe(false)
    expect(await host.call(sessionID, "plaud_events_list", { source: "recordings", account: "personal", cursor: first.result.output.cursor }, "build")).toMatchObject({
      ok: false,
      error: expect.stringContaining("CURSOR_INVALID"),
    })
    const personal = (await host.call(sessionID, "plaud_events_list", { source: "recordings", account: "personal", since: "2026-11-01T00:00:00Z" }, "build")) as {
      ok: true
      result: { output: { events: { external_id: string; account: string }[] } }
    }
    expect(personal.result.output.events.map((event) => [event.external_id, event.account])).toEqual([
      ["rec-2", "personal"],
      ["rec-3", "personal"],
    ])
  })
})

describe("export replay and cursor persistence across a restart", () => {
  it("replays an approved export after the first response is lost and keeps one intact output across the restart", async () => {
    const root = mkdtempSync(join(tmpdir(), "plaud-release-replay-"))
    try {
      const destination = join(root, "exports", "replayed", "rec-2.md")
      const firstHost = await startHost({ root, options: OPTIONS, config: CONFIG, fake: { recordings: RECORDINGS } })
      let planId: string
      let expectedNote: string
      let expectedBytes: Buffer
      let expectedHash: string
      let filesBefore: string[]
      try {
        await ready(firstHost, ["work", "personal"])
        const sessionID = await firstHost.session()
        const planned = (await firstHost.call(sessionID, "plaud_plan_export", { account: "work", recordingId: "rec-2", kind: "note", destination }, "build")) as {
          ok: true
          result: { output: { planId: string; output: { account: string; recordingId: string; kind: string; path: string; overwrite: boolean }; changes: string[] } }
        }
        expect(planned.result.output.output).toEqual({
          account: "work",
          recordingId: "rec-2",
          kind: "note",
          path: destination,
          overwrite: false,
        })
        expect(planned.result.output.changes).toEqual([`Write ${destination} for Plaud account work.`])
        planId = planned.result.output.planId
        const started = Date.now()
        const running = firstHost.call(sessionID, "plaud_export", { planId }, "build")
        const ask = await firstHost.asked(sessionID)
        expect(ask).toMatchObject(EXPORT)
        await firstHost.opencode.permission.reply({ sessionID, requestID: ask.id, decision: "once" })
        // The first response is received here only to confirm completion, then dropped: the client keeps the planId
        // and the independently read file, as if the response was lost.
        expect(await running).toMatchObject({ ok: true })
        const finished = Date.now()
        expect(MODE(destination)).toBe(0o600)
        filesBefore = FILES(join(root, "exports"))
        expect(filesBefore).toEqual([destination])

        const textBefore = readFileSync(destination, "utf8")
        expect(textBefore.startsWith('---\nrecording_id: "rec-2"\nname: "Weekly sync"\ndate: 2026-11-02\nduration_ms: 63500\nkind: note\nexported_at: ')).toBe(true)
        const exportedAt = /^---\nrecording_id: "rec-2"\nname: "Weekly sync"\ndate: 2026-11-02\nduration_ms: 63500\nkind: note\nexported_at: ([^\n]+)\n---\n/.exec(textBefore)?.[1]
        expect(exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
        const exportedTime = Date.parse(exportedAt ?? "")
        expect(exportedTime).toBeGreaterThanOrEqual(started - 1_000)
        expect(exportedTime).toBeLessThanOrEqual(finished + 1_000)
        expectedNote = [
          "---",
          'recording_id: "rec-2"',
          'name: "Weekly sync"',
          "date: 2026-11-02",
          "duration_ms: 63500",
          "kind: note",
          `exported_at: ${exportedAt}`,
          "---",
          "",
          "# Note",
          "",
          "## Summary",
          "",
          "- Ship on Friday.",
        ].join("\n")
        expectedNote += "\n"
        expect(textBefore).toBe(expectedNote)
        expectedBytes = Buffer.from(expectedNote, "utf8")
        expectedHash = createHash("sha256").update(expectedBytes).digest("hex")
        expect(SHA(destination)).toBe(expectedHash)
        expect(statSync(destination).size).toBe(expectedBytes.length)
      } finally {
        await firstHost.close()
      }

      const restarted = await startHost({ root, options: OPTIONS, config: CONFIG, fake: { recordings: RECORDINGS } })
      try {
        await ready(restarted, ["work", "personal"])
        const sessionID = await restarted.session()
        const replaying = restarted.call(sessionID, "plaud_export", { planId }, "build")
        const ask = await restarted.asked(sessionID)
        expect(ask).toMatchObject(EXPORT)
        await restarted.opencode.permission.reply({ sessionID, requestID: ask.id, decision: "once" })
        const replayed = await replaying
        expect(replayed).toMatchObject({
          ok: true,
          result: { output: { output: { path: destination, bytes: expectedBytes.length, sha256: expectedHash } } },
        })
        expect(restarted.fake.calls).toEqual([])
        expect(restarted.fake.downloads).toEqual([])
        const filesAfter = FILES(join(root, "exports"))
        expect(filesAfter).toEqual(filesBefore)
        expect(filesAfter).toEqual([destination])
        expect(filesAfter).toHaveLength(1)
        const textAfter = readFileSync(destination, "utf8")
        expect(textAfter).toBe(expectedNote)
        expect(Buffer.from(textAfter, "utf8").equals(expectedBytes)).toBe(true)
        expect(SHA(destination)).toBe(expectedHash)
        expect(statSync(destination).size).toBe(expectedBytes.length)
        expect(MODE(destination)).toBe(0o600)

        const fresh = (await restarted.call(sessionID, "plaud_plan_export", { account: "work", recordingId: "rec-2", kind: "note", destination }, "build")) as {
          ok: true
          result: { output: { planId: string } }
        }
        const rerun = restarted.call(sessionID, "plaud_export", { planId: fresh.result.output.planId }, "build")
        const rerunAsk = await restarted.asked(sessionID)
        await restarted.opencode.permission.reply({ sessionID, requestID: rerunAsk.id, decision: "once" })
        expect(await rerun).toMatchObject({ ok: false, error: expect.stringContaining("INPUT_INVALID") })
        expect(FILES(join(root, "exports"))).toEqual([destination])
        expect(readFileSync(destination, "utf8")).toBe(expectedNote)
      } finally {
        await restarted.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("resumes a recordings cursor after a restart without skipping or reattributing its ids", async () => {
    const root = mkdtempSync(join(tmpdir(), "plaud-release-cursor-"))
    try {
      const firstHost = await startHost({ root, options: OPTIONS, config: CONFIG, fake: { recordings: RECORDINGS } })
      let cursor: string
      try {
        await ready(firstHost, ["work", "personal"])
        const sessionID = await firstHost.session()
        const page = (await firstHost.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", since: "2026-11-01T00:00:00Z", limit: 1 }, "build")) as {
          ok: true
          result: { output: { events: { external_id: string; account: string }[]; cursor: string; more: boolean } }
        }
        expect(page.result.output.events.map((event) => [event.external_id, event.account])).toEqual([["rec-2", "work"]])
        expect(page.result.output.more).toBe(true)
        cursor = page.result.output.cursor
      } finally {
        await firstHost.close()
      }

      const restarted = await startHost({ root, options: OPTIONS, config: CONFIG, fake: { recordings: RECORDINGS } })
      try {
        await ready(restarted, ["work", "personal"])
        const sessionID = await restarted.session()
        const resumed = (await restarted.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", cursor, limit: 5 }, "build")) as {
          ok: true
          result: { output: { events: { external_id: string; account: string; source: string }[]; cursor: string; more: boolean; owner: { id: string } } }
        }
        expect(resumed.result.output.events.map((event) => [event.external_id, event.account, event.source])).toEqual([["rec-3", "work", "recordings"]])
        expect(resumed.result.output.more).toBe(false)
        expect(resumed.result.output.owner.id).toBe("plaud:user-1")
        // A cursor past the last page lists nothing again, while the same cursor stays repeatable.
        const repeated = (await restarted.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", cursor, limit: 5 }, "build")) as {
          ok: true
          result: { output: { events: { external_id: string }[] } }
        }
        expect(repeated.result.output.events.map((event) => event.external_id)).toEqual(["rec-3"])
        const empty = (await restarted.call(sessionID, "plaud_events_list", { source: "recordings", account: "work", cursor: resumed.result.output.cursor }, "build")) as {
          ok: true
          result: { output: { events: unknown[]; more: boolean } }
        }
        expect(empty.result.output).toMatchObject({ events: [], more: false })
      } finally {
        await restarted.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
