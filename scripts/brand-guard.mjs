#!/usr/bin/env node
/**
 * The brand guard: no standalone repository's runtime code names another product (principles#169, the repository
 * standard). The names are assembled from fragments so this file carries none of them itself.
 *
 *   node scripts/brand-guard.mjs             check the tree
 *   node scripts/brand-guard.mjs --json      print the findings as JSON
 *   node scripts/brand-guard.mjs --self-test prove the guard catches a planted name and a stale allowlist entry
 *
 * Tests, fixtures, docs, evals, scripts, CI config, history and built output are not runtime code. A name the
 * allowlist does not hold fails, and so does an entry the tree no longer writes, so the allowlist can only fall.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const ALLOWLIST = path.join(ROOT, "scripts", "brand-allowlist.json")
const EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".html", ".sql", ".yml", ".yaml", ".sh"])
const EXCEPT_DIRS = new Set(["test", "tests", "fixtures", "docs", "evals", "scripts", "bench", ".github", "node_modules", "dist", "build", "site", "coverage", "vendor", "references", "stub", ".git"])
const EXCEPT_FILES = new Set(["CHANGELOG.md", "package-lock.json"])
/** The words the platform's products own, assembled here so this file writes none of them. */
export const BRANDS = [["jel", "ly"].join(""), ["to", "qan"].join(""), ["ru", "ne"].join("")]
/**
 * A product name starts a token, so a prefix or a compound is read wherever the name begins. Only the third name
 * needs a leading letter boundary, so an ordinary word such as `prune` does not match.
 */
const TOKEN = new RegExp(`(?:${BRANDS[0]}|${BRANDS[1]})[-\\w.+]*|(?<![A-Za-z])${BRANDS[2]}[-\\w.+]*`, "giu")
const VERSION = /^\d+\.\d+\.\d+$/u

/** Every tracked runtime file, in sorted order, including a new file not yet committed. */
export function runtimeFiles(root = ROOT) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .filter((file) => !file.split("/").some((part) => EXCEPT_DIRS.has(part)))
    .filter((file) => !EXCEPT_FILES.has(file))
    .filter((file) => EXTENSIONS.has(path.extname(file)))
    .sort()
}

/** The product names a file writes, lower-cased, once each. */
export function namesIn(text) {
  return new Set([...text.matchAll(TOKEN)].map((match) => match[0].toLowerCase().replace(/\.+$/u, "")))
}

/** The allowlist, flattened to `file -> Set(names)`. */
export function readAllowlist(file = ALLOWLIST) {
  const document = JSON.parse(readFileSync(file, "utf8"))
  const allowed = new Map()
  for (const [task, files] of Object.entries(document.allowed ?? {})) {
    if (typeof document.removeIn?.[task] !== "string" || document.removeIn[task] === "") throw new Error(`brand allowlist: ${task} has no removeIn`)
    for (const [name, names] of Object.entries(files)) {
      if (!Array.isArray(names) || names.some((entry) => typeof entry !== "string" || !BRANDS.some((brand) => entry.toLowerCase().startsWith(brand)))) {
        throw new Error(`brand allowlist: ${name} holds an entry that is not a product name`)
      }
      const known = allowed.get(name) ?? new Set()
      for (const entry of names) known.add(entry.toLowerCase())
      allowed.set(name, known)
    }
  }
  return allowed
}

/** Every name a file or its path writes that the allowlist does not name for it, and every entry the tree no longer writes. */
export function brandFindings(files, allowed, root = ROOT, read = (file) => readFileSync(path.join(root, file), "utf8")) {
  const findings = []
  for (const file of files) {
    // A name in the path is a name the product carries too, so a named path fails as its text would.
    const actual = new Set([...namesIn(file), ...namesIn(read(file))])
    const permitted = allowed.get(file) ?? new Set()
    for (const name of actual) {
      if (!permitted.has(name)) findings.push({ file, name, reason: "not in the allowlist" })
    }
    for (const name of permitted) {
      if (!actual.has(name)) findings.push({ file, name, reason: "the allowlist holds an entry the file no longer writes" })
    }
  }
  return findings
}

