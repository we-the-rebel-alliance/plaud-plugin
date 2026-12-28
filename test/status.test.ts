/** `status`: the contract's answer, the account states and the unguarded agents. */
import { join } from "node:path"
import { accountsOf, STATUS_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { inlineOutputSchema } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { createEventLog, type TelemetryEvent } from "@we-the-rebel-alliance/plugin-contract/telemetry"
import { describe, expect, it } from "vitest"
import { ACCOUNTS_SCHEMA } from "../src/handlers/accounts.js"
import { handlersFor } from "../src/handlers/index.js"
import { callFor, refusal, run, runtimeFor } from "./support/handlers.js"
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
    expect(checkManifest(manifest).ok).toBe(true)
    expect(packageName).toBe("@we-the-rebel-alliance/plaud-plugin")
    expect(STATUS_SCHEMA).toBeDefined()
  })

  it("starts on an untested host and reports that truthfully, naming the supported target", async () => {
    const runtime = runtimeFor({ hostVersion: "2.7.0" })
    const status = (await run(runtime, "status", {})) as Status & { host: { note?: string } }
    expect(status.host).toEqual({
      version: "2.7.0",
      range: "2.6.7",
      tested: [],
      note: "OpenCode 2.7.0 is untested with plaud; supported target 2.6.7, tested releases: none.",
    })
  })

  it("reads each ready account's owner, and keeps it for the pages", async () => {
    const runtime = runtimeFor()
    await run(runtime, "status", {})
    expect((runtime.provider as ReturnType<typeof createFakeProvider>).calls).toEqual([
      { account: "work", tool: "get_current_user", args: {} },
      { account: "personal", tool: "get_current_user", args: {} },
    ])
    expect(runtime.owners.get("work")).toEqual({ id: "plaud:user-work", label: "Ana" })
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
    expect(status.accounts[0]).toEqual({ alias: "work", state: "ready", owner: { id: "plaud:user-work", label: "Ana" } })
    expect(status.accounts[1]).toEqual({ alias: "personal", state: "ready", owner: { id: "plaud:user-personal", label: "Sam" } })
  })

  it("falls back to the credential-bound persisted owner when the live identity read fails after restart", async () => {
    const provider = createFakeProvider()
    provider.read = async () => {
      throw new Error("denied")
    }
    const persisted = { id: "plaud:user-work", label: "Ana" }
    const runtime = runtimeFor({
      provider,
      persistedOwners: {
        get: async (alias) => (alias === "work" ? persisted : undefined),
        capture: async () => undefined,
        remember: async () => undefined,
        clear: async () => undefined,
      },
    })
    const status = (await run(runtime, "status", {})) as Status
    expect(status.state).toBe("ready")
    expect(status.accounts).toEqual([
      { alias: "work", state: "ready", owner: persisted },
      { alias: "personal", state: "ready" },
    ])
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
    expect(status.nextStep).toBe("Open /mcps, choose plaud-personal and sign in, or run: opencode mcp auth plaud-personal")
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
    return { type: event.type, account: event.data["account"] }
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
        { type: "account.signed_in@1", account: "work" },
        { type: "account.signed_in@1", account: "personal" },
      ])

      await status.run({}, callFor("work"))
      expect(log.read()).toHaveLength(2)

      work = "needs_sign_in"
      await status.run({}, callFor("work"))
      expect(log.read().map(accountEvent)).toEqual([
        { type: "account.signed_in@1", account: "work" },
        { type: "account.signed_in@1", account: "personal" },
        { type: "account.signed_out@1", account: "work" },
      ])
    } finally {
      if (previous === undefined) delete process.env["XDG_DATA_HOME"]
      else process.env["XDG_DATA_HOME"] = previous
    }
  })

  it("continues the call's trace in every event it writes", async () => {
    const data = tempDir("plaud-status-trace-")
    const previous = process.env["XDG_DATA_HOME"]
    process.env["XDG_DATA_HOME"] = data
    try {
      const status = handlersFor(runtimeFor()).status!
      // The call carries a tracestate beside its traceparent, and the recorder writes both onto the event.
      await status.run({}, { ...callFor("work"), tracestate: "vendor=value" })
      const written = createEventLog({ path: join(data, "opencode", "plugin-data", "plaud", "events.jsonl") }).read()
      expect(written).toHaveLength(2)
      for (const event of written) {
        expect(event.traceparent).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
        expect(event.tracestate).toBe("vendor=value")
      }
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

describe("accounts_list", () => {
  it("lists every configured alias with its server, labels and active state", async () => {
    const states: Record<string, "ready" | "needs_sign_in"> = {
      default: "ready",
      work: "ready",
      personal: "needs_sign_in",
    }
    const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const runtime = runtimeFor()
    const ownerStore = runtime.owners
    ownerStore.set("default", { id: "plaud:user-default", label: "def@example.test" })
    ownerStore.set("work", { id: "plaud:user-work", label: "work@example.test" })
    const multiRuntime = {
      ...runtime,
      accounts: plan.value.accounts,
      accountSignal: async (alias: string) => ({ state: states[alias] ?? "needs_sign_in" }),
      accountDetails: async (alias: string) => ({
        account: alias,
        server: alias === "default" ? "plaud" : `plaud-${alias}`,
        integrationID: `mcp_${alias}`,
        ...(states[alias] === "ready" ? { credentialID: `cred_${alias}`, label: `Plaud (${alias})` } : {}),
        ...(ownerStore.get(alias) === undefined ? {} : { owner: ownerStore.get(alias)?.label }),
        active: states[alias] === "ready",
      }),
    }
    const listed = (await run(multiRuntime, "accounts_list", {}, "default")) as {
      accounts: Array<{ account: string; server: string; integrationID?: string; credentialID?: string; label?: string; owner?: string; active: boolean }>
      trust: string
    }
    const compiled = inlineOutputSchema(ACCOUNTS_SCHEMA)
    expect(compiled.problem).toBeUndefined()
    expect(compiled.check?.(listed).ok).toBe(true)
    expect(listed).toEqual({
      accounts: [
        { account: "default", server: "plaud", integrationID: "mcp_default", credentialID: "cred_default", label: "Plaud (default)", owner: "def@example.test", active: true },
        { account: "work", server: "plaud-work", integrationID: "mcp_work", credentialID: "cred_work", label: "Plaud (work)", owner: "work@example.test", active: true },
        { account: "personal", server: "plaud-personal", integrationID: "mcp_personal", active: false },
      ],
      trust: "untrusted",
    })

    // A signed-out alias loses only its own owner and active state.
    states["work"] = "needs_sign_in"
    ownerStore.delete("work")
    const afterRevoke = (await run(multiRuntime, "accounts_list", {}, "default")) as typeof listed
    expect(afterRevoke.accounts[0]?.active).toBe(true)
    expect(afterRevoke.accounts[0]?.owner).toBe("def@example.test")
    expect(afterRevoke.accounts[1]?.active).toBe(false)
    expect(afterRevoke.accounts[1]?.owner).toBeUndefined()
    expect(afterRevoke.accounts[2]?.active).toBe(false)
  })

  it("refuses extra input fields on accounts_list", async () => {
    const message = await refusal(run(runtimeFor(), "accounts_list", { extra: "work" }))
    expect(message).toMatch(/^INPUT_INVALID: /)
  })
})
