/** The export: the plan (which writes nothing), the commit (which writes one file), and the external_directory gate. */
import { createHash } from "node:crypto"
import { createServer, type Server } from "node:http"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { refusal, run, runtimeFor } from "./support/handlers.js"
import { createFakeProvider } from "./fixtures/plaud-provider.js"
import type { Rule } from "../src/export/matcher.js"
import type { ToolName } from "../src/provider/client.js"

/** Hooks that fire after the staging handle finishes fsync or close, before any final publication fence. */
const fsHooks = vi.hoisted(() => ({
  afterSync: undefined as (() => void) | undefined,
  afterClose: undefined as (() => void) | undefined,
}))

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args)
      return new Proxy(handle, {
        get(target, property, receiver) {
          if (property === "sync") {
            return async () => {
              await target.sync()
              fsHooks.afterSync?.()
            }
          }
          if (property === "close") {
            return async () => {
              await target.close()
              fsHooks.afterClose?.()
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === "function" ? value.bind(target) : value
        },
      })
    },
  }
})

const AUDIO_BYTES = 200_000
const SIGNATURE = "X-Amz-Signature=fake-signature"
let audio: Server
let origin: string
const roots: string[] = []

beforeAll(async () => {
  audio = createServer((request, response) => {
    if (request.url?.startsWith("/audio/")) {
      response.writeHead(200, { "content-type": "audio/mpeg", "content-length": String(AUDIO_BYTES) })
      response.end(Buffer.alloc(AUDIO_BYTES, 7))
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => audio.listen(0, "127.0.0.1", resolve))
  origin = `http://127.0.0.1:${(audio.address() as AddressInfo).port}`
})

afterAll(async () => {
  audio.closeAllConnections()
  await new Promise<void>((resolve) => audio.close(() => resolve()))
})

afterEach(() => {
  fsHooks.afterSync = undefined
  fsHooks.afterClose = undefined
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup(parts: Parameters<typeof runtimeFor>[0] = {}) {
  const root = mkdtempSync(join(tmpdir(), "plaud-export-"))
  roots.push(root)
  const provider = createFakeProvider({ audioBase: origin })
  return { root, runtime: runtimeFor({ exportRoots: [root], provider, ...parts }) }
}

async function plan(runtime: ReturnType<typeof runtimeFor>, input: Record<string, unknown>) {
  return (await run(runtime, "plan_export", input, "work")) as {
    method: string
    output: { account: string; path: string; kind: string; recordingId: string; overwrite: boolean; block?: string }
    changes: string[]
    trust: string
    binding: { account: string; subject: string; revision: number }
  }
}

/** A synthetic provider whose signed-in Plaud subject and post-read hook the test controls. */
function controlledProvider(initialOwner = "user-work") {
  const base = createFakeProvider({ audioBase: origin })
  let owner = initialOwner
  let afterRead: ((tool: ToolName) => void) | undefined
  const operations: ToolName[] = []
  const provider = {
    calls: base.calls,
    async read(account: string, tool: ToolName, args: Readonly<Record<string, unknown>>, call: unknown) {
      operations.push(tool)
      if (tool === "get_current_user") {
        const result = { data: { id: owner, nickname: "Ana" } }
        afterRead?.(tool)
        return result
      }
      const result = await base.read(account, tool, args, call as never)
      afterRead?.(tool)
      return result
    },
  }
  return {
    provider,
    operations,
    setOwner: (next: string) => {
      owner = next
    },
    afterRead: (hook: ((tool: ToolName) => void) | undefined) => {
      afterRead = hook
    },
  }
}

async function commit(runtime: ReturnType<typeof runtimeFor>, answer: unknown, account = "work") {
  return (await run(runtime, "export", { planId: "plan_test" }, account, answer)) as { output: { path: string; bytes: number; sha256: string }; trust: string }
}

describe("plan_export", () => {
  it("names the default note, transcript and audio files, writes nothing, and binds the verified subject without exposing its id", async () => {
    const { root, runtime } = setup()
    const note = await plan(runtime, { recordingId: "w-1", kind: "note" })
    const { binding, ...shown } = note
    expect(shown).toEqual({
      method: "export",
      output: { account: "work", recordingId: "w-1", kind: "note", path: join(root, "note", "w-1.md"), overwrite: false },
      changes: [`Write ${join(root, "note", "w-1.md")} for Plaud account work.`],
      trust: "untrusted",
    })
    expect(binding).toEqual({ account: "work", subject: expect.stringMatching(/^[0-9a-f]{64}$/), revision: 0 })
    const serialized = JSON.stringify(note)
    for (const providerId of ["user-work", "plaud:", "Ana"]) expect(serialized).not.toContain(providerId)
    expect((await plan(runtime, { recordingId: "w-1", kind: "transcript", block: "outline" })).output.path).toBe(join(root, "transcript", "w-1.outline.md"))
    expect((await plan(runtime, { recordingId: "w-1", kind: "audio" })).output.path).toBe(join(root, "audio", "w-1.mp3"))
    expect(existsSync(join(root, "note"))).toBe(false)
    expect((runtime.provider as ReturnType<typeof createFakeProvider>).calls.every((call) => call.tool === "get_current_user")).toBe(true)
  })

  it("shows the canonical target across a symlinked root and .., and the commit binds that exact path", async () => {
    const base = mkdtempSync(join(tmpdir(), "plaud-canonical-"))
    roots.push(base)
    const realRoot = join(base, "real")
    mkdirSync(realRoot)
    const linkRoot = join(base, "link")
    symlinkSync(realRoot, linkRoot)
    const runtime = runtimeFor({
      exportRoots: [linkRoot],
      provider: createFakeProvider({ audioBase: origin }),
      location: { directory: base, project: { directory: base } },
    })
    const planned = await plan(runtime, { recordingId: "w-1", kind: "note", destination: join(linkRoot, "sub", "..", "note.md") })
    expect(planned.output.path).toBe(join(realRoot, "note.md"))
    expect(planned.changes[0]).toContain(join(realRoot, "note.md"))
    const written = await commit(runtime, planned)
    expect(written.output.path).toBe(join(realRoot, "note.md"))
    expect(readFileSync(join(realRoot, "note.md"), "utf8")).toContain("# Note")
  })

  it("refuses a plan whose account was changed before the commit", async () => {
    const { root, runtime } = setup()
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    const wrongAccount = { ...answer, output: { ...answer.output, account: "personal" } }
    expect(await refusal(commit(runtime, wrongAccount))).toMatch(/^PLAN_INVALID: .*another account/)
    expect(existsSync(join(root, "note", "w-1.md"))).toBe(false)
  })

  it("keeps a destination inside an export root and refuses one outside", async () => {
    const { root, runtime } = setup()
    expect((await plan(runtime, { recordingId: "w-1", kind: "note", destination: join(root, "mine.md") })).output.path).toBe(join(root, "mine.md"))
    expect(await refusal(run(runtime, "plan_export", { recordingId: "w-1", kind: "note", destination: "/etc/plaud.md" }, "work"))).toMatch(/^PERMISSION_DENIED: .* outside the export roots/)
    expect(await refusal(run(runtime, "plan_export", { recordingId: "w-1", kind: "note", destination: root }, "work"))).toMatch(/^INPUT_INVALID: .* is an export root, not a file/)
    expect(await refusal(run(runtime, "plan_export", { recordingId: "w-1", kind: "note", destination: "relative.md" }, "work"))).toMatch(/^INPUT_INVALID: the destination must be an absolute file path/)
  })

  it("refuses a block that is not a transcript's, and a recording id that is not a file name", async () => {
    const { runtime } = setup()
    expect(await refusal(run(runtime, "plan_export", { recordingId: "w-1", kind: "note", block: "outline" }, "work"))).toMatch(/^INPUT_INVALID: block is only valid for kind transcript/)
    expect(await refusal(run(runtime, "plan_export", { recordingId: "../escape", kind: "note" }, "work"))).toMatch(/^INPUT_INVALID: the recording id cannot be used as a file name/)
  })

  it("renders the frontmatter date in UTC even when local time is on the previous day", async () => {
    const { renderNote } = await import("../src/export/render.js")
    const previous = process.env["TZ"]
    process.env["TZ"] = "America/Los_Angeles"
    try {
      const text = renderNote({
        recording: { id: "rec-1", name: "Midnight", startedAt: "2026-11-02T00:30:00.000Z" },
        tabs: [],
        exportedAt: new Date("2026-11-20T00:00:00.000Z"),
      })
      expect(text).toContain("date: 2026-11-02")
    } finally {
      if (previous === undefined) delete process.env["TZ"]
      else process.env["TZ"] = previous
    }
  })
})

describe("export", () => {
  it("writes a note as Markdown, with its size and hash", async () => {
    const { root, runtime } = setup()
    const answer = await commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "note" }))
    const path = join(root, "note", "w-1.md")
    expect(answer).toEqual({ output: { path, bytes: Buffer.byteLength(readFileSync(path)), sha256: createHash("sha256").update(readFileSync(path)).digest("hex") }, trust: "untrusted" })
    const text = readFileSync(path, "utf8")
    expect(text).toContain('name: "Weekly sync"')
    expect(text).toContain("date: 2026-11-02")
    expect(text).toContain("## Summary\n\n- Ship on Friday.")
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(join(root, "note")).mode & 0o777).toBe(0o700)
  })

  it("writes every transcript page it reads", async () => {
    const { root, runtime } = setup()
    const answer = await commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "transcript" }))
    expect(answer.output.path).toBe(join(root, "transcript", "w-1.transaction.md"))
    const text = readFileSync(answer.output.path, "utf8")
    expect(text).toContain("- [00:00:00] Alice: Hello.")
    expect(text).toContain("- [00:01:01] Bob: Bye.")
    expect(text).toContain("- [00:02:00] Alice: One more thing.")
  })

  it("downloads the audio, streams it to the file and hashes it", async () => {
    const { root, runtime } = setup()
    const answer = await commit(runtime, await plan(runtime, { recordingId: "w-2", kind: "audio" }))
    expect(answer.output).toEqual({ path: join(root, "audio", "w-2.mp3"), bytes: AUDIO_BYTES, sha256: createHash("sha256").update(Buffer.alloc(AUDIO_BYTES, 7)).digest("hex") })
    expect(readFileSync(answer.output.path).length).toBe(AUDIO_BYTES)
  })

  it("refuses an existing file without overwrite, and replaces it with overwrite", async () => {
    const { root, runtime } = setup()
    const first = await plan(runtime, { recordingId: "w-1", kind: "note" })
    await commit(runtime, first)
    expect(await refusal(commit(runtime, first))).toMatch(/^INPUT_INVALID: a file already exists/)
    const again = await commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "note", overwrite: true }))
    expect(again.output.path).toBe(join(root, "note", "w-1.md"))
  })

  it("refuses a plan that names no file this commit writes, or is not bound to a verified subject", async () => {
    const { root, runtime } = setup()
    expect(await refusal(run(runtime, "export", { planId: "x" }, "work", { method: "export", output: {} }))).toMatch(/^PLAN_INVALID: /)
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    const { binding: _binding, ...unbound } = answer
    expect(await refusal(commit(runtime, unbound))).toMatch(/^PLAN_INVALID: .*not bound/)
    const wrongSubject = { ...answer, binding: { ...answer.binding, subject: "0".repeat(64) } }
    expect(await refusal(commit(runtime, wrongSubject))).toMatch(/^PLAN_INVALID: .*changed/)
    expect(existsSync(join(root, "note", "w-1.md"))).toBe(false)
  })

  it("refuses a commit when Plaud's signed-in subject changed between the plan and the commit, without exposing either id", async () => {
    const { root } = setup()
    const controlled = controlledProvider()
    const runtime = runtimeFor({ exportRoots: [root], provider: controlled.provider as never })
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    controlled.setOwner("user-other")
    const message = await refusal(commit(runtime, answer))
    expect(message).toMatch(/^PLAN_INVALID: /)
    for (const providerId of ["user-work", "user-other", "plaud:"]) expect(message).not.toContain(providerId)
    expect(existsSync(join(root, "note", "w-1.md"))).toBe(false)
  })

  it("refuses a commit when the alias revision changed after planning, before any provider read", async () => {
    const { root } = setup()
    const controlled = controlledProvider()
    const runtime = runtimeFor({ exportRoots: [root], provider: controlled.provider as never })
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    runtime.revisions.bump("work")
    const callsBefore = controlled.operations.length
    const message = await refusal(commit(runtime, answer))
    expect(message).toMatch(/^PLAN_INVALID: /)
    expect(controlled.operations.length).toBe(callsBefore)
    expect(existsSync(join(root, "note", "w-1.md"))).toBe(false)
  })

  it("re-checks the subject after an asynchronous provider read and before publishing, leaving no file", async () => {
    const { root } = setup()
    const controlled = controlledProvider()
    const runtime = runtimeFor({ exportRoots: [root], provider: controlled.provider as never })
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    controlled.afterRead((tool) => {
      if (tool === "get_note") controlled.setOwner("user-other")
    })
    expect(await refusal(commit(runtime, answer))).toMatch(/^PLAN_INVALID: /)
    expect(existsSync(join(root, "note", "w-1.md"))).toBe(false)
  })

  it("rejects a subject change while the bytes are staged so the file is never published", async () => {
    const { root } = setup()
    const controlled = controlledProvider()
    const runtime = runtimeFor({ exportRoots: [root], provider: controlled.provider as never })
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    let ownerReads = 0
    controlled.afterRead((tool) => {
      if (tool !== "get_current_user") return
      ownerReads += 1
      if (ownerReads === 2) controlled.setOwner("user-other")
    })
    expect(await refusal(commit(runtime, answer))).toMatch(/^PLAN_INVALID: /)
    expect(existsSync(join(root, "note", "w-1.md"))).toBe(false)
  })

  it("refuses the audio export when authority changes after sync and before placement, preserving prior files", async () => {
    const { root } = setup()
    const unrelated = join(root, "keep.txt")
    writeFileSync(unrelated, "keep me")
    const controlled = controlledProvider()
    const runtime = runtimeFor({ exportRoots: [root], provider: controlled.provider as never })
    const answer = await plan(runtime, { recordingId: "w-2", kind: "audio" })
    fsHooks.afterSync = () => controlled.setOwner("user-other")
    expect(await refusal(commit(runtime, answer))).toMatch(/^PLAN_INVALID: /)
    expect(existsSync(join(root, "audio", "w-2.mp3"))).toBe(false)
    expect(readdirSync(join(root, "audio")).filter((name) => name.startsWith(".plaud-export-"))).toEqual([])
    expect(readFileSync(unrelated, "utf8")).toBe("keep me")
  })

  it("refuses the text export when the alias revision changes after close and before placement, preserving prior files", async () => {
    const { root } = setup()
    const folder = join(root, "note")
    mkdirSync(folder)
    const existing = join(folder, "w-1.md")
    writeFileSync(existing, "old content")
    const unrelated = join(root, "keep.txt")
    writeFileSync(unrelated, "keep me")
    const controlled = controlledProvider()
    const runtime = runtimeFor({ exportRoots: [root], provider: controlled.provider as never })
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note", overwrite: true })
    fsHooks.afterClose = () => runtime.revisions.bump("work")
    expect(await refusal(commit(runtime, answer))).toMatch(/^PLAN_INVALID: /)
    expect(readFileSync(existing, "utf8")).toBe("old content")
    expect(readdirSync(folder).filter((name) => name.startsWith(".plaud-export-"))).toEqual([])
    expect(readFileSync(unrelated, "utf8")).toBe("keep me")
  })

  it("bumps the alias revision when a probe sees a different signed-in subject", async () => {
    const controlled = controlledProvider()
    const runtime = runtimeFor({ provider: controlled.provider as never })
    await run(runtime, "probe", { source: "recordings" }, "work")
    expect(runtime.revisions.get("work")).toBe(0)
    controlled.setOwner("user-other")
    const answer = (await run(runtime, "probe", { source: "recordings" }, "work")) as { owner: { id: string } }
    expect(runtime.revisions.get("work")).toBe(1)
    expect(answer.owner.id).toBe("plaud:user-other")
  })
})

