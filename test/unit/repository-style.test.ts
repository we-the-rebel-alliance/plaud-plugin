/**
 * The repository style, as `how-we-work/repository-style.md` states it: the README's sections, the docs site and its
 * jobs, and no legacy word in prose. `scripts/repository-check` checks the same rules from outside; this test keeps them
 * true between runs, so a pull request that breaks one fails the repository's own gate.
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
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

/** A workflow's step scripts, in order across its jobs. */
function stepScripts(path: string): string[] {
  const workflow = parseYaml(read(path)) as { readonly jobs?: Record<string, Job> }
  return Object.values(workflow.jobs ?? {}).flatMap((job) => (job.steps ?? []).map((step) => step.run ?? ""))
}

/** The first step script and trimmed line that match a pattern, with the script's place in the workflow. */
function findLine(path: string, pattern: RegExp): { readonly at: number; readonly line: string } | undefined {
  const scripts = stepScripts(path)
  for (const [at, script] of scripts.entries()) {
    for (const line of script.split("\n")) {
      if (pattern.test(line.trim())) return { at, line: line.trim() }
    }
  }
  return undefined
}

describe("CI", () => {
  const workflow = parseYaml(read(".github/workflows/ci.yml")) as { readonly jobs?: Record<string, Job> }
  const jobs = workflow.jobs ?? {}

  test("runs the gate and builds the site strictly on boxd-public", () => {
    expect(jobs["check"]?.["runs-on"]).toBe("boxd-public")
    expect(jobs["check"]?.steps?.some((step) => step.run?.includes("npm run check"))).toBe(true)
    expect(jobs["docs"]?.["runs-on"]).toBe("boxd-public")
    expect(jobs["docs"]?.steps?.some((step) => step.run?.includes("mkdocs build --strict"))).toBe(true)
  })

  test("makes the required ci check fail closed", () => {
    const ci = jobs["ci"]
    const needs = typeof ci?.needs === "string" ? [ci.needs] : (ci?.needs ?? [])
    const gate = (ci?.steps ?? []).map((step) => step.run ?? "").join("\n")
    // A skipped required check reports a pass, so `ci` runs whatever happened and tests both results itself.
    expect(ci?.if).toBe("always()")
    expect([...needs].sort()).toEqual(["check", "docs"])
    expect(gate).toContain('test "${{ needs.check.result }}" = "success"')
    expect(gate).toContain('test "${{ needs.docs.result }}" = "success"')
  })

  test("publishes the site from a push to master, and only then", () => {
    const workflow = parseYaml(read(".github/workflows/docs.yml")) as {
      readonly on?: { readonly push?: { readonly branches?: readonly string[] } }
      readonly permissions?: Record<string, string>
      readonly jobs?: Record<string, Job>
    }
    expect(workflow.on?.push?.branches).toContain("master")
    expect(workflow.permissions?.["pages"]).toBe("write")
    expect(workflow.jobs?.["build"]?.["runs-on"]).toBe("boxd-public")
    expect(workflow.jobs?.["deploy"]?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/master'")
  })
})

describe("the release workflow", () => {
  // A person downloads the Release's files into one folder and runs `sha256sum -c SHA256SUMS` there, so each line must
  // name a file beside the sums, never `release/<file>`.
  test("the Release's SHA256SUMS names bare files, so sha256sum -c passes on a download", () => {
    const write = findLine(".github/workflows/release.yml", /sha256sum\b.*> .*SHA256SUMS\)?$/)
    if (write === undefined) throw new Error("release.yml writes no SHA256SUMS")
    expect(write.line, "release.yml writes SHA256SUMS with a folder in each name").toBe("(cd release && sha256sum ./*.tgz ./conformance.json > SHA256SUMS)")
    const check = findLine(".github/workflows/release.yml", /sha256sum -c SHA256SUMS\)?$/)
    if (check === undefined) throw new Error("release.yml does not check SHA256SUMS")
    expect(check.line, "release.yml checks SHA256SUMS somewhere else").toBe("(cd release && sha256sum -c SHA256SUMS)")
    expect(check.at, "release.yml checks SHA256SUMS before it writes them").toBeGreaterThan(write.at)

    const directory = mkdtempSync(join(tmpdir(), "release-sums-"))
    const download = mkdtempSync(join(tmpdir(), "release-download-"))
    try {
      mkdirSync(join(directory, "release"))
      writeFileSync(join(directory, "release", "example-0.0.0.tgz"), "the tarball")
      writeFileSync(join(directory, "release", "conformance.json"), "{}\n")
      execFileSync("bash", ["-c", `set -euo pipefail\n${write.line}\n${check.line}`], { cwd: directory, stdio: "pipe" })
      const sums = readFileSync(join(directory, "release", "SHA256SUMS"), "utf8").trim().split("\n")
      expect(sums.length, "SHA256SUMS does not name both release files").toBe(2)
      for (const line of sums) {
        const name = line.split(/\s+/).slice(1).join(" ")
        expect(name, `SHA256SUMS names ${name}, not a file beside it`).toMatch(/^\.\/[^/]+$/)
      }
      for (const file of ["example-0.0.0.tgz", "conformance.json", "SHA256SUMS"]) {
        copyFileSync(join(directory, "release", file), join(download, file))
      }
      execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: download, stdio: "pipe" })
    } finally {
      rmSync(directory, { recursive: true, force: true })
      rmSync(download, { recursive: true, force: true })
    }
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
