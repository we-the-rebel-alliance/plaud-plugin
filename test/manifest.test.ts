/** The manifest and the handler table: one name, one declaration per callable, no stray key. */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { checkManifest, findSource, manifestHash, methodAccounts, readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { compileReadPolicySource, resolveReadPolicyParams, resolveSelection, sourcePolicyProblems } from "@we-the-rebel-alliance/plugin-contract/read-policy"
import { assertHost, methodEntries } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, it } from "vitest"
import { handlersFor } from "../src/handlers/index.js"
import { manifest, packageName, version } from "../src/manifest.js"
import { runtimeFor } from "./support/handlers.js"

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Record<string, unknown> & { capabilities: unknown; devDependencies: Record<string, string> }

describe("the package", () => {
  it("is the org's plugin package at 0.0.0-beta, with no runtime or peer dependency", () => {
    expect(packageName).toBe("@we-the-rebel-alliance/plaud-plugin")
    expect(version).toBe("0.0.0-beta.5")
    expect(pkg).not.toHaveProperty("dependencies")
    expect(pkg).not.toHaveProperty("peerDependencies")
    // The org publishes no package to npm (decision 0034): the Release is the publication.
    expect(pkg["private"]).toBe(true)
    // Only the package's own keys: the manifest is capabilities, and a legacy key is refused by the validator. The
    // `overrides` entry is npm's, and `test/unit/dependencies.test.ts` holds it to cross-spawn's advisory floor.
    expect(Object.keys(pkg).sort()).toEqual(
      ["bugs", "capabilities", "description", "devDependencies", "engines", "exports", "files", "homepage", "keywords", "license", "name", "overrides", "private", "repository", "scripts", "type", "version"].sort(),
    )
    expect(Object.keys(pkg).filter((key) => /^(pre|post)?(install|prepare|pack|publish)/.test(key))).toEqual([])
  })

  it("pins the contract and OpenCode 2.6.7 as dev dependencies", () => {
    expect(pkg.devDependencies["@we-the-rebel-alliance/plugin-contract"]).toBe("git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta.5")
    for (const name of ["@opencode/plugin", "@opencode/sdk", "@opencode/client", "@opencode/core"]) expect(pkg.devDependencies[name]).toBe("2.6.7")
  })

  it("validates as capabilities version 2, and names the plugin, the namespace line and the exact host", () => {
    expect(checkManifest(pkg.capabilities).ok).toBe(true)
    expect(manifest.version).toBe(2)
    expect(manifest.plugin.name).toBe("plaud")
    expect(manifest.plugin.vendor).toEqual({ id: "plaud", name: "Plaud", domain: "plaud.ai" })
    expect(manifest.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary).not.toMatch(/[\r\n]/)
  })
})

