/**
 * The repository style, as `how-we-work/repository-style.md` states it: the README's sections, the docs site and its
 * jobs, and no legacy word in prose. `scripts/repository-check` checks the same rules from outside; this test keeps them
 * true between runs, so a pull request that breaks one fails the repository's own gate.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { parse as parseYaml } from "yaml"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8")
const exists = (path: string): boolean => existsSync(join(ROOT, path))

const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"] as const

/** The contract's five lines, in the order the standard states them. */
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"] as const

/** The standard's legacy words, in prose: a fenced block, a comment and inline code are removed first. */
const APP = ["Jel", "ly"].join("")
const LEGACY: readonly { readonly what: string; readonly pattern: RegExp }[] = [
  { what: "an old repository path", pattern: /(?<!@)\bjoe-broadhead\/(?:opencode-[a-z0-9-]+|messaging|heyjelly-deploy|[a-z0-9-]+-plugin)\b/ },
  { what: "an old package name", pattern: /(?<![\w/@])opencode-mem(?:ory)?\b/ },
  { what: "a package name outside code", pattern: /@joe-broadhead\/[a-z0-9-]+/ },
  { what: "the app's old name", pattern: new RegExp(`\\bhey[\\s-]*${APP}\\b`, "i") },
  { what: "the app's old name, capitalised", pattern: new RegExp(`\\b${APP}\\b`) },
  { what: "the messaging product's old name", pattern: /\bParley\b/ },
  { what: "the memory product's old name", pattern: /\bMneme\b/ },
  { what: "an old artifacts name", pattern: new RegExp(`\\b${["to", "qan artifacts"].join("")}\\b`, "i") },
  { what: "history", pattern: /\b(?:split from|formerly|moved from|renamed from)\b/i }
]

