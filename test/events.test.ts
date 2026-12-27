/** `events_list`: the recordings source, its cursor, its refusals and its account bound. */
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { EventsListResult } from "@we-the-rebel-alliance/plugin-contract/events"
import { describe, expect, it } from "vitest"
import { subjectDigest } from "../src/handlers/account-binding.js"
import { refusal, run, runtimeFor } from "./support/handlers.js"
import { manifest } from "../src/manifest.js"

const SINCE = "2026-11-01T00:00:00.000Z"
const source = findSource(manifest, "plaud.recordings")!

/** A runtime whose work account has probed, as a page names its owner. */
async function probed() {
  const runtime = runtimeFor()
  await run(runtime, "probe", { source: "recordings" }, "work")
  return runtime
}

const list = async (runtime: ReturnType<typeof runtimeFor>, input: Record<string, unknown>, account = "work") =>
  (await run(runtime, "events_list", input, account)) as EventsListResult

describe("events_list", () => {
  it("lists the work account's recordings oldest first, as meetings, and refuses the secret title", async () => {
    const runtime = await probed()
    const page = await list(runtime, { source: "recordings", since: SINCE })
    expect(page.events.map((event) => [event.external_id, event.title, event.occurred_at, event.kind])).toEqual([
      ["w-1", "Weekly sync", "2026-11-02T09:00:00.000Z", "meeting"],
      ["w-2", "Customer call", "2026-11-04T14:30:00.000Z", "meeting"],
      ["w-3", "Board meeting", "2026-11-09T08:15:00.000Z", "meeting"],
      ["w-4", "Voice memo", "2026-11-10T07:00:00.000Z", "meeting"],
    ])
    expect(page.events.map((event) => event.ids)).toEqual([{ recordingId: "w-1" }, { recordingId: "w-2" }, { recordingId: "w-3" }, { recordingId: "w-4" }])
    expect(page.refused).toEqual([{ external_id: "w-5", reason: "secret", detail: "holds a secret (api key)" }])
    expect(page.account).toBe("work")
    expect(page.owner).toEqual({ id: "plaud:user-work", label: "Ana" })
    expect(page.trust).toBe("untrusted")
    expect(page.more).toBe(false)
    const accepted = acceptAnswer(source, "work", page)
    expect(accepted.ok).toBe(true)
  })

  it("reports sub-minute lengths in exact seconds and preserves minute and hour lengths", async () => {
    const base = runtimeFor()
    const provider = base.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    const original = provider.read.bind(provider)
    const durations = [0, 500, 45_000, 59_000, 60_000, 3_660_000]
    provider.read = async (account, tool, args, call) => {
      if (tool !== "list_files") return original(account, tool, args, call)
      const page = typeof args["page"] === "number" ? args["page"] : 1
      const size = typeof args["page_size"] === "number" ? args["page_size"] : 20
      const data = durations.map((duration) => ({
        id: `d-${duration}`,
        name: `Length ${duration}`,
        start_at: "2026-11-10T09:00:00",
        created_at: "2026-11-10T09:00:00",
        duration,
      }))
      return { type: "files", data: data.slice((page - 1) * size, page * size), page, page_size: size }
    }
    await run(base, "probe", { source: "recordings" }, "work")
    const page = await list(base, { source: "recordings", since: SINCE })
    const shown = Object.fromEntries(page.events.map((event) => [event.external_id, event.text]))
    expect(shown).toEqual({
      "d-0": "Recorded for 0 s.",
      "d-500": "Recorded for 0 s.",
      "d-45000": "Recorded for 45 s.",
      "d-59000": "Recorded for 59 s.",
      "d-60000": "Recorded for 1 min.",
      "d-3660000": "Recorded for 1 h 1 min.",
    })
  })

  it("re-lists nothing for the cursor it answered, and keeps the refusals behind it", async () => {
    const runtime = await probed()
    const first = await list(runtime, { source: "recordings", since: SINCE })
    const next = await list(runtime, { source: "recordings", cursor: first.cursor })
    expect(next.events).toEqual([])
    expect(next.refused).toBeUndefined()
    expect(next.more).toBe(false)
  })

  it("keeps the since window through cursor pages of limit 1: every matching recording once, none from before since", async () => {
    const runtime = await probed()
    const since = "2026-11-05T00:00:00.000Z"
    const seen: string[] = []
    const refused: string[] = []
    let page = await list(runtime, { source: "recordings", since, limit: 1 })
    for (;;) {
      seen.push(...page.events.map((event) => event.external_id))
      refused.push(...(page.refused ?? []).map((entry) => entry.external_id))
      if (!page.more) break
      // The next page names only the cursor: the since window has to be carried by it.
      page = await list(runtime, { source: "recordings", cursor: page.cursor, limit: 1 })
    }
    expect(seen).toEqual(["w-3", "w-4"])
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).not.toContain("w-1")
    expect(seen).not.toContain("w-2")
    expect(refused).toEqual(["w-5"])
  })

  it("refuses another account's cursor as CURSOR_INVALID", async () => {
    const runtime = await probed()
    await run(runtime, "probe", { source: "recordings" }, "personal")
    const work = await list(runtime, { source: "recordings", since: SINCE })
    expect(await refusal(run(runtime, "events_list", { source: "recordings", cursor: work.cursor }, "personal"))).toMatch(/^CURSOR_INVALID: .* Next step: /)
  })

  it("answers an empty window at the same shape", async () => {
    const runtime = await probed()
    const page = await list(runtime, { source: "recordings", since: "2026-11-20T00:00:00.000Z" })
    expect(page.events).toEqual([])
    expect(page.more).toBe(false)
    expect(acceptAnswer(source, "work", page).ok).toBe(true)
  })

  it("reads the personal account's own recordings", async () => {
    const runtime = runtimeFor()
    await run(runtime, "probe", { source: "recordings" }, "personal")
    const page = await list(runtime, { source: "recordings", since: SINCE }, "personal")
    expect(page.events.map((event) => [event.external_id, event.title])).toEqual([["p-1", "Grocery list"]])
  })

  it("recovers the account's owner via get_current_user after a restart when owners is empty", async () => {
    const runtime = runtimeFor()
    expect(runtime.owners.get("work")).toBeUndefined()
    const page = await list(runtime, { source: "recordings", since: SINCE }, "work")
    expect(page.owner).toEqual({ id: "plaud:user-work", label: "Ana" })
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-work", label: "Ana" })
    expect(page.events.map((event) => event.external_id)).toEqual(["w-1", "w-2", "w-3", "w-4"])
    const tools = (runtime.provider as unknown as { calls: { tool: string }[] }).calls.map((call) => call.tool)
    expect(tools[0]).toBe("get_current_user")
    expect(tools).toContain("list_files")

    const beforeSecond = (runtime.provider as unknown as { calls: { tool: string }[] }).calls.length
    await list(runtime, { source: "recordings", cursor: page.cursor }, "work")
    const secondTools = (runtime.provider as unknown as { calls: { tool: string }[] }).calls.slice(beforeSecond).map((call) => call.tool)
    expect(secondTools).toContain("get_current_user")
  })

  it("stores a SHA-256 digest of the owner id in the cursor with no raw id or label", async () => {
    const runtime = await probed()
    const page = await list(runtime, { source: "recordings", since: SINCE }, "work")
    const raw = Buffer.from(page.cursor, "base64url").toString("utf8")
    const state = JSON.parse(raw) as Record<string, unknown>
    expect(state["o"]).toBe(subjectDigest("plaud:user-work"))
    expect(state["l"]).toBeUndefined()
    expect(raw).not.toContain("plaud:user-work")
    expect(raw).not.toContain("user-work")
    expect(raw).not.toContain("Ana")
  })

  it("refuses an old cursor with CURSOR_INVALID on a third-account swap even when runtime.owners holds the previous owner", async () => {
    const runtime = await probed()
    const first = await list(runtime, { source: "recordings", since: SINCE }, "work")
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-work", label: "Ana" })
    const revisionBefore = runtime.revisions.get("work")
    const provider = runtime.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    const called: string[] = []
    provider.read = async (_account, tool) => {
      called.push(tool)
      if (tool === "get_current_user") return { data: { id: "user-third", nickname: "Third" } }
      throw new Error("should not list recordings for a mismatched cursor owner")
    }
    const message = await refusal(run(runtime, "events_list", { source: "recordings", cursor: first.cursor }, "work"))
    expect(message).toMatch(/^CURSOR_INVALID: .* Next step: /)
    expect(message).not.toContain("plaud:user-work")
    expect(called).toEqual(["get_current_user"])
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-third", label: "Third" })
    expect(runtime.revisions.get("work")).toBe(revisionBefore + 1)
  })

  it("does not overwrite a concurrently changed owner during a cursor read", async () => {
    const runtime = await probed()
    const first = await list(runtime, { source: "recordings", since: SINCE }, "work")
    const provider = runtime.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    provider.read = async (_account, tool) => {
      if (tool === "get_current_user") {
        runtime.owners.set("work", { id: "plaud:user-new", label: "New" })
        return { data: { id: "user-work", nickname: "Ana" } }
      }
      throw new Error("should not list recordings after a concurrent owner change")
    }
    expect(await refusal(run(runtime, "events_list", { source: "recordings", cursor: first.cursor }, "work"))).toMatch(/^UNAVAILABLE: the Plaud account "work" changed/)
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-new", label: "New" })
  })

  it("still refuses a cursor issued for another user after a restart", async () => {
    const before = await probed()
    const first = await list(before, { source: "recordings", since: SINCE }, "work")
    const restarted = runtimeFor({
      provider: {
        async read(_account: string, tool: string) {
          if (tool === "get_current_user") return { data: { id: "user-other", nickname: "Other" } }
          throw new Error("should not list recordings for a mismatched cursor owner")
        },
      } as never,
    })
    expect(restarted.owners.get("work")).toBeUndefined()
    expect(await refusal(run(restarted, "events_list", { source: "recordings", cursor: first.cursor }, "work"))).toMatch(/^CURSOR_INVALID: .* Next step: /)
  })

  it("refuses a page when get_current_user returns no valid user", async () => {
    for (const payload of [{ data: { email: "sam@example.test" } }, { id: " user-1" }, { id: "user\n1" }]) {
      const runtime = runtimeFor({ provider: { async read() { return payload } } as never })
      expect(await refusal(run(runtime, "events_list", { source: "recordings", since: SINCE }, "work"))).toMatch(/^UNAVAILABLE: Plaud did not name the signed-in user/)
      expect(runtime.owners.get("work")).toBeUndefined()
    }
  })

  it("does not cache a stale owner if the account revision changes while get_current_user is in flight", async () => {
    const runtime = runtimeFor()
    const provider = runtime.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    provider.read = async (_account, tool) => {
      if (tool === "get_current_user") {
        runtime.owners.delete("work")
        runtime.revisions.bump("work")
        return { data: { id: "user-stale", nickname: "Stale" } }
      }
      throw new Error("should not list recordings after a mid-flight account change")
    }
    expect(await refusal(run(runtime, "events_list", { source: "recordings", since: SINCE }, "work"))).toMatch(/^UNAVAILABLE: the Plaud account "work" changed/)
    expect(runtime.owners.get("work")).toBeUndefined()
  })

  it("does not overwrite a concurrently cached different owner during cold start", async () => {
    const runtime = runtimeFor()
    const provider = runtime.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    provider.read = async (_account, tool) => {
      if (tool === "get_current_user") {
        runtime.owners.set("work", { id: "plaud:user-new", label: "New" })
        return { data: { id: "user-old", nickname: "Old" } }
      }
      throw new Error("should not list recordings for a mismatched concurrent owner")
    }
    expect(await refusal(run(runtime, "events_list", { source: "recordings", since: SINCE }, "work"))).toMatch(/^UNAVAILABLE: the Plaud account "work" changed/)
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-new", label: "New" })
  })

  it("keeps a concurrently cached identical owner during cold start", async () => {
    const runtime = runtimeFor()
    const provider = runtime.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    const original = provider.read.bind(provider)
    provider.read = async (account, tool, args, call) => {
      if (tool === "get_current_user") {
        runtime.owners.set("work", { id: "plaud:user-work", label: "Ana" })
      }
      return original(account, tool, args, call)
    }
    const page = await list(runtime, { source: "recordings", since: SINCE }, "work")
    expect(page.owner).toEqual({ id: "plaud:user-work", label: "Ana" })
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-work", label: "Ana" })
  })

  it("refuses an unknown source and an input it does not have", async () => {
    const runtime = await probed()
    expect(await refusal(run(runtime, "events_list", { source: "other" }, "work"))).toMatch(/^SOURCE_UNKNOWN: /)
    expect(await refusal(run(runtime, "events_list", { scope: { channels: ["C1"] } }, "work"))).toMatch(/^INPUT_INVALID: .*"scope" is not an input/)
    expect(await refusal(run(runtime, "events_list", { limit: 0 }, "work"))).toMatch(/^INPUT_INVALID: /)
  })

  it("bounds a page by the declared maxBytes and keeps the rest behind the cursor", async () => {
    const base = runtimeFor()
    const provider = base.provider as unknown as {
      read(account: string, tool: string, args: Readonly<Record<string, unknown>>, call: unknown): Promise<unknown>
    }
    const original = provider.read.bind(provider)
    const recordings = Array.from({ length: 700 }, (_, index) => ({
      id: `bulk-${String(index).padStart(3, "0")}`,
      name: `Recording ${index} ${"x".repeat(265)}`,
      start_at: "2026-11-10T09:00:00",
      created_at: "2026-11-10T09:00:00",
      duration: 60_000,
    }))
    provider.read = async (account, tool, args, call) => {
      if (tool !== "list_files") return original(account, tool, args, call)
      const page = typeof args["page"] === "number" ? args["page"] : 1
      const size = typeof args["page_size"] === "number" ? args["page_size"] : 20
      return { type: "files", data: recordings.slice((page - 1) * size, page * size), page, page_size: size }
    }
    await run(base, "probe", { source: "recordings" }, "work")
    const page = await list(base, { source: "recordings", since: SINCE, limit: 500 })
    expect(page.events.length).toBeGreaterThan(0)
    expect(page.events.length).toBeLessThan(500)
    expect(page.more).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(262_144)
    expect(acceptAnswer(source, "work", page, { limit: 500 }).ok).toBe(true)
  })
})

