import { describe, expect, it } from "vitest"
import { createPersistedOwners } from "../src/owner-cache.js"

function memoryStorage() {
  const map = new Map<string, unknown>()
  let failGet = false
  return {
    setFailGet(value: boolean) {
      failGet = value
    },
    get: async (key: string) => {
      if (failGet) throw new Error("transient read failure")
      return map.get(key)
    },
    set: async (key: string, value: unknown) => {
      map.set(key, structuredClone(value))
    },
  }
}

function hostWith(credByAlias: Record<string, string | undefined>) {
  return {
    mcp: {
      list: async () => ({
        data: Object.keys(credByAlias).map((alias) => ({
          name: alias === "default" ? "plaud" : `plaud-${alias}`,
          integrationID: `int_${alias}`,
        })),
      }),
    },
    integration: {
      connection: {
        active: async (id: string) => {
          const alias = id.replace(/^int_/, "")
          const cred = credByAlias[alias]
          return cred === undefined ? undefined : { type: "credential", id: cred }
        },
      },
    },
  }
}

describe("createPersistedOwners", () => {
  it("returns persisted owner after restart only for matching credentialID and clears on revoke", async () => {
    const storage = memoryStorage()
    const owner = { id: "plaud:user_123", label: "alice@example.test" }

    const before = createPersistedOwners(storage, hostWith({ default: "cred_1" }))
    await before.remember("default", owner, await before.capture("default"))

    const sameCred = createPersistedOwners(storage, hostWith({ default: "cred_1" }))
    expect(await sameCred.get("default")).toEqual(owner)

    const swappedCred = createPersistedOwners(storage, hostWith({ default: "cred_2" }))
    expect(await swappedCred.get("default")).toBeUndefined()

    const noCred = createPersistedOwners(storage, hostWith({ default: undefined }))
    expect(await noCred.get("default")).toBeUndefined()

    await sameCred.remember("default", { id: "mailto:alice@example.test", label: "alice" }, await sameCred.capture("default"))
    expect(await sameCred.get("default")).toEqual(owner)

    await sameCred.clear("default")
    expect(await sameCred.get("default")).toBeUndefined()
  })

  it("refuses to persist an in-flight owner after a credential switch or revoke", async () => {
    const storage = memoryStorage()
    const creds: Record<string, string | undefined> = { work: "cred_alice" }
    const owners = createPersistedOwners(storage, hostWith(creds))

    const capturedAlice = await owners.capture("work")
    creds.work = "cred_bob"
    await owners.clear("work")
    await owners.remember("work", { id: "plaud:alice", label: "alice@example.test" }, capturedAlice)
    expect(await owners.get("work")).toBeUndefined()

    const capturedBob = await owners.capture("work")
    creds.work = "cred_carol"
    await owners.remember("work", { id: "plaud:bob", label: "bob@example.test" }, capturedBob)
    expect(await owners.get("work")).toBeUndefined()
  })

  it("preserves sibling aliases when storage.get fails transiently and ignores reserved keys", async () => {
    const storage = memoryStorage()
    const creds: Record<string, string | undefined> = { work: "cred_work", personal: "cred_personal" }
    const owners = createPersistedOwners(storage, hostWith(creds))

    await owners.remember("work", { id: "plaud:w1", label: "Work" }, await owners.capture("work"))
    await owners.remember("personal", { id: "plaud:p1", label: "Personal" }, await owners.capture("personal"))

    storage.setFailGet(true)
    await owners.remember("work", { id: "plaud:w2", label: "Work2" }, await owners.capture("work"))
    await owners.clear("work")
    storage.setFailGet(false)

    expect(await owners.get("work")).toEqual({ id: "plaud:w1", label: "Work" })
    expect(await owners.get("personal")).toEqual({ id: "plaud:p1", label: "Personal" })

    await owners.remember("__proto__", { id: "plaud:bad", label: "Bad" }, { credentialID: "cred_x", epoch: 0 })
    expect(await owners.get("__proto__")).toBeUndefined()
  })
})