describe("the methods table", () => {
  it("matches the handler table exactly, with no handler for a pass-through MCP tool", () => {
    const entries = methodEntries(manifest, handlersFor(runtimeFor()))
    expect(entries.map((entry) => entry.name).sort()).toEqual(["accounts_add", "accounts_list", "accounts_remove", "events_list", "export", "plan_export", "probe", "recent", "status"])
    for (const name of Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:"))) {
      expect(handlersFor(runtimeFor())).not.toHaveProperty(name)
    }
  })

  it("declares Plaud's five tools as pass-through reads", () => {
    expect(Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:")).sort()).toEqual([
      "mcp:get_current_user",
      "mcp:get_file",
      "mcp:get_note",
      "mcp:get_transcript",
      "mcp:list_files",
    ])
    for (const method of Object.keys(manifest.methods).filter((name) => name.startsWith("mcp:"))) {
      expect(manifest.methods[method]!.class).toBe("read")
      expect(manifest.methods[method]!.accounts).toBe("none")
    }
  })

  it("takes an account on every method that reads one, and none on status and account-management methods", () => {
    const accountFree = new Set(["status", "accounts_list", "accounts_add", "accounts_remove"])
    for (const [method, item] of Object.entries(manifest.methods)) {
      expect(item.accounts, `${method} declares accounts explicitly`).toBeDefined()
      if (accountFree.has(method) || method.startsWith("mcp:")) continue
      expect(methodAccounts(item), method).toBe("optional")
    }
    for (const method of accountFree) expect(methodAccounts(manifest.methods[method]!), method).toBe("none")
  })

  it("plans the export through a read and commits it through a confirmation-sensitive non-read", () => {
    expect(manifest.methods["plan_export"]).toMatchObject({ class: "read", plans: true })
    expect(manifest.methods["export"]).toMatchObject({ class: "export", effect: "ask", commits: "plan_export" })
    expect(manifest.actions).toHaveLength(1)
    expect(manifest.actions[0]).toMatchObject({
      id: "plaud.export",
      title: "Export recording",
      description: expect.any(String),
      reversible: false,
      effects: ["local"],
      preview: "plan_export",
      commit: "export",
    })
    expect(manifest.actions[0]).not.toHaveProperty("effect")
    expect(manifest.actions[0]).not.toHaveProperty("undo")
    expect(manifest.actions[0]).toMatchObject({
      appliesTo: {
        sources: ["plaud.recordings", "plaud.recent"],
        events: [{ kind: "meeting", input: { recordingId: "ids.recordingId", account: "account" } }],
      },
    })
    for (const [name, method] of Object.entries(manifest.methods)) {
      if (name === "accounts_add" || name === "accounts_remove") continue
      expect(["send", "share", "delete", "admin"]).not.toContain(method.class)
    }
  })

  it("declares an action for every provider write-capable method, asks on local dynamic-account admin methods, and titles every input property", () => {
    const localAccountAdmin = new Set(["accounts_add", "accounts_remove"])
    for (const method of localAccountAdmin) {
      expect(manifest.methods[method]).toMatchObject({ class: "admin", accounts: "none", effect: "ask" })
    }
    const writes = Object.entries(manifest.methods)
      .filter(([name, method]) => method.class !== "read" && !localAccountAdmin.has(name))
      .map(([method]) => method)
      .sort()
    expect(manifest.actions.map((action) => action.commit).sort()).toEqual(writes)
    for (const action of manifest.actions) {
      const properties = (action.input as { readonly properties?: Record<string, Record<string, unknown>> }).properties ?? {}
      expect(Object.keys(properties), `${action.id} declares its input`).not.toEqual([])
      for (const [name, property] of Object.entries(properties)) {
        expect(property["title"], `${action.id}.${name} has a title`).toBeTypeOf("string")
        expect(String(property["title"]).trim(), `${action.id}.${name} names its title`).not.toBe("")
      }
    }
  })

  it("starts on an untested host and refuses only a missing required API, naming it", () => {
    const context = {
      app: { version: "2.7.0" },
      agent: { list() {}, transform() {}, get() {} },
      tool: { transform() {} },
      session: { get() {} },
      permission: { assert() {}, hook() {} },
      rpc: { register() {} },
    }
    expect(assertHost(context, manifest)).toMatchObject({
      version: "2.7.0",
      range: "2.6.7",
      tested: false,
      note: "OpenCode 2.7.0 is untested with plaud; supported target 2.6.7, tested releases: none.",
    })
    expect(() => assertHost({ ...context, permission: {} }, manifest)).toThrow(/ctx\.permission\.assert, ctx\.permission\.hook/)
  })

  it("declares no bus event, because Plaud has no write and the export is local", () => {
    expect(manifest.events).toEqual({})
  })
})