describe("the external_directory gate", () => {
  const outside = () => {
    const root = mkdtempSync(join(tmpdir(), "plaud-project-"))
    roots.push(root)
    return root
  }

  it("writes inside the project without asking for a rule", async () => {
    const { root, runtime } = setup()
    expect((await commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "note" }))).output.path).toBe(join(root, "note", "w-1.md"))
  })

  it.each([
    ["agent", "deny"],
    ["agent", "ask"],
    ["session", "deny"],
    ["session", "ask"],
  ] as const)("refuses on an %s rule that %ss the folder, and asks nobody", async (who, effect) => {
    const { root } = setup()
    const project = outside()
    const folder = join(root, "note")
    const rule: Rule = { action: "external_directory", resource: `${folder}/*`, effect }
    const runtime = runtimeFor({
      exportRoots: [root],
      provider: createFakeProvider({ audioBase: origin }),
      location: { directory: project, project: { directory: project } },
      agentRules: async () => (who === "agent" ? [rule] : []),
      sessionRules: async () => (who === "session" ? [rule] : []),
    })
    expect(await refusal(commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "note" })))).toMatch(/^PERMISSION_DENIED: the export folder is outside the project/)
    expect(existsSync(folder)).toBe(false)
  })

  it("writes outside the project when an agent or session rule allows the folder", async () => {
    for (const who of ["agent", "session"] as const) {
      const { root } = setup()
      const project = outside()
      const folder = join(root, "note")
      const rule: Rule = { action: "external_directory", resource: `${folder}/*`, effect: "allow" }
      const runtime = runtimeFor({
        exportRoots: [root],
        provider: createFakeProvider({ audioBase: origin }),
        location: { directory: project, project: { directory: project } },
        agentRules: async () => (who === "agent" ? [rule] : []),
        sessionRules: async () => (who === "session" ? [rule] : []),
      })
      expect((await commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "note" }))).output.path).toBe(join(folder, "w-1.md"))
    }
  })

  it("refuses a session on a workspace, where the files are on another machine", async () => {
    const { root } = setup()
    const runtime = runtimeFor({ exportRoots: [root], provider: createFakeProvider({ audioBase: origin }), location: { directory: root, project: { directory: root }, workspaceID: "ws-1" } })
    expect(await refusal(commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "note" })))).toMatch(/^UNAVAILABLE: the export runs in a workspace session/)
  })

  it("refuses a symlink inside a root that leads out of it", async () => {
    const { root } = setup()
    const target = mkdtempSync(join(tmpdir(), "plaud-outside-"))
    roots.push(target)
    symlinkSync(target, join(root, "esc"))
    const runtime = runtimeFor({ exportRoots: [root], provider: createFakeProvider({ audioBase: origin }) })
    expect(await refusal(plan(runtime, { recordingId: "w-1", kind: "note", destination: join(root, "esc", "w-1.md") }))).toMatch(/^PERMISSION_DENIED: /)
    expect(existsSync(join(target, "w-1.md"))).toBe(false)
  })

  it("never names a signed audio link in a refusal", async () => {
    const { root } = setup()
    const project = outside()
    const runtime = runtimeFor({ exportRoots: [root], provider: createFakeProvider({ audioBase: origin }), location: { directory: project, project: { directory: project } } })
    const message = await refusal(commit(runtime, await plan(runtime, { recordingId: "w-1", kind: "audio" })))
    expect(message).not.toContain(SIGNATURE)
    expect(message).toMatch(/^PERMISSION_DENIED: /)
  })
})

