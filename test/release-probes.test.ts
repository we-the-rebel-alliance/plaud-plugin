/**
 * The release probes on the synthetic two-account provider: an export preview names the exact account, recording and
 * destination without writing or reading a recording; a recordings cursor survives a restart and overlapping pages
 * without skipping or moving a recording to another account.
 */
import { existsSync, rmSync } from "node:fs"
import { join } from "node:path"
import type { EventsListResult } from "@we-the-rebel-alliance/plugin-contract/events"
import { afterEach, describe, expect, it } from "vitest"
import type { Provider, ToolName } from "../src/provider/client.js"
import { createFakeProvider } from "./fixtures/plaud-provider.js"
import { refusal, run, runtimeFor } from "./support/handlers.js"
import { tempDir } from "./temp-dirs.js"

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

interface Preview {
  method: string
  output: { account: string; recordingId: string; kind: string; path: string; overwrite: boolean }
  changes: string[]
  trust: string
}

function twoAliasesWithOneTitle() {
  const base = createFakeProvider()
  const provider: Provider = {
    async read(account: string, tool: ToolName, args: Readonly<Record<string, unknown>>, call) {
      const result = await base.read(account, tool, args, call)
      if (account === "personal" && tool === "list_files") {
        return {
          type: "files",
          data: [{ id: "p-2", name: "Weekly sync", start_at: "2026-11-06T10:00:00", created_at: "2026-11-06T10:00:00", duration: 90_000 }],
          page: 1,
          page_size: 20,
        }
      }
      return result
    },
  }
  return { provider, calls: base.calls }
}

describe("export preview on the synthetic provider", () => {
  it("names the recording id, account and exact destination for two aliases with similarly titled recordings", async () => {
    const root = tempDir("plaud-probe-preview-")
    roots.push(root)
    const { provider, calls } = twoAliasesWithOneTitle()
    const runtime = runtimeFor({ exportRoots: [root], provider: provider as never })

    const workRecent = (await run(runtime, "recent", { limit: 5 }, "work")) as { data: { items: { id: string; text: string }[] } }
    const personalRecent = (await run(runtime, "recent", { limit: 5 }, "personal")) as { data: { items: { id: string; text: string }[] } }
    expect(workRecent.data.items.find((item) => item.id === "w-1")?.text).toContain("Weekly sync")
    expect(personalRecent.data.items.find((item) => item.id === "p-2")?.text).toContain("Weekly sync")

    const before = calls.length
    const workDestination = join(root, "work", "sync.md")
    const personalDestination = join(root, "personal", "sync.md")
    const work = (await run(runtime, "plan_export", { recordingId: "w-1", kind: "note", destination: workDestination }, "work")) as Preview
    const personal = (await run(runtime, "plan_export", { recordingId: "p-2", kind: "note", destination: personalDestination }, "personal")) as Preview

    expect(work.output).toEqual({ account: "work", recordingId: "w-1", kind: "note", path: workDestination, overwrite: false })
    expect(personal.output).toEqual({ account: "personal", recordingId: "p-2", kind: "note", path: personalDestination, overwrite: false })
    expect(work.changes).toEqual([`Write ${workDestination} for Plaud account work.`])
    expect(personal.changes).toEqual([`Write ${personalDestination} for Plaud account personal.`])
    expect(existsSync(workDestination)).toBe(false)
    expect(existsSync(personalDestination)).toBe(false)
    expect(calls.slice(before).map((call) => [call.account, call.tool])).toEqual([
      ["work", "get_current_user"],
      ["personal", "get_current_user"],
    ])
  })
})

interface Held {
  readonly id: string
  readonly name: string
  readonly start: string
  readonly upload: string
}

