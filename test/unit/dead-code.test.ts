/**
 * Rule 8, greenfield: no dead code. Every symbol a source, test or script file exports is imported by name from
 * another file, so the surface is what the repository is, not what it used to be. A helper only one file uses stays
 * private to that file, and a bare mention in a comment or a string does not count as a use.
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
const FILES = execFileSync("git", ["ls-files", "-z", "src", "test", "scripts"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((path) => /\.(?:ts|mjs)$/.test(path))
const SOURCE = new Map(FILES.map((path) => [path, readFileSync(join(ROOT, path), "utf8")]))
const EXPORT = /^export (?:async )?(?:const|function|interface|type|class) ([A-Za-z0-9_]+)/gm
/** The names one file imports or re-exports from another, however its `import` statement is laid out. */
const IMPORTS = /^import\s+(?:type\s+)?(?:[\s\S]*?)\s+from\s+["'][^"']+["']/gm

/** Every name the file pulls in by name or re-exports, as a set. */
function importedNames(text: string): Set<string> {
  const names = new Set<string>()
  for (const match of text.matchAll(IMPORTS)) {
    const clause = match[0].replace(/^import\s+(?:type\s+)?/u, "").replace(/\s+from\s+["'][^"']+["']$/u, "")
    for (const name of clause.match(/[A-Za-z0-9_$]+/gu) ?? []) names.add(name)
    // `import { type Rule }` keeps the name after the `type` keyword, which the scan above already collected.
  }
  return names
}

describe("the tree", () => {
  test("exports nothing another file does not import", () => {
    const imported = new Map(FILES.map((path) => [path, importedNames(SOURCE.get(path) ?? "")]))
    const dead: string[] = []
    for (const [path, source] of SOURCE) {
      // `src/index.ts` is the package entry, loaded by the host rather than imported by name.
      if (path === "src/index.ts") continue
      for (const match of source.matchAll(EXPORT)) {
        const name = match[1] ?? ""
        const used = FILES.some((other) => other !== path && imported.get(other)?.has(name))
        if (!used) dead.push(`${path}: ${name}`)
      }
    }
    expect(dead).toEqual([])
  })
})
