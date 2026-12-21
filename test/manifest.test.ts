/** The manifest and the handler table: one name, one declaration per callable, no stray key. */
import { readFileSync } from "node:fs"
import { checkManifest, methodAccounts } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { methodEntries } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, it } from "vitest"
import { handlersFor } from "../src/handlers/index.js"
import { manifest, packageName, version } from "../src/manifest.js"
import { runtimeFor } from "./support/handlers.js"

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Record<string, unknown> & { capabilities: unknown; devDependencies: Record<string, string> }

describe("the package", () => {
  it("is the org's plugin package at 0.0.7, with no runtime or peer dependency", () => {
    expect(packageName).toBe("@we-the-rebel-alliance/plaud-plugin")
    expect(version).toBe("0.0.7")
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

  it("pins the contract and OpenCode 2.6.4 as dev dependencies", () => {
    expect(pkg.devDependencies["@we-the-rebel-alliance/plugin-contract"]).toBe("git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta")
    for (const name of ["@opencode/plugin", "@opencode/sdk", "@opencode/client", "@opencode/core"]) expect(pkg.devDependencies[name]).toBe("2.6.4")
  })

  it("validates, and names the plugin, the namespace line and the host range", () => {
    expect(checkManifest(pkg.capabilities).ok).toBe(true)
    expect(manifest.plugin.name).toBe("plaud")
    expect(manifest.plugin.vendor).toEqual({ id: "plaud", name: "Plaud", domain: "plaud.ai" })
    expect(manifest.plugin.host).toEqual({ opencode: ">=2.5.1 <2.7.0", tested: ["2.6.4", "2.5.1"] })
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary).not.toMatch(/[\r\n]/)
  })
})

describe("the methods table", () => {
  it("matches the handler table exactly, with no handler for a pass-through MCP tool", () => {
    const entries = methodEntries(manifest, handlersFor(runtimeFor()))
    expect(entries.map((entry) => entry.name).sort()).toEqual(["accounts_list", "events_list", "export", "plan_export", "probe", "recent", "status"])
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

  it("takes an account on every method that reads one, and none on status and accounts_list", () => {
    for (const [method, item] of Object.entries(manifest.methods)) {
      expect(item.accounts, `${method} declares accounts explicitly`).toBeDefined()
      if (method === "status" || method === "accounts_list" || method.startsWith("mcp:")) continue
      expect(methodAccounts(item), method).toBe("optional")
    }
    expect(methodAccounts(manifest.methods["status"]!)).toBe("none")
    expect(methodAccounts(manifest.methods["accounts_list"]!)).toBe("none")
  })

  it("plans the export through a read and commits it through a non-read", () => {
    expect(manifest.methods["plan_export"]).toMatchObject({ class: "read", plans: true })
    expect(manifest.methods["export"]).toMatchObject({ class: "export", commits: "plan_export" })
    expect(manifest.actions).toHaveLength(1)
    expect(manifest.actions[0]).toMatchObject({ id: "plaud.export", effect: "local", preview: "plan_export", commit: "export" })
  })

  it("declares an action for every write-capable method, and titles every input property", () => {
    const writes = Object.entries(manifest.methods)
      .filter(([, method]) => method.class !== "read")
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
})