/** The prose of a file: code blocks, HTML comments and inline code say nothing about a legacy word. */
function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/`[^`\n]*`/g, "")
}

/** Every Markdown file below a directory, relative to the repository root. */
function markdownFiles(directory: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) found.push(...markdownFiles(path))
    else if (entry.name.endsWith(".md")) found.push(path)
  }
  return found
}

/** The file that a relative link in the README names, or nothing when it leaves the repository. */
function localTarget(target: string): string | undefined {
  if (target.startsWith("http://") || target.startsWith("https://") || target.startsWith("mailto:") || target.startsWith("#")) return undefined
  const path = target.split("#")[0]?.split("?")[0] ?? ""
  return path === "" ? undefined : path
}

describe("the README", () => {
  const readme = read("README.md")
  const text = prose(readme)

  test("has a title that is the product, not the package", () => {
    const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? ""
    expect(title).toBe("Plaud plugin for OpenCode")
  })

  test("has the standard's sections, in the standard's order", () => {
    const heads = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => (match[1] ?? "").trim().toLowerCase())
    const at = SECTIONS.map((section) => heads.findIndex((head) => head.startsWith(section.toLowerCase())))
    expect(at.filter((index) => index < 0)).toEqual([])
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  test("has the contract's five lines, in order, each with a statement", () => {
    const section = /^##\s+Contract\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text)?.[1] ?? ""
    const at = CONTRACT.map((label) => section.indexOf(`**${label}:**`))
    expect(at.filter((index) => index < 0)).toEqual([])
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    const statements = CONTRACT.map((label) => new RegExp(`^- \\*\\*${label}:\\*\\* (.+)$`, "m").exec(section)?.[1]?.trim() ?? "")
    expect(statements.every((statement) => statement !== "")).toBe(true)
  })

  test("names every relative link, and each one resolves", () => {
    const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
      .map((match) => match[1] ?? "")
      .map(localTarget)
      .filter((target): target is string => target !== undefined)
    expect(links.length).toBeGreaterThan(0)
    expect(links.filter((target) => !exists(target))).toEqual([])
  })

  test("installs a release, never a branch", () => {
    expect(readme).toContain("opencode plugin add github:we-the-rebel-alliance/plaud-plugin#v0.0.2")
    expect(readme).not.toContain("plaud-plugin#master")
  })
})

describe("the docs site", () => {
  test("has the four sections and every page in the nav", () => {
    for (const directory of ["docs/getting-started", "docs/guides", "docs/reference", "docs/development"]) {
      expect(markdownFiles(directory), `${directory} holds a page`).not.toEqual([])
    }
    const nav = [...read("mkdocs.yml").matchAll(/: ([a-z0-9/-]+\.md)$/gm)].map((match) => `docs/${match[1]}`)
    expect(nav.length).toBeGreaterThan(0)
    expect(nav.filter((page) => !exists(page))).toEqual([])
    expect(exists("docs/index.md")).toBe(true)
  })

  test("says the contract in full, under Reference", () => {
    const page = "docs/reference/contract.md"
    expect(exists(page)).toBe(true)
    expect(read("mkdocs.yml")).toContain("Contract: reference/contract.md")
    const at = CONTRACT.map((label) => read(page).indexOf(`**${label}:**`))
    expect(at.filter((index) => index < 0)).toEqual([])
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  test("is Material on the standard's theme, with its own nav", () => {
    const config = read("mkdocs.yml")
    expect(config).toContain("name: material")
    expect(config).toContain("site_name: plaud-plugin")
    expect(config).toContain("repo_url: https://github.com/we-the-rebel-alliance/plaud-plugin")
    for (const section of ["Getting started:", "Guides:", "Reference:", "Development:"]) expect(config).toContain(section)
    for (const asset of ["docs/stylesheets/extra.css", "docs/javascripts/mermaid-init.js"]) expect(exists(asset), `${asset} exists`).toBe(true)
  })

  test("pins every requirement with ==", () => {
    const requirements = read("docs/requirements.txt")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
    expect(requirements).not.toEqual([])
    expect(requirements.filter((line) => !line.includes("=="))).toEqual([])
  })
})

interface Job {
  readonly needs?: string | readonly string[]
  readonly "runs-on"?: string
  readonly if?: string
  readonly steps?: readonly { readonly run?: string }[]
}

/** A job that calls a reusable workflow: no steps of its own, and the inputs under `with`. */
interface CallerJob extends Job {
  readonly uses?: string
  readonly with?: Record<string, unknown>
  readonly permissions?: Record<string, string>
}

/** The org's reusable workflow, at the commit this repository reviewed. */
function reusable(name: string): string {
  return `we-the-rebel-alliance/.github/.github/workflows/${name}@494b0603415be54b4028b4c33e4f64b1a3d98266`
}

describe("CI", () => {
  const workflow = parseYaml(read(".github/workflows/ci.yml")) as {
    readonly on?: Record<string, unknown>
    readonly concurrency?: Record<string, unknown>
    readonly jobs?: Record<string, CallerJob>
  }
  const jobs = workflow.jobs ?? {}

  test("calls the org's plugin CI on boxd-public, on a pull request, master and the merge queue", () => {
    expect(jobs["plugin"]?.uses).toBe(reusable("reusable-plugin-ci.yml"))
    expect(jobs["plugin"]?.with).toEqual({ runner: "boxd-public", install: true })
    expect(jobs["plugin"]?.steps).toBeUndefined()
    expect(Object.keys(workflow.on ?? {}).sort()).toEqual(["merge_group", "pull_request", "push"])
    expect(workflow.concurrency?.["group"]).toBe("ci-${{ github.workflow }}-${{ github.ref }}")
    expect(workflow.concurrency?.["cancel-in-progress"]).toBe("${{ github.ref != 'refs/heads/master' }}")
  })

  test("fits the reusable check: lint, and one `npm test` that runs every project", () => {
    const pkg = JSON.parse(read("package.json")) as { readonly scripts?: Record<string, string>; readonly devDependencies?: Record<string, string> }
    expect(pkg.scripts?.lint).toBe("biome check .")
    expect(pkg.devDependencies?.["@biomejs/biome"]).toBe("2.6.9")
    expect(exists("biome.json")).toBe(true)
    // The reusable `check` runs `npm test` once and nothing else for the tests, so `npm test` runs every project,
    // including the host and pack suites, rather than the unit project alone.
    expect(pkg.scripts?.test).toBe("vitest run")
    const config = read("vitest.config.ts")
    for (const project of ["unit", "host", "pack"]) expect(config, `vitest.config.ts declares ${project}`).toContain(`name: "${project}"`)
    expect(pkg.scripts?.typecheck).toBeDefined()
    expect(pkg.scripts?.bundle).toBeDefined()
  })

  test("makes the required ci check fail closed", () => {
    const ci = jobs["ci"]
    const needs = typeof ci?.needs === "string" ? [ci.needs] : (ci?.needs ?? [])
    const gate = (ci?.steps ?? []).map((step) => step.run ?? "").join("\n")
    // A called workflow reports its checks as `<caller> / <callee>`, so the required check named exactly `ci` is this
    // job. A skipped required check reports a pass, so it runs whatever happened and tests the result itself.
    expect(ci?.if).toBe("always()")
    expect([...needs]).toEqual(["plugin"])
    expect(ci?.["runs-on"]).toBe("boxd-public")
    expect(gate).toContain('test "${{ needs.plugin.result }}" = "success"')
  })

  test("publishes the site from a push to master, and only then", () => {
    const workflow = parseYaml(read(".github/workflows/docs.yml")) as {
      readonly on?: { readonly push?: { readonly branches?: readonly string[] } }
      readonly jobs?: Record<string, CallerJob>
    }
    expect(workflow.on?.push?.branches).toContain("master")
    const pages = workflow.jobs?.["pages"]
    // The called deploy job carries the condition, so a manual run on another branch builds and stops.
    expect(pages?.uses).toBe(reusable("reusable-docs-publish.yml"))
    expect(pages?.with).toEqual({ runner: "boxd-public" })
    // A job-level `permissions` block zeroes every scope it does not name, and the called workflow checks the
    // repository out, so `contents: read` is granted here or GitHub refuses the run.
    expect(pages?.permissions).toEqual({ contents: "read", pages: "write", "id-token": "write" })
  })
})

describe("the release workflow", () => {
  test("calls the org's plugin release from a v* tag, with contents: write on the calling job", () => {
    const workflow = parseYaml(read(".github/workflows/release.yml")) as {
      readonly on?: { readonly push?: { readonly tags?: readonly string[] } }
      readonly permissions?: Record<string, string>
      readonly jobs?: Record<string, CallerJob>
    }
    expect(workflow.on?.push?.tags).toContain("v*")
    // The reusable publishes the Release from the committed dist/ and writes bare-filename SHA256SUMS. A tag goes on a
    // master commit whose `ci` passed; the caller grants the one write the Release needs and nothing else.
    const release = workflow.jobs?.["release"]
    expect(release?.uses).toBe(reusable("reusable-plugin-release.yml"))
    expect(release?.with).toEqual({ runner: "boxd-public" })
    expect(release?.permissions?.["contents"]).toBe("write")
    expect(workflow.permissions?.["contents"]).toBe("read")
  })
})

describe("the legacy words", () => {
  const metadata = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "package.json"].filter(exists)
  const docs = markdownFiles("docs").filter((path) => !/^docs\/(?:decisions|adr|adrs)\//.test(path))

  test("appear in no README, docs page or metadata file", () => {
    const hits: string[] = []
    for (const path of [...metadata, ...docs]) {
      const lines = prose(read(path)).split(/\r?\n/)
      for (const { what, pattern } of LEGACY) {
        const at = lines.findIndex((line) => pattern.test(line))
        if (at >= 0) hits.push(`${path}:${at + 1}: ${what}`)
      }
    }
    expect(hits).toEqual([])
  })

  test("and neither does an issue, decision or pull request number in the README", () => {
    const lines = prose(read("README.md")).split(/\r?\n/)
    const hits = lines.flatMap((line, index) => (/#\d+/.test(line) || /\bD\d{3,4}\b/.test(line) ? [`README.md:${index + 1}`] : []))
    expect(hits).toEqual([])
  })
})
