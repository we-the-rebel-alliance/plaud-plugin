/**
 * The repository style, as `how-we-work/repository-style.md` states it: the README's sections, the docs site and its
 * jobs, and no legacy word in prose. This test keeps them true, so a pull request that breaks one fails the
 * repository's own gate.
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

/**
 * The prose of a file: code blocks, HTML comments and inline code say nothing about a legacy word, and neither does a
 * managed block, which `repo-check --fix` generates and an editor never writes by hand.
 */
function prose(text: string): string {
  return text
    .replace(/<!-- header:start -->[\s\S]*?<!-- header:end -->/g, "")
    .replace(/<!-- org-baseline:start -->[\s\S]*?<!-- org-baseline:end -->/g, "")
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
    expect(readme).toContain("opencode plugin add github:we-the-rebel-alliance/plaud-plugin#v0.0.10")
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
    expect(exists("docs/stylesheets/extra.css"), "docs/stylesheets/extra.css exists").toBe(true)
    expect(exists("docs/javascripts/mermaid-init.js"), "the unused Mermaid initialiser is absent").toBe(false)
  })

  test("pins every requirement with ==", () => {
    const requirements = read("docs/requirements.txt")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
    expect(requirements).not.toEqual([])
    expect(requirements.filter((line) => !line.includes("=="))).toEqual([])
  })

  test("sets code in OpenMono and text in Inter, self-hosted, and asks no font host", () => {
    // Decision 0040: every code surface reads OpenMono 1.001, normal text keeps Inter 4.1, both kept in the repository
    // with their licences and SHA-256 pins. Material's own loader is off, or it would fetch Inter and JetBrains Mono.
    const faces = ["OpenMono-Regular.woff2", "OpenMono-Italic.woff2", "OpenMono-SemiBold.woff2", "OpenMono-Bold.woff2"]
    for (const face of faces) expect(exists(`docs/fonts/openmono/${face}`), `${face} exists`).toBe(true)
    for (const asset of ["docs/fonts/openmono/OFL.txt", "docs/fonts/openmono/ATTRIBUTION.md", "docs/fonts/inter/InterVariable.woff2", "docs/fonts/inter/InterVariable-Italic.woff2", "docs/fonts/inter/OFL.txt", "docs/fonts/inter/ATTRIBUTION.md"]) {
      expect(exists(asset), `${asset} exists`).toBe(true)
    }
    const config = read("mkdocs.yml")
    expect(config).toMatch(/^ {2}font: false$/m)
    const css = read("docs/stylesheets/extra.css")
    for (const face of faces) expect(css).toContain(`url("../fonts/openmono/${face}")`)
    for (const face of ["InterVariable.woff2", "InterVariable-Italic.woff2"]) expect(css).toContain(`url("../fonts/inter/${face}")`)
    expect(css).toContain('--md-code-font: "OpenMono"')
    expect(css).toContain('--md-text-font: "Inter"')
    const attribution = read("docs/fonts/openmono/ATTRIBUTION.md")
    expect(attribution).toContain("anomalyco/openmono")
    for (const face of faces) expect(attribution).toContain(face)
    for (const path of [...markdownFiles("docs"), "README.md", "docs/stylesheets/extra.css", "mkdocs.yml"]) {
      expect(read(path), `${path} asks no font host`).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net|fontsource/)
    }
  })
})

interface Job {
  readonly needs?: string | readonly string[]
  readonly "runs-on"?: string
  readonly if?: string
  readonly permissions?: Record<string, string>
  readonly steps?: readonly { readonly run?: string; readonly uses?: string }[]
}

/** A job that calls a reusable workflow: no steps of its own, and the inputs under `with`. */
interface CallerJob extends Job {
  readonly uses?: string
  readonly with?: Record<string, unknown>
  readonly permissions?: Record<string, string>
}

/** The commit of the org's reusable plugin release this repository reviewed. */
const REVIEWED_RELEASE = "676c58ee37ae4d3661ffca68150f37bfe84adabc"

/** The org's reusable workflow: `master` for the CI-class checks, the reviewed commit for the release. */
function reusable(name: string, ref = "master"): string {
  return `we-the-rebel-alliance/.github/.github/workflows/${name}@${ref}`
}

describe("the contract pin", () => {
  const NAME = "@we-the-rebel-alliance/plugin-contract"
  const pkg = JSON.parse(read("package.json")) as { readonly devDependencies?: Record<string, string> }
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string; readonly devDependencies?: Record<string, string> }>
  }
  const pin = pkg.devDependencies?.[NAME] ?? ""
  const tag = pin.slice(pin.indexOf("#") + 1)
  const entry = lock.packages?.[`node_modules/${NAME}`]
  const commit = (entry?.resolved ?? "").split("#")[1] ?? ""

  test("pins a released tag over git+https, and the lockfile resolves its commit", () => {
    expect(pin).toMatch(/^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    expect(tag).toBe("v0.8.3")
    expect(commit).toBe("cccf84a31421717b335bde9f7d06bf86e5a863ec")
    expect(lock.packages?.[""]?.devDependencies?.[NAME]).toBe(pin)
    expect(entry?.version).toBe(tag.slice(1))
    expect(entry?.resolved).toMatch(new RegExp(`^git\\+https://github\\.com/we-the-rebel-alliance/plugin-contract\\.git#${commit}$`))
  })

  test("names the same tag and commit in every page that repeats it", () => {
    for (const path of ["README.md", "docs/reference/contract.md"]) {
      const text = read(path)
      expect(text, path).toContain(tag)
      expect(text, path).toContain(commit)
    }
    expect(read("CONTRIBUTING.md")).toContain(pin)
    expect(read("NOTICE")).toContain(`## ${NAME} ${tag.slice(1)} (MIT)`)
  })

  test("carries the beta version and the exact OpenCode host it runs on", () => {
    const pkg = JSON.parse(read("package.json")) as {
      readonly version: string
      readonly capabilities: { readonly version: number; readonly plugin: { readonly host: { readonly opencode: string; readonly tested: string[] } } }
    }
    expect(pkg.version).toBe("0.0.10")
    expect(pkg.capabilities.version).toBe(2)
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
  })
})