/** The allowlist's removal names that no longer hold: a version the tree has already reached. */
export function removalProblems(document, current = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version) {
  const problems = []
  for (const [task, removeIn] of Object.entries(document.removeIn ?? {})) {
    if (typeof removeIn !== "string" || removeIn === "") {
      problems.push(`${task}: no removeIn`)
      continue
    }
    if (removeIn === "for ever" || !VERSION.test(removeIn)) continue
    const [at, now] = [removeIn.split(".").map(Number), current.split(".").map(Number)]
    if (at[0] < now[0] || (at[0] === now[0] && (at[1] < now[1] || (at[1] === now[1] && at[2] <= now[2])))) {
      problems.push(`${task}: removeIn ${removeIn} is already released (this tree is ${current})`)
    }
  }
  return problems
}

/** A temporary tree with one runtime file, a named path and an allowlist beside it, for the self-test. */
function selfTest() {
  const root = mkdtempSync(path.join(tmpdir(), "brand-guard-"))
  try {
    const capital = (name) => name[0].toUpperCase() + name.slice(1)
    // Every shape a runtime file may carry: the bare name, a prefix, a suffix, an underscore, a camel case and a hyphen.
    const compounds = [BRANDS[0], `hey-${BRANDS[0]}`, `x-${BRANDS[1]}`, `foo_${BRANDS[1]}`, `my${capital(BRANDS[0])}`, `use${capital(BRANDS[1])}`, `foo-${BRANDS[2]}`]
    const planted = path.join(root, "planted.ts")
    const clean = path.join(root, "clean.ts")
    writeFileSync(planted, compounds.map((name, index) => `export const name${index} = "${name}"`).join("\n"))
    writeFileSync(clean, "export const name = \"a neutral plugin\"\n")
    const caught = brandFindings(["planted.ts", "clean.ts"], new Map(), root)
    if (!caught.some((finding) => finding.file === "planted.ts" && finding.reason === "not in the allowlist")) {
      throw new Error("the guard did not catch a planted name")
    }
    if (caught.some((finding) => finding.file === "clean.ts")) throw new Error("the guard reported a clean file")
    const seen = namesIn(compounds.join(" "))
    for (const brand of BRANDS) if (![...seen].some((name) => name.startsWith(brand))) throw new Error(`the guard did not catch the ${brand} compound`)
    if ([...namesIn("prune")].some((name) => name.startsWith(BRANDS[2]))) throw new Error("the guard read an ordinary word as a product name")
    // A name in the path fails as its text would.
    const named = `${BRANDS[1]}.ts`
    writeFileSync(path.join(root, named), "export const name = \"a neutral plugin\"\n")
    const byPath = brandFindings([named], new Map(), root)
    if (!byPath.some((finding) => finding.file === named)) throw new Error("the guard did not catch a name in a path")
    const allowlist = path.join(root, "brand-allowlist.json")
    writeFileSync(allowlist, JSON.stringify({ removeIn: { test: "1.0.0" }, allowed: { test: { "clean.ts": [BRANDS[1]] } } }))
    const stale = brandFindings(["clean.ts"], readAllowlist(allowlist), root)
    if (!stale.some((finding) => finding.reason.includes("no longer writes"))) throw new Error("the guard did not catch a stale allowlist entry")
    console.log(`brand-guard: self-test ok (${BRANDS.length} names, compounds and a path caught, a stale entry caught, a clean file passed)`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) {
    try {
      selfTest()
    } catch (error) {
      console.error(`brand-guard: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
  } else {
    const document = JSON.parse(readFileSync(ALLOWLIST, "utf8"))
    const files = runtimeFiles()
    const findings = brandFindings(files, readAllowlist())
    const problems = removalProblems(document)
    if (process.argv.includes("--json")) {
      console.log(JSON.stringify({ findings, problems }, null, 2))
    } else if (findings.length === 0 && problems.length === 0) {
      console.log(`brand-guard: ok (${files.length} runtime files)`)
    } else {
      for (const problem of problems) console.error(`brand-guard: ${problem}`)
      if (findings.length > 0) console.error(`brand-guard: ${findings.length} finding(s)`)
      for (const finding of findings) console.error(`${finding.file}: ${finding.name}: ${finding.reason}`)
    }
    process.exitCode = findings.length === 0 && problems.length === 0 ? 0 : 1
  }
}
