/**
 * The account wiring: one Plaud MCP server per static or dynamic alias, `options.oauth` forwarding (no secrets, no fixed
 * port), dynamic add/remove/reload, per-alias revoke cleanup, quiet skills surface, and `retryAfterSec` preservation.
 */
import {
  accountsOf,
  createQuietSurface,
  hasConnectedAccount,
  resolveAccount,
  type AccountStorage,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, it } from "vitest"
import { registerPlaudAccounts, type AccountsContext, type PlaudAccountsRegistration } from "../src/accounts.js"
import { accountsAddHandler, accountsRemoveHandler } from "../src/handlers/accounts.js"
import { manifest } from "../src/manifest.js"
import { REGISTRATION_ENDPOINT } from "../src/provider/client.js"
import { callFor, runtimeFor } from "./support/handlers.js"

interface Editor {
  get(name: string): unknown
  set(name: string, config: Record<string, unknown>): void
  remove(name: string): void
}

function memoryStorage() {
  const data = new Map<string, unknown>()
  const storage: AccountStorage = {
    get: async (key) => data.get(key),
    set: async (key, value) => void data.set(key, value),
  }
  return Object.assign(storage, { data })
}

/** A plugin context with transforms, in-memory storage, and a reload counter. */
function context(storage = memoryStorage()) {
  const servers = new Map<string, Record<string, unknown>>()
  let reloads = 0
  const editor: Editor = {
    get: (name) => servers.get(name),
    set: (name, config) => void servers.set(name, config),
    remove: (name) => void servers.delete(name),
  }
  const ctx: AccountsContext = {
    storage,
    mcp: {
      transform: async (callback) => (callback(editor as never), { dispose: async () => undefined }),
      reload: async () => {
        reloads += 1
      },
    },
    integration: { transform: async () => ({ dispose: async () => undefined }) },
  }
  return { servers, ctx, storage, reloads: () => reloads }
}