describe("the local action", () => {
  it("is the manifest's only action, titled, irreversible, with effect local and no legacy field", async () => {
    const { default: pkg } = (await import("../package.json", { with: { type: "json" } })) as {
      default: { capabilities: { actions: { id: string; title: string; description: string; reversible: boolean; effects: string[]; preview: string; commit: string }[]; sources: { private: boolean }[] } }
    }
    expect(pkg.capabilities.actions).toEqual([
      {
        id: "plaud.export",
        title: "Export recording",
        description: "Write one recording's audio, a transcript block or its note tabs to a file inside an export root.",
        reversible: false,
        appliesTo: {
          sources: ["plaud.recordings", "plaud.recent"],
          events: [{ kind: "meeting", input: { recordingId: "ids.recordingId", account: "account" } }],
        },
        effects: ["local"],
        preview: "plan_export",
        commit: "export",
        input: expect.anything(),
        output: expect.anything(),
      },
    ])
    expect(pkg.capabilities.sources.every((source) => source.private)).toBe(true)
  })

  it("names the exact file the plan showed, writes only that file, and reads only the signed-in user while planning", async () => {
    const { root, runtime } = setup()
    const before = (runtime.provider as unknown as { calls: unknown[] }).calls.length
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note", destination: undefined })
    const reads = (runtime.provider as unknown as { calls: { tool: string }[] }).calls.slice(before)
    expect(reads.map((call) => call.tool)).toEqual(["get_current_user"])
    expect(existsSync(answer.output.path)).toBe(false)
    const written = await commit(runtime, answer)
    expect(written.output.path).toBe(answer.output.path)
    expect(readFileSync(join(root, "note", "w-1.md"), "utf8")).toContain("# Note")
  })

  it("refuses a plan whose destination was tampered outside the roots", async () => {
    const { root, runtime } = setup()
    const answer = await plan(runtime, { recordingId: "w-1", kind: "note" })
    const tampered = { ...answer, output: { ...answer.output, path: join(root, "..", "escaped.md") } }
    expect(await refusal(commit(runtime, tampered))).toMatch(/^PLAN_INVALID: .* outside the export roots/)
    expect(existsSync(join(root, "..", "escaped.md"))).toBe(false)
  })
})