describe("probe", () => {
  it("answers the account's owner, reads only get_current_user, and keeps it for the pages", async () => {
    const runtime = runtimeFor()
    const answer = await run(runtime, "probe", { source: "recordings" }, "work")
    expect(answer).toEqual({ source: "recordings", account: "work", owner: { id: "plaud:user-work", label: "Ana" }, trust: "untrusted" })
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-work", label: "Ana" })
    expect((runtime.provider as unknown as { calls: { tool: string }[] }).calls.map((call) => call.tool)).toEqual(["get_current_user"])
  })

  it("refuses to invent an owner when Plaud gives no valid subject id", async () => {
    for (const payload of [{ data: { email: "sam@example.test" } }, { id: " user-1" }, { id: "user\n1" }]) {
      const runtime = runtimeFor({ provider: { async read() { return payload } } as never })
      expect(await refusal(run(runtime, "probe", { source: "recordings" }, "work"))).toMatch(/^UNAVAILABLE: Plaud did not name the signed-in user/)
      expect(runtime.owners.get("work")).toBeUndefined()
    }
  })

  it("refuses a source it does not have", async () => {
    const runtime = runtimeFor()
    expect(await refusal(run(runtime, "probe", { source: "other" }, "work"))).toMatch(/^SOURCE_UNKNOWN: /)
  })
})
