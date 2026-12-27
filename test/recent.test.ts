/** `recent`: the `plaud.recent` snapshot, a `list` of the newest recordings, newest first. */
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { describe, expect, it } from "vitest"
import type { Provider, ToolName } from "../src/provider/client.js"
import { refusal, run, runtimeFor } from "./support/handlers.js"
import { manifest } from "../src/manifest.js"

const source = findSource(manifest, "plaud.recent")!

describe("recent", () => {
  it("answers the newest recordings of one account as a list, newest first", async () => {
    const runtime = runtimeFor()
    const answer = (await run(runtime, "recent", { limit: 3 }, "work")) as { source: string; account: string; data: { items: { id: string; text: string }[]; editable: boolean }; asOf: string; trust: string }
    expect(answer.source).toBe("recent")
    expect(answer.account).toBe("work")
    expect(answer.data.editable).toBe(false)
    expect(answer.data.items.map((item) => item.id)).toEqual(["w-4", "w-3", "w-2"])
    expect(answer.data.items[1]!.text).toBe("Board meeting · 2026-11-09 08:15 UTC · 1 h 0 min")
    expect(answer.asOf).toBe("2026-11-20T00:00:00.000Z")
    expect(acceptAnswer(source, "work", answer).ok).toBe(true)
  })

  it("keeps exact seconds below a minute and preserves minute and hour lengths", async () => {
    const durations = [0, 500, 45_000, 59_000, 60_000, 3_660_000]
    const recordings = durations.map((duration, index) => ({
      id: `d-${duration}`,
      name: `Length ${duration}`,
      start_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      created_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      duration,
    }))
    const provider: Provider = {
      async read(_account, tool: ToolName, args) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        const page = Number(args["page"] ?? 1)
        return { type: "files", data: recordings.slice((page - 1) * 20, page * 20) }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", { limit: 20 }, "work")) as { data: { items: { id: string; text: string }[] } }
    const shown = Object.fromEntries(answer.data.items.map((item) => [item.id, item.text.slice(item.text.lastIndexOf(" · ") + 3)]))
    expect(shown).toEqual({
      "d-0": "0 s",
      "d-500": "0 s",
      "d-45000": "45 s",
      "d-59000": "59 s",
      "d-60000": "1 min",
      "d-3660000": "1 h 1 min",
    })
  })

  it("leaves out a title that holds a secret", async () => {
    const runtime = runtimeFor()
    const answer = (await run(runtime, "recent", {}, "work")) as { data: { items: { id: string }[] } }
    expect(answer.data.items.map((item) => item.id)).not.toContain("w-5")
    expect(answer.data.items).toHaveLength(4)
  })

  it("defaults to 8 and asks Plaud for at least its minimum page", async () => {
    const recordings = Array.from({ length: 25 }, (_, index) => ({
      id: `r-${index}`,
      name: `Recording ${index}`,
      start_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      created_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      duration: 60_000,
    }))
    const calls: Record<string, unknown>[] = []
    const provider: Provider = {
      async read(_account, tool: ToolName, args) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        calls.push(args)
        const page = Number(args["page"] ?? 1)
        return { type: "files", data: recordings.slice((page - 1) * 20, page * 20) }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", {}, "work")) as { data: { items: { id: string }[] } }
    expect(answer.data.items).toHaveLength(8)
    expect(answer.data.items.map((item) => item.id)).toEqual(Array.from({ length: 8 }, (_, index) => `r-${24 - index}`))
    const list = calls.find((args) => args["page_size"] === 20)
    expect(list?.["page_size"]).toBeGreaterThanOrEqual(10)
  })

  it("accepts the declared limit bounds 1 and 20 and caps the list at 20 items", async () => {
    const recordings = Array.from({ length: 25 }, (_, index) => ({
      id: `r-${index}`,
      name: `Recording ${index}`,
      start_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      created_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      duration: 60_000,
    }))
    const provider: Provider = {
      async read(_account, tool: ToolName, args) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        const page = Number(args["page"] ?? 1)
        return { type: "files", data: recordings.slice((page - 1) * 20, page * 20) }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const one = (await run(runtime, "recent", { limit: 1 }, "work")) as { data: { items: { id: string }[] } }
    expect(one.data.items.map((item) => item.id)).toEqual(["r-24"])
    const twenty = (await run(runtime, "recent", { limit: 20 }, "work")) as { data: { items: { id: string }[] } }
    expect(twenty.data.items).toHaveLength(20)
    expect(twenty.data.items[0]?.id).toBe("r-24")
    expect(twenty.data.items[19]?.id).toBe("r-5")
  })

  it("refuses a limit outside the declared param bounds or an unknown param before reading the provider", async () => {
    for (const input of [{ limit: 0 }, { limit: 21 }, { limit: 1.5 }, { limit: "3" }, { limit: null }, { limit: -1 }, { limit: 20.5 }, { limit: true }, { limit: Number.NaN }, { scope: { labels: ["x"] } }, { extra: true }]) {
      const runtime = runtimeFor()
      expect(await refusal(run(runtime, "recent", input as Record<string, unknown>, "work"))).toMatch(/^INPUT_INVALID: /)
      expect((runtime.provider as unknown as { calls: unknown[] }).calls).toEqual([])
    }
  })

  it("keeps the account's own recordings apart in the snapshot", async () => {
    const runtime = runtimeFor()
    const work = (await run(runtime, "recent", { limit: 20 }, "work")) as { data: { items: { id: string }[] } }
    const personal = (await run(runtime, "recent", { limit: 20 }, "personal")) as { data: { items: { id: string }[] } }
    expect(work.data.items.map((item) => item.id)).toEqual(expect.arrayContaining(["w-1", "w-2"]))
    expect(work.data.items.map((item) => item.id)).not.toContain("p-1")
    expect(personal.data.items.map((item) => item.id)).toEqual(["p-1"])
  })

  it("asks for the whole 40-day window first and finishes in one request when fewer than 10 recordings exist", async () => {
    const calls: Record<string, unknown>[] = []
    const recordings = [
      { id: "r-1", name: "First", start_at: "2026-11-18T09:00:00", created_at: "2026-11-18T09:00:00", duration: 60_000 },
      { id: "r-2", name: "Second", start_at: "2026-11-05T09:00:00", created_at: "2026-11-05T09:00:00", duration: 60_000 },
      { id: "r-3", name: "Third", start_at: "2026-10-20T09:00:00", created_at: "2026-10-20T09:00:00", duration: 60_000 },
    ]
    const provider: Provider = {
      async read(_account, tool: ToolName, args) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        calls.push(args)
        return { type: "files", data: recordings }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", { limit: 8 }, "work")) as { data: { items: { id: string; note?: string }[] } }
    expect(answer.data.items.map((item) => item.id)).toEqual(["r-1", "r-2", "r-3"])
    expect(answer.data.items.every((item) => item.note === undefined)).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ date_from: "2026-10-11", date_to: "2026-11-20", page: 1, page_size: 20 })
    expect(acceptAnswer(source, "work", answer).ok).toBe(true)
  })

  it("pages the whole window across two requests when Plaud honours page", async () => {
    const calls: Record<string, unknown>[] = []
    const recordings = Array.from({ length: 25 }, (_, index) => ({
      id: `day-${index}`,
      name: `Recording ${index}`,
      start_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      created_at: `2026-11-20T00:${String(index).padStart(2, "0")}:00`,
      duration: 60_000,
    }))
    const provider: Provider = {
      async read(_account, tool: ToolName, args) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        calls.push(args)
        const page = Number(args["page"] ?? 1)
        return { type: "files", data: recordings.slice((page - 1) * 20, page * 20) }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", { limit: 20 }, "work")) as { data: { items: { id: string; note?: string }[] } }
    expect(answer.data.items.map((item) => item.id)).toEqual(Array.from({ length: 20 }, (_, index) => `day-${24 - index}`))
    expect(new Set(answer.data.items.map((item) => item.id)).size).toBe(20)
    expect(answer.data.items.every((item) => item.note === undefined)).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls.every((args) => args["date_from"] === "2026-10-11" && args["date_to"] === "2026-11-20" && args["page_size"] === 20)).toBe(true)
  })

  it("orders and displays a recording without start_at by created_at, matching the day filter", async () => {
    const provider: Provider = {
      async read(_account, tool: ToolName) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        return {
          type: "files",
          data: [
            { id: "with-start", name: "Started", start_at: "2026-11-20T05:00:00", created_at: "2026-11-20T05:00:00", duration: 60_000 },
            { id: "no-start", name: "Uploaded", created_at: "2026-11-20T06:00:00", duration: 60_000 },
          ],
        }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", { limit: 2 }, "work")) as { data: { items: { id: string; text: string }[] } }
    expect(answer.data.items.map((item) => item.id)).toEqual(["no-start", "with-start"])
    expect(answer.data.items[0]!.text).toContain("2026-11-20 06:00 UTC")
  })

  it("never truncates an opaque recording id that does not fit the list schema", async () => {
    const longId = "r".repeat(130)
    const provider: Provider = {
      async read(_account, tool: ToolName) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        return {
          type: "files",
          data: [
            { id: longId, name: "Long id", start_at: "2026-11-20T05:00:00", created_at: "2026-11-20T05:00:00", duration: 60_000 },
            { id: "short-id", name: "Short id", start_at: "2026-11-20T04:00:00", created_at: "2026-11-20T04:00:00", duration: 60_000 },
          ],
        }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", { limit: 2 }, "work")) as { data: { items: { id: string }[] } }
    expect(answer.data.items.map((item) => item.id)).toEqual(["short-id"])
    expect(answer.data.items.map((item) => item.id)).not.toContain(longId.slice(0, 128))
  })

  it("falls back to day by day when the whole window repeats, answers what is there when a day repeats, and notes that there may be more", async () => {
    for (const size of [12, 20]) {
      const calls: Record<string, unknown>[] = []
      const page = Array.from({ length: size }, (_, index) => ({
        id: `stuck-${index}`,
        name: `Recording ${index}`,
        start_at: `2026-11-20T01:${String(index).padStart(2, "0")}:00`,
        created_at: `2026-11-20T01:${String(index).padStart(2, "0")}:00`,
        duration: 60_000,
      }))
      const provider: Provider = {
        async read(_account, tool: ToolName, args) {
          if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
          calls.push(args)
          return { type: "files", data: page }
        },
      }
      const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
      const answer = (await run(runtime, "recent", { limit: 8 }, "work")) as { data: { items: { id: string; note?: string }[] } }
      expect(answer.data.items).toHaveLength(8)
      expect(answer.data.items[7]?.note).toMatch(/may be more/i)
      expect(calls).toHaveLength(4)
      expect(calls.slice(0, 2).every((args) => args["date_from"] === "2026-10-11" && args["date_to"] === "2026-11-20")).toBe(true)
      expect(calls.slice(2, 4).every((args) => args["date_from"] === "2026-11-19" && args["date_to"] === "2026-11-21")).toBe(true)
      expect(acceptAnswer(source, "work", answer).ok).toBe(true)
    }
  })

  it("never makes more than 5 requests for one refresh and notes that there may be more when capped", async () => {
    const calls: Record<string, unknown>[] = []
    const provider: Provider = {
      async read(_account, tool: ToolName, args) {
        if (tool !== "list_files") throw new Error(`unexpected ${tool}`)
        calls.push(args)
        const page = Number(args["page"] ?? 1)
        return {
          type: "files",
          data: Array.from({ length: 20 }, (_, index) => ({
            id: `p${page}-${index}`,
            name: `Recording ${page}-${index}`,
            start_at: "2026-11-20T01:00:00",
            created_at: "2026-11-20T01:00:00",
            duration: 60_000,
          })),
        }
      },
    }
    const runtime = runtimeFor({ provider: provider as never, now: Date.parse("2026-11-20T12:00:00.000Z") })
    const answer = (await run(runtime, "recent", { limit: 8 }, "work")) as { data: { items: { id: string; note?: string }[] } }
    expect(calls).toHaveLength(5)
    expect(answer.data.items).toHaveLength(8)
    expect(answer.data.items[7]?.note).toMatch(/may be more/i)
    expect(acceptAnswer(source, "work", answer).ok).toBe(true)
  })
})