/** Plaud-shaped list_files for two accounts, filtered by whole UTC day and ordered oldest first. */
function twoAccountProvider(work: Held[], personal: Held[]): Provider {
  const byAccount: Record<string, readonly Held[]> = { work, personal }
  return {
    async read(account: string, tool: ToolName, args: Readonly<Record<string, unknown>>) {
      if (tool === "get_current_user") {
        const label = account === "work" ? "Ana" : "Sam"
        return { data: { id: `user-${account}`, nickname: label } }
      }
      if (tool !== "list_files") throw new Error(`the probe provider has no ${tool}`)
      const from = String(args["date_from"])
      const to = String(args["date_to"])
      const page = Number(args["page"] ?? 1)
      const size = Number(args["page_size"] ?? 20)
      const data = (byAccount[account] ?? [])
        .filter((item) => item.start.slice(0, 10) >= from && item.start.slice(0, 10) <= to)
        .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
        .map((item) => ({ id: item.id, name: item.name, start_at: item.start, created_at: item.upload, duration: 60_000 }))
      return { type: "files", data: data.slice((page - 1) * size, page * size), page, page_size: size }
    },
  }
}

describe("recordings cursor across a restart and overlapping pages", () => {
  it("resumes after a restart, lists a late arrival once and keeps every id on its own account", async () => {
    const work: Held[] = [
      { id: "w-a", name: "Weekly sync", start: "2026-11-10T09:00:00", upload: "2026-11-10T09:00:00" },
      { id: "w-c", name: "Weekly sync", start: "2026-11-10T10:00:00", upload: "2026-11-10T10:00:00" },
    ]
    const personal: Held[] = [
      { id: "p-a", name: "Weekly sync", start: "2026-11-10T09:00:00", upload: "2026-11-10T09:00:00" },
      { id: "p-b", name: "Weekly sync", start: "2026-11-10T09:00:00", upload: "2026-11-10T09:00:00" },
    ]
    const provider = twoAccountProvider(work, personal)
    const now = Date.parse("2026-11-20T00:00:00.000Z")
    const first = runtimeFor({ provider: provider as never, now })
    const page1 = (await run(first, "events_list", { source: "recordings", since: "2026-11-10T00:00:00Z", limit: 1 }, "work")) as EventsListResult
    expect(page1.events.map((event) => [event.external_id, event.account])).toEqual([["w-a", "work"]])
    expect(page1.more).toBe(true)

    // A recording that started at the first page's timestamp reaches Plaud after that page was read, before the restart.
    work.push({ id: "w-0", name: "Weekly sync", start: "2026-11-10T09:00:00", upload: "2026-11-12T09:00:00" })

    const restarted = runtimeFor({ provider: provider as never, now })
    expect(restarted.owners.get("work")).toBeUndefined()
    const resumed: string[] = []
    let page = (await run(restarted, "events_list", { source: "recordings", cursor: page1.cursor, limit: 1 }, "work")) as EventsListResult
    for (;;) {
      expect(page.account).toBe("work")
      expect(page.owner).toEqual({ id: "plaud:user-work", label: "Ana" })
      for (const event of page.events) {
        expect(event.account).toBe("work")
        resumed.push(event.external_id)
      }
      if (!page.more) break
      page = (await run(restarted, "events_list", { source: "recordings", cursor: page.cursor, limit: 1 }, "work")) as EventsListResult
    }
    expect(resumed).toEqual(["w-0", "w-c"])
    const listed = [...page1.events.map((event) => event.external_id), ...resumed]
    expect(new Set(listed).size).toBe(listed.length)
    expect(listed).not.toContain("p-a")
    expect(listed).not.toContain("p-b")

    const own = (await run(restarted, "events_list", { source: "recordings", since: "2026-11-10T00:00:00Z", limit: 2 }, "personal")) as EventsListResult
    expect(own.events.map((event) => [event.external_id, event.account])).toEqual([
      ["p-a", "personal"],
      ["p-b", "personal"],
    ])
    expect(own.owner).toEqual({ id: "plaud:user-personal", label: "Sam" })
    expect(await refusal(run(restarted, "events_list", { source: "recordings", cursor: page1.cursor }, "personal"))).toMatch(/^CURSOR_INVALID: /)
  })
})