describe("CI", () => {
  const workflow = parseYaml(read(".github/workflows/ci.yml")) as {
    readonly on?: Record<string, unknown>
    readonly concurrency?: Record<string, unknown>
    readonly jobs?: Record<string, CallerJob>
  }
  const jobs = workflow.jobs ?? {}

  test("calls the org's plugin CI on boxd-public, on a pull request, master and the merge queue", () => {
    expect(jobs["plugin"]?.uses).toBe(reusable("reusable-plugin-ci.yml"))
    expect(jobs["plugin"]?.with).toEqual({ runner: "boxd-public", install: true, "opencode-version": "2.6.7" })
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
    expect(pkg.scripts?.test).toBe("node scripts/check-presentation.mjs && vitest run")
    const config = read("vitest.config.ts")
    for (const project of ["unit", "host", "pack"]) expect(config, `vitest.config.ts declares ${project}`).toContain(`name: "${project}"`)
    expect(pkg.scripts?.typecheck).toBeDefined()
    expect(pkg.scripts?.bundle).toBeDefined()
  })

  test("builds the site and runs the brand guard as jobs the required ci check needs", () => {
    const docs = jobs["docs"]
    expect(docs?.["runs-on"]).toBe("boxd-public")
    const docsSteps = (docs?.steps ?? []).map((step) => step.run ?? "").join("\n")
    expect(docsSteps).toContain("mkdocs build --strict")
    expect(docsSteps).toContain('--md-code-font: "OpenMono"')
    const brand = jobs["brand"]
    expect(brand?.["runs-on"]).toBe("boxd-public")
    const brandSteps = (brand?.steps ?? []).map((step) => step.run ?? "").join("\n")
    expect(brandSteps).toContain("node scripts/brand-guard.mjs --self-test")
    expect(brandSteps).toContain("node scripts/brand-guard.mjs")
    expect(exists("scripts/brand-allowlist.json")).toBe(true)
  })

  test("calls the pinned org repository standards check v2 with site assets and llms checks", () => {
    const standards = jobs["repo-check"]
    expect(standards?.uses).toBe("we-the-rebel-alliance/.github/.github/workflows/reusable-repository-check-v2.yml@1d5cdcc4ce63e6419b3a53ed2f0ce13aa1f173d1")
    expect(standards?.with).toEqual({
      runner: "boxd-public",
      kind: "plugin",
      scripts_ref: "1d5cdcc4ce63e6419b3a53ed2f0ce13aa1f173d1",
      check_site_assets: true,
      check_llms: true,
    })
    expect(standards?.steps).toBeUndefined()
  })

  test("makes the required ci check fail closed", () => {
    const ci = jobs["ci"]
    const needs = typeof ci?.needs === "string" ? [ci.needs] : (ci?.needs ?? [])
    const gate = (ci?.steps ?? []).map((step) => step.run ?? "").join("\n")
    // A called workflow reports its checks as `<caller> / <callee>`, so the required check named exactly `ci` is this
    // job. A skipped required check reports a pass, so it runs whatever happened and tests every result itself.
    expect(ci?.if).toBe("always()")
    expect([...needs].sort()).toEqual(["brand", "docs", "plugin", "repo-check"])
    expect(ci?.["runs-on"]).toBe("boxd-public")
    expect(gate).toContain("for result in $RESULTS")
    expect(gate).toContain('if [ "$result" != "success" ]')
  })

  test("publishes the site from a push to master, and only then", () => {
    const workflow = parseYaml(read(".github/workflows/docs.yml")) as {
      readonly on?: { readonly push?: { readonly branches?: readonly string[] } }
      readonly jobs?: Record<string, CallerJob>
    }
    expect(workflow.on?.push?.branches).toContain("master")
    const build = workflow.jobs?.["build"]
    expect(build?.["runs-on"]).toBe("boxd-public")
    // `actions/configure-pages` reads the repository's Pages settings, so the job needs `pages` beyond the workflow's
    // `contents: read`; a job-level block sets every scope it does not name to none.
    expect(build?.permissions).toEqual({ contents: "read", pages: "write" })
    const buildSteps = build?.steps ?? []
    expect(buildSteps.map((step) => step.run ?? "").join("\n")).toContain("mkdocs build --strict")
    expect(buildSteps.map((step) => step.uses ?? "")).toContain("actions/configure-pages@45bfe0192ca1faeb007ade9deae92b16b8254a0d")
    expect(buildSteps.map((step) => step.uses ?? "")).toContain("actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9")
    const deploy = workflow.jobs?.["deploy"]
    // The deploy job carries the condition, so a manual run on another branch builds and stops.
    expect(deploy?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/master'")
    expect(deploy?.["runs-on"]).toBe("boxd-public")
    expect(deploy?.permissions).toEqual({ pages: "write", "id-token": "write" })
    expect((deploy?.steps ?? []).map((step) => step.uses ?? "")).toContain("actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346")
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
    expect(release?.uses).toBe(reusable("reusable-plugin-release.yml", REVIEWED_RELEASE))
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