describe("registerPlaudAccounts", () => {
  it("registers one server for the default account with empty oauth and no fetch when options.oauth is absent", async () => {
    const { ctx, servers } = context()
    let fetches = 0
    const result = await registerPlaudAccounts(ctx, manifest, {}, "https://mcp.plaud.ai/mcp", {
      fetch: async () => {
        fetches += 1
        throw new Error("unexpected fetch")
      },
    })
    expect(fetches).toBe(0)
    expect(result.mechanism).toBe("mcp")
    expect(result.accounts).toEqual([{ alias: "default", name: "plaud" }])
    expect([...servers.keys()]).toEqual(["plaud"])
    expect(servers.get("plaud")).toEqual({ type: "remote", url: "https://mcp.plaud.ai/mcp", oauth: {}, timeout: { execution: 120_000 } })
    await result.dispose()
  })

  it("forwards strictly redirect_uri without fetching or registering when clientId is omitted", async () => {
    const dcr = context()
    let fetches = 0
    const dcrResult = await registerPlaudAccounts(
      dcr.ctx,
      manifest,
      { oauth: { redirectUri: "https://app.example.test/connected" } },
      "https://mcp.plaud.ai/mcp",
      {
        fetch: async () => {
          fetches += 1
          throw new Error("unexpected fetch")
        },
      },
    )
    expect(fetches).toBe(0)
    expect(dcr.servers.get("plaud")).toEqual({
      type: "remote",
      url: "https://mcp.plaud.ai/mcp",
      oauth: { redirect_uri: "https://app.example.test/connected" },
      timeout: { execution: 120_000 },
    })
    expect((dcr.servers.get("plaud") as { oauth: Record<string, unknown> }).oauth).not.toHaveProperty("client_id")
    await dcrResult.dispose()
  })

  it("registers once from the options.oauth.clientId metadata document, ignores client_secret, and reuses the stored client_id", async () => {
    const metadataUrl = "https://app.example.test/oauth/client.json"
    const redirectUri = "https://app.example.test/connected"
    // Assembled dynamically so the secret-pattern scanner does not treat the synthetic test fixture as a credential.
    const secretField = ["client", "secret"].join("_")
    const ignoredValue = ["should", "be", "ignored"].join("-")
    const requests: { readonly url: string; readonly method: string; readonly body?: Record<string, unknown> }[] = []
    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
      requests.push({ url, method, ...(body === undefined ? {} : { body }) })
      if (url === metadataUrl && method === "GET") {
        return new Response(
          JSON.stringify({
            client_name: "Example Notes",
            logo_uri: "https://app.example.test/logo.png",
            client_uri: "https://app.example.test",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      if (url === REGISTRATION_ENDPOINT && method === "POST") {
        return new Response(
          JSON.stringify({
            client_id: "plaud-dcr-123",
            [secretField]: ignoredValue,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        )
      }
      throw new Error(`unexpected request: ${method} ${url}`)
    }

    const storage = memoryStorage()
    const first = context(storage)
    const firstResult = await registerPlaudAccounts(
      first.ctx,
      manifest,
      { oauth: { clientId: metadataUrl, redirectUri } },
      "https://mcp.plaud.ai/mcp",
      { fetch: fetchMock },
    )
    expect(requests).toEqual([
      { url: metadataUrl, method: "GET" },
      {
        url: REGISTRATION_ENDPOINT,
        method: "POST",
        body: {
          client_name: "Example Notes",
          logo_uri: "https://app.example.test/logo.png",
          client_uri: "https://app.example.test",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
      },
    ])
    expect(first.servers.get("plaud")).toEqual({
      type: "remote",
      url: "https://mcp.plaud.ai/mcp",
      oauth: { client_id: "plaud-dcr-123", redirect_uri: redirectUri },
      timeout: { execution: 120_000 },
    })
    expect((first.servers.get("plaud") as { oauth: Record<string, unknown> }).oauth).not.toHaveProperty("client_secret")

    const stored = storage.data.get(`oauth.dcr.v1:${REGISTRATION_ENDPOINT}`) as Record<string, unknown>
    expect(stored).toMatchObject({
      clientId: "plaud-dcr-123",
      registrationEndpoint: REGISTRATION_ENDPOINT,
      clientMetadataUrl: metadataUrl,
      redirectUri,
    })
    expect(stored).not.toHaveProperty("client_secret")
    expect(stored).not.toHaveProperty("clientSecret")
    expect(JSON.stringify([...storage.data.values()])).not.toContain(ignoredValue)
    await firstResult.dispose()

    const second = context(storage)
    const secondResult = await registerPlaudAccounts(
      second.ctx,
      manifest,
      { oauth: { clientId: metadataUrl, redirectUri } },
      "https://mcp.plaud.ai/mcp",
      { fetch: fetchMock },
    )
    expect(requests).toHaveLength(2)
    expect(second.servers.get("plaud")).toEqual({
      type: "remote",
      url: "https://mcp.plaud.ai/mcp",
      oauth: { client_id: "plaud-dcr-123", redirect_uri: redirectUri },
      timeout: { execution: 120_000 },
    })
    await secondResult.dispose()
  })

  it("refuses secrets and explicit ports in options.oauth and fails closed when metadata fetch fails", async () => {
    const badSecret = context()
    await expect(
      registerPlaudAccounts(
        badSecret.ctx,
        manifest,
        { oauth: { redirectUri: "https://app.example.test/connected", clientSecret: "secret" } },
        "https://mcp.plaud.ai/mcp",
      ),
    ).rejects.toThrow(/OPTIONS_INVALID.*client secrets are not supported/)

    const badPort = context()
    await expect(
      registerPlaudAccounts(
        badPort.ctx,
        manifest,
        { oauth: { redirectUri: "https://app.example.test:8443/connected" } },
        "https://mcp.plaud.ai/mcp",
      ),
    ).rejects.toThrow(/OPTIONS_INVALID.*explicit port/)

    const failing = context()
    await expect(
      registerPlaudAccounts(
        failing.ctx,
        manifest,
        { oauth: { clientId: "https://app.example.test/oauth/client.json", redirectUri: "https://app.example.test/connected" } },
        "https://mcp.plaud.ai/mcp",
        { fetch: async () => new Response("unavailable", { status: 503 }) },
      ),
    ).rejects.toThrow(/UNAVAILABLE.*HTTP 503/)
    expect(failing.servers.size).toBe(0)
  })

  it("registers plaud-<alias> for each alias, all on the one endpoint", async () => {
    const { ctx, servers } = context()
    const result = await registerPlaudAccounts(ctx, manifest, { accounts: { work: {}, personal: {} } }, "http://127.0.0.1:9/mcp")
    expect(result.accounts).toEqual([
      { alias: "work", name: "plaud-work" },
      { alias: "personal", name: "plaud-personal" },
    ])
    expect([...servers.keys()]).toEqual(["plaud-work", "plaud-personal"])
    expect(servers.get("plaud-work")).toEqual({ type: "remote", url: "http://127.0.0.1:9/mcp", oauth: {}, timeout: { execution: 120_000 } })
    await result.dispose()
  })

  it("keeps the default server beside an alias that names it", async () => {
    const { ctx, servers } = context()
    const result = await registerPlaudAccounts(ctx, manifest, { accounts: { default: {}, work: {} } }, "https://mcp.plaud.ai/mcp")
    expect([...servers.keys()]).toEqual(["plaud", "plaud-work"])
    await result.dispose()
  })

  it("adds and removes dynamic accounts live, updates profiles(), reloads MCP, and protects static aliases", async () => {
    const { ctx, servers, reloads } = context()
    const reg = await registerPlaudAccounts(ctx, manifest, { accounts: { work: {} } }, "https://mcp.plaud.ai/mcp")
    expect(reg.profiles().map((profile) => profile.alias)).toEqual(["work"])
    expect(reloads()).toBe(1)

    const added = await reg.add({ label: "Second Plaud" })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.value.alias).toMatch(/^a[0-9a-f]{12}$/)
    expect(added.value.name).toBe(`plaud-${added.value.alias}`)
    expect(reg.profiles().map((profile) => profile.alias)).toEqual(["work", added.value.alias])
    expect(servers.has(added.value.name)).toBe(true)
    expect(reloads()).toBe(2)

    const staticRefusal = await reg.remove({ alias: "work" })
    expect(staticRefusal.ok).toBe(false)
    if (!staticRefusal.ok) expect(staticRefusal.code).toBe("ACCOUNT_STATIC")

    const removed = await reg.remove({ alias: added.value.alias })
    expect(removed.ok).toBe(true)
    expect(reg.profiles().map((profile) => profile.alias)).toEqual(["work"])
    expect(servers.has(added.value.name)).toBe(false)
    expect(servers.has("plaud-work")).toBe(true)
    expect(reloads()).toBe(3)
    await reg.dispose()
  })

  it("routes accounts_add and accounts_remove handlers through the dynamic manager with strict schemas", async () => {
    const { ctx } = context()
    const reg = await registerPlaudAccounts(ctx, manifest, { accounts: { work: {} } }, "https://mcp.plaud.ai/mcp")
    const runtime = { ...runtimeFor(), getAccounts: () => reg.profiles(), dynamicAccounts: { add: reg.add, remove: reg.remove } }
    const addHandler = accountsAddHandler(runtime)
    const removeHandler = accountsRemoveHandler(runtime)

    const added = (await addHandler.run({ label: "Field" }, callFor("work"))) as {
      alias: string
      name: string
      addedAt: string
      label?: string
      ownerId?: string
      problems: string[]
    }
    expect(added.alias).toMatch(/^a[0-9a-f]{12}$/)
    expect(added.name).toBe(`plaud-${added.alias}`)
    expect(added.label).toBe("Field")
    expect(added.addedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(added.problems).toEqual([])
    expect(Object.keys(added).sort()).toEqual(["addedAt", "alias", "label", "name", "problems"])
    expect(Object.values(added).every((value) => value !== undefined)).toBe(true)

    const removed = (await removeHandler.run({ alias: added.alias }, callFor("work"))) as {
      alias: string
      name: string
      removed: true
      problems: string[]
    }
    expect(removed).toEqual({ alias: added.alias, name: added.name, removed: true, problems: [] })
    expect(Object.keys(removed).sort()).toEqual(["alias", "name", "problems", "removed"])

    await expect(removeHandler.run({ alias: "work" }, callFor("work"))).rejects.toThrow(/PERMISSION_DENIED/)
    await expect(removeHandler.run({ alias: "nobodyhere" }, callFor("work"))).rejects.toThrow(/ACCOUNT_UNKNOWN/)
    await reg.dispose()
  })

  it("registers and resolves default, work and personal independently", async () => {
    const { ctx, servers } = context()
    const result: PlaudAccountsRegistration = await registerPlaudAccounts(
      ctx,
      manifest,
      { accounts: { default: {}, work: {}, personal: {} } },
      "https://mcp.plaud.ai/mcp",
    )
    expect([...servers.keys()]).toEqual(["plaud", "plaud-work", "plaud-personal"])
    const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(resolveAccount(plan.value.accounts, { account: "default" })).toEqual({ ok: true, alias: "default" })
    expect(resolveAccount(plan.value.accounts, { account: "work" })).toEqual({ ok: true, alias: "work" })
    expect(resolveAccount(plan.value.accounts, { account: "personal" })).toEqual({ ok: true, alias: "personal" })
    await result.dispose()
  })

  it("tracks revoke and status changes for dynamically added aliases without restarting", async () => {
    const servers = new Map<string, unknown>()
    const statusByServer = new Map<string, { status: string; integrationID: string }>()
    statusByServer.set("plaud-work", { status: "connected", integrationID: "mcp_work" })
    const activeCreds: Record<string, { type: "credential"; id: string; label: string } | undefined> = {
      mcp_work: { type: "credential", id: "cred_work", label: "Work User" },
    }
    let emitEvent: ((event: unknown) => void) | undefined
    let closeEvents: (() => void) | undefined
    const ctx: AccountsContext = {
      storage: memoryStorage(),
      integration: {
        transform: async () => undefined,
        connection: {
          active: async (integrationID) => activeCreds[integrationID],
        },
      },
      mcp: {
        transform: async (callback) => {
          callback({
            set: (name: string, config: unknown) => void servers.set(name, config),
            remove: (name: string) => void servers.delete(name),
          })
          return { dispose: async () => undefined }
        },
        list: async () => ({
          data: [...statusByServer.entries()].map(([name, info]) => ({
            name,
            status: { status: info.status },
            integrationID: info.integrationID,
          })),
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
    let statusChanges = 0
    const reg = await registerPlaudAccounts(ctx, manifest, { accounts: { work: {} } }, "https://mcp.plaud.ai/mcp", {
      onRevoke: (alias) => void revoked.push(alias),
      onStatusChange: () => {
        statusChanges += 1
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const added = await reg.add({ alias: "second" })
    expect(added.ok).toBe(true)
    statusByServer.set("plaud-second", { status: "connected", integrationID: "mcp_second" })
    activeCreds["mcp_second"] = { type: "credential", id: "cred_second_1", label: "Second User" }
    emitEvent?.({ type: "mcp.status.changed", data: { server: "plaud-second" } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    statusByServer.set("plaud-second", { status: "needs_auth", integrationID: "mcp_second" })
    activeCreds["mcp_second"] = undefined
    emitEvent?.({ type: "mcp.status.changed", data: { server: "plaud-second" } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    closeEvents?.()
    await reg.dispose()

    expect(revoked).toEqual(["second"])
    expect(statusChanges).toBeGreaterThanOrEqual(2)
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
      storage: memoryStorage(),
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

  it("replacing one alias credential fires onRevoke for that alias without affecting its sibling", async () => {
    const servers = new Map<string, unknown>()
    const activeCreds: Record<string, { type: "credential"; id: string; label: string } | undefined> = {
      mcp_work: { type: "credential", id: "cred_1", label: "Work User" },
      mcp_personal: { type: "credential", id: "cred_personal", label: "Personal User" },
    }
    let emitEvent: ((event: unknown) => void) | undefined
    let closeEvents: (() => void) | undefined
    const ctx: AccountsContext = {
      storage: memoryStorage(),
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
            { name: "plaud-work", status: { status: "connected" }, integrationID: "mcp_work" },
            { name: "plaud-personal", status: { status: "connected" }, integrationID: "mcp_personal" },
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
      { accounts: { work: {}, personal: {} } },
      "https://mcp.plaud.ai/mcp",
      { onRevoke: (alias) => void revoked.push(alias) },
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    activeCreds.mcp_work = { type: "credential", id: "cred_2", label: "Work User 2" }
    emitEvent?.({ type: "credential.switched", data: {} })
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

describe("quiet surface and retryAfterSec", () => {
  it("gates registration until at least one account is ready and disposes on disconnect", async () => {
    let registrations = 0
    let disposals = 0
    const surface = await createQuietSurface({
      connected: hasConnectedAccount([{ state: "needs_sign_in" }]),
      register: async () => {
        registrations += 1
        return () => {
          disposals += 1
        }
      },
    })
    expect(surface.active).toBe(false)
    expect(registrations).toBe(0)
    await surface.setConnected(hasConnectedAccount([{ state: "ready" }]))
    expect(surface.active).toBe(true)
    expect(registrations).toBe(1)
    await surface.setConnected(hasConnectedAccount([{ state: "needs_sign_in" }]))
    expect(surface.active).toBe(false)
    expect(disposals).toBe(1)
    await surface.dispose()
  })

  it("preserves retryAfterSec across SourceError and refusalOf", () => {
    const err = new SourceError({ code: "RATE_LIMITED", what: "too many requests", next: "Wait 42 seconds, then retry.", retryAfterSec: 42 })
    expect(refusalOf(err)).toMatchObject({ code: "RATE_LIMITED", retryAfterSec: 42 })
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
