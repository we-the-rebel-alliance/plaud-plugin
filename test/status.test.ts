/** `status`: the contract's answer, the account states and the unguarded agents. */
import { join } from "node:path"
import { STATUS_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createEventLog, type TelemetryEvent } from "@we-the-rebel-alliance/plugin-contract/telemetry"
import { describe, expect, it } from "vitest"
import { handlersFor } from "../src/handlers/index.js"
import { callFor, run, runtimeFor } from "./support/handlers.js"
import { createFakeProvider } from "./fixtures/plaud-provider.js"
import { signalFor } from "../src/accounts.js"
import { manifest, packageName, version } from "../src/manifest.js"
import { tempDir } from "./temp-dirs.js"

interface Status {
  name: string
  version: string
  host: { version: string; range: string; tested: string[] }
  state: string
  accounts: { alias: string; state: string; owner?: unknown; reason?: string }[]
  unguardedAgents: string[]
  nextStep: string | null
}

describe("status", () => {
  it("answers the manifest's name, the versions, one entry per alias and a next step of null", async () => {
    const runtime = runtimeFor()
    const status = (await run(runtime, "status", {})) as Status
    expect(status).toEqual({
      name: "plaud",
      version,
      host: { version: "2.4.1", range: ">=2.4.1 <2.5.0", tested: ["2.4.1"] },
      state: "ready",
      accounts: [
        { alias: "work", state: "ready", owner: { id: "plaud:user-work", label: "ana@example.test" } },
        { alias: "personal", state: "ready", owner: { id: "plaud:user-personal", label: "Sam" } },
      ],
      unguardedAgents: [],
      nextStep: null,
    })
    expect(checkManifest(manifest).ok).toBe(true)
    expect(packageName).toBe("@we-the-rebel-alliance/plaud-plugin")
    expect(STATUS_SCHEMA).toBeDefined()
  })

  it("reads each ready account's owner, and keeps it for the pages", async () => {
    const runtime = runtimeFor()
    await run(runtime, "status", {})
    expect((runtime.provider as ReturnType<typeof createFakeProvider>).calls).toEqual([
      { account: "work", tool: "get_current_user", args: {} },
      { account: "personal", tool: "get_current_user", args: {} },
    ])
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-work", label: "ana@example.test" })
    expect(runtime.owners.get("personal")).toEqual({ id: "plaud:user-personal", label: "Sam" })
  })

  it("keeps the owner a probe named when the identity read fails", async () => {
    const provider = createFakeProvider()
    const runtime = runtimeFor({ provider })
    await run(runtime, "probe", { source: "recordings" }, "work")
    const read = provider.read.bind(provider)
    provider.read = async (account, tool, args, call) => {
      if (account === "work" && tool === "get_current_user") throw new Error("offline")
      return read(account, tool, args, call)
    }
    const status = (await run(runtime, "status", {})) as Status
    expect(status.accounts[0]).toEqual({ alias: "work", state: "ready", owner: { id: "plaud:user-work", label: "ana@example.test" } })
    expect(status.accounts[1]).toEqual({ alias: "personal", state: "ready", owner: { id: "plaud:user-personal", label: "Sam" } })
  })

  it("still answers when Plaud cannot name an account, leaving its owner out", async () => {
    const provider = createFakeProvider()
    provider.read = async () => {
      throw new Error("offline")
    }
    const runtime = runtimeFor({ provider })
    const status = (await run(runtime, "status", {})) as Status
    expect(status.state).toBe("ready")
    expect(status.accounts).toEqual([
      { alias: "work", state: "ready" },
      { alias: "personal", state: "ready" },
    ])
  })

  it("says needs_sign_in when an alias has not signed in", async () => {
    const runtime = runtimeFor({ accountSignal: async (alias) => (alias === "personal" ? { state: "needs_sign_in", reason: "Sign in to this account's server in OpenCode." } : { state: "ready" }) })
    const status = (await run(runtime, "status", {})) as Status
    expect(status.state).toBe("needs_sign_in")
    expect(status.accounts[1]).toEqual({ alias: "personal", state: "needs_sign_in", reason: "Sign in to this account's server in OpenCode." })
    expect(status.nextStep).toMatch(/^Sign in to the account that needs it/)
  })

  it("is an error when setup recorded a problem, with the redacted line as the next step", async () => {
    const runtime = runtimeFor()
    Object.defineProperty(runtime, "accountProblems", { value: ["the plaud-work server could not be added"] })
    const status = (await run(runtime, "status", {})) as Status
    expect(status.state).toBe("error")
    expect(status.nextStep).toBe("the plaud-work server could not be added")
  })

  it("names the unguarded agents the call answers", async () => {
    const runtime = runtimeFor()
    const answer = await run(runtime, "status", {})
    expect((answer as Status).unguardedAgents).toEqual([])
  })
})

describe("status account telemetry", () => {
  /** One written event, as the log records it: the type, and the account it names. */
  function accountEvent(event: TelemetryEvent): { type: string; account: unknown } {
    return { type: event.type, account: event.data["account"]?.value }
  }

  it("writes one event when a status changes an account, and none when the list repeats", async () => {
    const data = tempDir("plaud-status-events-")
    const previous = process.env["XDG_DATA_HOME"]
    process.env["XDG_DATA_HOME"] = data
    try {
      let work: "ready" | "needs_sign_in" = "ready"
      const runtime = runtimeFor({
        accountSignal: async (alias) =>
          alias === "work"
            ? work === "ready"
              ? { state: "ready" }
              : { state: "needs_sign_in", reason: "Sign in to this account's server in OpenCode." }
            : { state: "ready" },
      })
      // One table for the whole test, as `register` holds one for the plugin's lifetime.
      const status = handlersFor(runtime).status!
      const log = createEventLog({ path: join(data, "opencode", "plugin-data", "plaud", "events.jsonl") })

      await status.run({}, callFor("work"))
      expect(log.read().map(accountEvent)).toEqual([
        { type: "account.signed_in.v1", account: "work" },
        { type: "account.signed_in.v1", account: "personal" },
      ])

      await status.run({}, callFor("work"))
      expect(log.read()).toHaveLength(2)

      work = "needs_sign_in"
      await status.run({}, callFor("work"))
      expect(log.read().map(accountEvent)).toEqual([
        { type: "account.signed_in.v1", account: "work" },
        { type: "account.signed_in.v1", account: "personal" },
        { type: "account.signed_out.v1", account: "work" },
      ])
    } finally {
      if (previous === undefined) delete process.env["XDG_DATA_HOME"]
      else process.env["XDG_DATA_HOME"] = previous
    }
  })
})

describe("signalFor", () => {
  it.each([
    ["connected", { state: "ready" }],
    ["needs_auth", { state: "needs_sign_in", reason: "Sign in to this account's server in OpenCode." }],
    ["pending", { state: "ready" }],
    ["failed", { state: "error", reason: "the provider refused the token" }],
    ["disabled", { state: "error", reason: "This account's server is disabled in OpenCode." }],
  ])("maps %s", (state, expected) => {
    expect(signalFor("work", [{ name: "plaud-work", status: { status: state, error: "the provider refused the token" } }])).toEqual(expected)
  })

  it("treats a server OpenCode has not listed as a sign-in that has not happened", () => {
    expect(signalFor("work", [])).toEqual({ state: "needs_sign_in", reason: "OpenCode has not listed this account's server yet." })
  })
})
