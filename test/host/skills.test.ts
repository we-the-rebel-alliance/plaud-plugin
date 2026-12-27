/**
 * The real OpenCode 2.6.7 host keeps skills quiet while no Plaud account is connected, and registers every
 * `skills/<name>/SKILL.md` with its YAML description once a Plaud MCP server connects.
 *
 * The host runs on an empty temp project: OpenCode discovers `<project>/skills/` itself, so a repository-root project
 * would let the test pass without `registerSkills`. The skills must come from the plugin's transform alone.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { OpenCode } from "@opencode/sdk"
import type { Plugin } from "@opencode/plugin"
import { load, resolve } from "@opencode/plugin/host"
import { waitForActivation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { parse as parseYaml } from "yaml"
import { describe, expect, it } from "vitest"
import { startHost } from "./harness.js"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** The real host's domains this test reads. */
interface Host {
  readonly sessions: {
    create(input: Record<string, unknown>): Promise<{ readonly id: string }>
    prompt(input: Record<string, unknown>): Promise<unknown>
  }
  readonly plugin: {
    list(input: Record<string, unknown>): Promise<{ readonly data: readonly { readonly id?: string }[] }>
  }
  readonly skill: {
    list(input: Record<string, unknown>): Promise<{
      readonly data: readonly { readonly id: string; readonly name: string; readonly description?: string; readonly path: string; readonly content: string }[]
    }>
  }
  close(): Promise<void>
}

describe("skills on the real host", () => {
  const ids = readdirSync(join(root, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  it("keeps plugin skills unregistered when no Plaud account is connected", async () => {
    const entry = resolve({ directory: root }).server
    expect(entry).toBeDefined()
    const module = (await load(entry!)) as { readonly default?: Plugin.Plugin }
    const definition = module.default
    expect(definition).toBeDefined()

    const project = mkdtempSync(join(tmpdir(), "plaud-skill-quiet-"))
    try {
      const host = (await OpenCode.create({
        plugins: [definition!],
        config: { directory: project },
        app: { name: "opencode", version: "2.6.7" },
        log: { level: "error", emit: () => undefined },
      })) as unknown as Host
      try {
        const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
        await host.sessions.prompt({ sessionID: session.id, text: "activate plugin without connecting", delivery: "queue" }).catch(() => undefined)
        await waitForActivation({
          isActive: async () => {
            const list = await host.plugin.list({ location: { directory: project } }).catch(() => undefined)
            return list?.data.some((entry) => entry.id === definition!.id) ?? false
          },
          timeoutMs: 20_000,
        })
        const answer = await host.skill.list({ location: { directory: project } })
        for (const id of ids) {
          expect(answer.data.find((candidate) => candidate.id === id), `disconnected plugin must not register ${id}`).toBeUndefined()
        }
      } finally {
        await host.close()
      }
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  }, 60_000)

  it("registers every skills/<name>/SKILL.md with its YAML description once connected", async () => {
    expect(ids.length).toBeGreaterThan(0)
    const host = await startHost({
      options: { accounts: { default: {} }, access: "all" },
      config: { permissions: [{ action: "external_directory", resource: "*", effect: "allow" }] },
    })
    try {
      await host.until("the plugin MCP server connects", async () => {
        const listed = (await host.opencode.mcp.list({ location: host.location })).data
        return listed.some((server) => server.name === "plaud" && server.status.status === "connected") ? true : undefined
      })
      const answer = await host.until("the plugin skills register", async () => {
        const listed = await (host.opencode as unknown as Host).skill.list({ location: host.location })
        return ids.every((id) => listed.data.some((candidate) => candidate.id === id)) ? listed : undefined
      })
      for (const id of ids) {
        const skill = answer.data.find((candidate) => candidate.id === id)
        expect(skill, `the host did not register the ${id} skill`).toBeDefined()
        expect(skill!.name).toBe(id)
        expect(skill!.path).toBe(join(root, "skills", id, "SKILL.md"))
        expect(skill!.content.trim().length).toBeGreaterThan(0)
        const text = readFileSync(skill!.path, "utf8")
        const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
        expect(frontmatter, `the ${id} skill has no frontmatter`).not.toBeNull()
        const parsed = parseYaml(frontmatter![1] ?? "") as { readonly description?: unknown }
        expect(typeof parsed.description, `the ${id} skill has no YAML description`).toBe("string")
        const expected = parsed.description as string
        expect(expected.trim(), `the ${id} skill has an empty description`).not.toBe("")
        for (const marker of [">", "|", ">-", "|-", ">+", "|+"]) expect(expected.trim(), `the ${id} skill registers the block marker ${marker}`).not.toBe(marker)
        expect(skill!.description, `the ${id} skill description is not the YAML text`).toBe(expected)
        expect(skill!.description!.length).toBeLessThanOrEqual(300)
      }
    } finally {
      await host.close()
    }
  }, 60_000)
})
