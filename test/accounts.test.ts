/** The account wiring: one Plaud MCP server per alias, through the contract's `accounts` module. */
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { describe, expect, it } from "vitest"
import { registerPlaudAccounts, type AccountsContext, type PlaudAccountsRegistration } from "../src/accounts.js"
import { manifest } from "../src/manifest.js"

interface Editor {
  get(name: string): unknown
  set(name: string, config: Record<string, unknown>): void
}

/** A plugin context with only the two transforms registration needs. */
function context() {
  const servers = new Map<string, Record<string, unknown>>()
  const mcp: Editor = { get: (name) => servers.get(name), set: (name, config) => void servers.set(name, config) }
  const ctx: AccountsContext = {
    mcp: { transform: async (callback) => (callback(mcp as never), { dispose: async () => undefined }) },
    integration: { transform: async () => ({ dispose: async () => undefined }) },
  }
  return { servers, ctx }
}

describe("registerPlaudAccounts", () => {
  it("registers one server for the default account when no alias is configured", async () => {
    const { ctx, servers } = context()
    const result = await registerPlaudAccounts(ctx, manifest, {}, "https://mcp.plaud.ai/mcp")
    expect(result.mechanism).toBe("mcp")
    expect(result.accounts).toEqual([{ alias: "default", name: "plaud" }])
    expect([...servers.keys()]).toEqual(["plaud"])
    expect(servers.get("plaud")).toEqual({ type: "remote", url: "https://mcp.plaud.ai/mcp" })
    await result.dispose()
  })

  it("registers plaud-<alias> for each alias, all on the one endpoint", async () => {
    const { ctx, servers } = context()
    const result = await registerPlaudAccounts(ctx, manifest, { accounts: { work: {}, personal: {} } }, "http://127.0.0.1:9/mcp")
    expect(result.accounts).toEqual([
      { alias: "work", name: "plaud-work" },
      { alias: "personal", name: "plaud-personal" },
    ])
    expect([...servers.keys()]).toEqual(["plaud-work", "plaud-personal"])
    expect(servers.get("plaud-work")).toEqual({ type: "remote", url: "http://127.0.0.1:9/mcp" })
    await result.dispose()
  })

  it("keeps the default server beside an alias that names it", async () => {
    const { ctx, servers } = context()
    const result = await registerPlaudAccounts(ctx, manifest, { accounts: { default: {}, work: {} } }, "https://mcp.plaud.ai/mcp")
    expect([...servers.keys()]).toEqual(["plaud", "plaud-work"])
    await result.dispose()
  })

  it("registers, resolves and revokes default, work and personal independently", async () => {
    const { ctx, servers } = context()
    const revoked: string[] = []
    const result: PlaudAccountsRegistration = await registerPlaudAccounts(
      ctx,
      manifest,
      { accounts: { default: {}, work: {}, personal: {} } },
      "https://mcp.plaud.ai/mcp",
      { onRevoke: (alias) => void revoked.push(alias) },
    )
    expect([...servers.keys()]).toEqual(["plaud", "plaud-work", "plaud-personal"])
    const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(resolveAccount(plan.value.accounts, { account: "default" })).toEqual({ ok: true, alias: "default" })
    expect(resolveAccount(plan.value.accounts, { account: "work" })).toEqual({ ok: true, alias: "work" })
    expect(resolveAccount(plan.value.accounts, { account: "personal" })).toEqual({ ok: true, alias: "personal" })

    await result.revoke("work")
    await result.revoke("unknown")
    expect(revoked).toEqual(["work"])
    await result.dispose()
  })

  it("disconnecting one alias via event stream revokes only that alias", async () => {
    const servers = new Map<string, unknown>()
    const states: Record<"default" | "work" | "personal", "connected" | "needs_auth"> = {
      default: "connected",
      work: "connected",
      personal: "connected",
    }
    const activeCreds: Record<string, { type: "credential"; id: string; label: string } | undefined> = {
      mcp_default: { type: "credential", id: "cred_default", label: "Default User" },
      mcp_work: { type: "credential", id: "cred_work", label: "Work User" },
      mcp_personal: { type: "credential", id: "cred_personal", label: "Personal User" },
    }
    let emitEvent: ((event: unknown) => void) | undefined
    let closeEvents: (() => void) | undefined
    const ctx: AccountsContext = {
      integration: {
        transform: async () => undefined,
        connection: {
          active: async (integrationID) => activeCreds[integrationID],
        },
      },
      mcp: {
        transform: async (callback) => {
          callback({ set: (name: string, config: unknown) => void servers.set(name, config) })
          return { dispose: async () => undefined }
        },
        list: async () => ({
          data: [
            { name: "plaud", status: { status: states.default }, integrationID: "mcp_default" },
            { name: "plaud-work", status: { status: states.work }, integrationID: "mcp_work" },
            { name: "plaud-personal", status: { status: states.personal }, integrationID: "mcp_personal" },
          ],
        }),
      },
      event: {
        subscribe: ({ signal }) => ({
          async *[Symbol.asyncIterator]() {
            while (signal?.aborted !== true) {
              const next = await new Promise<unknown | undefined>((resolve) => {
                emitEvent = resolve
                closeEvents = () => resolve(undefined)
                signal?.addEventListener("abort", () => resolve(undefined), { once: true })
              })
              if (next === undefined) break
              yield next
            }
          },
        }),
      },
    }

    const revoked: string[] = []
    const reg = await registerPlaudAccounts(
      ctx,
      manifest,
      { accounts: { default: {}, work: {}, personal: {} } },
      "https://mcp.plaud.ai/mcp",
      { onRevoke: (alias) => void revoked.push(alias) },
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    states.work = "needs_auth"
    activeCreds.mcp_work = undefined
    emitEvent?.({ type: "mcp.status.changed", data: { server: "plaud-work" } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    closeEvents?.()
    await reg.dispose()

    expect(revoked).toEqual(["work"])
  })

  it("records a bad alias as a problem instead of taking setup down", async () => {
    const { ctx } = context()
    const result = await registerPlaudAccounts(ctx, manifest, { accounts: { Work: {} } }, "https://mcp.plaud.ai/mcp")
    expect(result.accounts).toEqual([])
    expect(result.problems[0]).toMatch(/options\.accounts\.Work/)
    await result.dispose()
  })
})

describe("accountsOf", () => {
  it("answers one default account with no option, and the option's aliases in order", () => {
    expect(accountsOf(manifest, {})).toMatchObject({ ok: true, value: { accounts: [{ alias: "default" }] } })
    expect(accountsOf(manifest, { accounts: { work: {}, personal: {} } })).toMatchObject({
      ok: true,
      value: { accounts: [{ alias: "work" }, { alias: "personal" }] },
    })
  })
})