describe("the sources", () => {
  it("declares the recordings events source and the recent snapshot, both read by a read", () => {
    expect(manifest.sources.map((source) => [source.id, source.kind, source.method])).toEqual([
      ["plaud.recordings", "events", "events_list"],
      ["plaud.recent", "snapshot", "recent"],
    ])
    for (const source of manifest.sources) expect(manifest.methods[source.method]!.class).toBe("read")
  })

  it("keeps every source's operations inside its method's", () => {
    for (const source of manifest.sources) {
      const operations = manifest.methods[source.method]!.operations ?? []
      for (const operation of source.operations ?? []) expect(operations).toContain(operation)
    }
  })

  it("classifies every recording source as personal and meeting-only, with no advertised push signal", () => {
    for (const source of manifest.sources) {
      expect(source.category).toBe("meeting")
      expect(source.private).toBe(true)
      expect(source.operations).toEqual(source.id === "plaud.recordings" ? ["get_current_user", "list_files"] : ["list_files"])
      expect(source.maxBytes).toBe(262_144)
      expect(source.signals).toBeUndefined()
    }
  })

  it("declares whole-source feeds without filters, and the recent snapshot's one bounded authority-bound param", () => {
    const [recordings, recent] = manifest.sources
    expect(recordings).not.toHaveProperty("scope")
    expect(recordings).not.toHaveProperty("params")
    expect(recent).toMatchObject({
      kind: "snapshot",
      output: "list",
      params: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          default: 8,
          describe: "How many recordings, newest first; 8 by default.",
          binding: { kind: "authority", capability: "plaud.recent.limit" },
        },
      },
    })
    expect(recent).not.toHaveProperty("scope")
  })

  it("keeps the recent handler input schema aligned with the declared param bounds and default", () => {
    const handler = handlersFor(runtimeFor())["recent"]!
    const input = handler.input as { readonly properties?: Record<string, unknown> }
    expect(input.properties?.["limit"]).toEqual({
      type: "integer",
      minimum: 1,
      maximum: 20,
      default: 8,
      description: "How many recordings, newest first; 8 by default.",
    })
  })

  it("compiles both sources from the installed manifest without widening selectors", () => {
    const installed = readInstalledManifest(fileURLToPath(new URL("../", import.meta.url)), { version })
    expect(installed.ok).toBe(true)
    if (!installed.ok) return
    expect(installed.value.manifest).toEqual(manifest)
    expect(installed.value.hash).toBe(manifestHash(manifest))
    for (const id of ["plaud.recordings", "plaud.recent"]) {
      const source = findSource(installed.value.manifest, id)!
      expect(source).not.toHaveProperty("scope")
      const compiled = compileReadPolicySource(source)
      expect(compiled.ok, compiled.ok ? "" : compiled.failure.message).toBe(true)
      if (!compiled.ok) continue
      expect(compiled.value.scope).toBeUndefined()
      expect(sourcePolicyProblems(compiled.value)).toEqual([])
    }
    const recent = compileReadPolicySource(findSource(installed.value.manifest, "plaud.recent")!)
    expect(recent.ok).toBe(true)
    if (recent.ok) {
      expect(recent.value.params).toEqual({
        limit: {
          schema: { type: "integer", minimum: 1, maximum: 20, default: 8 },
          describe: "How many recordings, newest first; 8 by default.",
          default: 8,
          binding: { kind: "authority", capability: "plaud.recent.limit" },
        },
      })
    }
    const recordings = compileReadPolicySource(findSource(installed.value.manifest, "plaud.recordings")!)
    expect(recordings.ok).toBe(true)
    if (recordings.ok) {
      expect(recordings.value.params).toBeUndefined()
      expect(recordings.value.input).toEqual({ source: "recordings" })
    }
  })

  it("accepts only whole-source selections and refuses missing, narrower or changed grants", () => {
    for (const id of ["plaud.recordings", "plaud.recent"]) {
      const compiled = compileReadPolicySource(findSource(manifest, id)!)
      expect(compiled.ok).toBe(true)
      if (!compiled.ok) continue
      expect(compiled.value.scope).toBeUndefined()
      expect(resolveSelection(compiled.value.scope, { kind: "whole" }, undefined)).toEqual({ ok: true, value: { kind: "whole" } })
      expect(resolveSelection(compiled.value.scope, { kind: "whole" }, { kind: "whole" })).toEqual({ ok: true, value: { kind: "whole" } })
      const refusals: readonly [unknown, unknown, string][] = [
        [undefined, undefined, "SCHEMA_VIOLATION"],
        [{ kind: "restricted", values: { recordings: ["r-1"] } }, undefined, "PERMISSION_DENIED"],
        [{ kind: "restricted", values: {} }, undefined, "SCHEMA_VIOLATION"],
        [{ kind: "whole" }, { kind: "restricted", values: { recordings: ["r-1"] } }, "PERMISSION_DENIED"],
        [{ kind: "whole" }, { kind: "restricted", values: {} }, "SCHEMA_VIOLATION"],
        [{ kind: "whole" }, "whole", "SCHEMA_VIOLATION"],
      ]
      for (const [grant, requested, code] of refusals) {
        const result = resolveSelection(compiled.value.scope, grant, requested)
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.failure.code).toBe(code)
      }
    }
  })

  it("requires this source's host capability for the recent limit, including its default, and bounds every value", () => {
    const compiled = compileReadPolicySource(findSource(manifest, "plaud.recent")!)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const whole = { kind: "whole" } as const
    const context = { now: new Date("2026-11-20T00:00:00.000Z"), timeZone: "UTC" }
    const cases: readonly [unknown, number][] = [
      [undefined, 8],
      [{}, 8],
      [{ limit: 1 }, 1],
      [{ limit: 8 }, 8],
      [{ limit: 20 }, 20],
    ]
    for (const [requested, limit] of cases) {
      expect(resolveReadPolicyParams(compiled.value, whole, requested, context, ["plaud.recent.limit"], { limit })).toEqual({ ok: true, value: { limit } })
      for (const authorities of [[], ["plaud.recent.other"]]) {
        const refused = resolveReadPolicyParams(compiled.value, whole, requested, context, authorities, { limit })
        expect(refused.ok).toBe(false)
        if (!refused.ok) expect(refused.failure.code).toBe("PERMISSION_DENIED")
      }
      const missing = resolveReadPolicyParams(compiled.value, whole, requested, context, ["plaud.recent.limit"], {})
      expect(missing.ok).toBe(false)
      if (!missing.ok) expect(missing.failure.code).toBe("PERMISSION_DENIED")
      const mismatched = resolveReadPolicyParams(compiled.value, whole, requested, context, ["plaud.recent.limit"], { limit: limit === 8 ? 9 : 8 })
      expect(mismatched.ok).toBe(false)
      if (!mismatched.ok) expect(mismatched.failure.code).toBe("PERMISSION_DENIED")
    }
    for (const requested of [{ limit: 0 }, { limit: 21 }, { limit: 1.5 }, { limit: "3" }, { limit: null }, { limit: true }, { limit: Number.NaN }, { extra: true }, { limit: 8, scope: { labels: ["x"] } }]) {
      const refused = resolveReadPolicyParams(compiled.value, whole, requested, context, ["plaud.recent.limit"], { limit: 8 })
      expect(refused.ok).toBe(false)
      if (!refused.ok) expect(refused.failure.code).toBe("SCHEMA_VIOLATION")
    }
    const recordings = compileReadPolicySource(findSource(manifest, "plaud.recordings")!)
    expect(recordings.ok).toBe(true)
    if (!recordings.ok) return
    expect(resolveReadPolicyParams(recordings.value, whole, undefined, context, [])).toEqual({ ok: true, value: {} })
    const refused = resolveReadPolicyParams(recordings.value, whole, { limit: 8 }, context, [])
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.failure.code).toBe("SCHEMA_VIOLATION")
  })

  it("declares options.oauth using OAUTH_CLIENT_OPTIONS_SCHEMA without client secrets or ports", () => {
    const properties = (manifest.options as { readonly properties?: Record<string, unknown> }).properties ?? {}
    expect(properties["oauth"]).toEqual({
      type: "object",
      additionalProperties: false,
      properties: {
        clientId: {
          type: "string",
          minLength: 1,
          format: "uri",
          description: "HTTPS Client ID Metadata Document URL (<app>/oauth/client.json). Omit for dynamic registration.",
        },
        redirectUri: {
          type: "string",
          minLength: 1,
          format: "uri",
          description: "HTTPS redirect URI (<app>/connected) with no explicit port.",
        },
      },
      required: ["redirectUri"],
    })
  })

  it("refuses a recent param without a truthful binding, or with one that widens scope or misuses trusted", () => {
    const capabilities = (): unknown => JSON.parse(JSON.stringify(pkg.capabilities))
    const limitSpec = (value: unknown): Record<string, unknown> => {
      const sources = (value as { readonly sources: readonly { readonly id: string; readonly params?: Record<string, Record<string, unknown>> }[] }).sources
      return sources.find((source) => source.id === "plaud.recent")!.params!["limit"]!
    }
    const missing = capabilities()
    delete limitSpec(missing)["binding"]
    expect(checkManifest(missing).ok).toBe(false)
    const undeclaredScope = capabilities()
    limitSpec(undeclaredScope)["binding"] = { kind: "scope", key: "labels" }
    expect(checkManifest(undeclaredScope).ok).toBe(false)
    const trusted = capabilities()
    limitSpec(trusted)["binding"] = { kind: "trusted" }
    expect(checkManifest(trusted).ok).toBe(false)
    const conflict = capabilities()
    limitSpec(conflict)["relative"] = true
    expect(checkManifest(conflict).ok).toBe(false)
  })
})
