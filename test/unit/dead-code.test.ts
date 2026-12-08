/**
 * Rule 8, greenfield: no dead code. Every symbol a source, test or script file exports is imported by name from the
 * file that declares it, so the surface is what the repository is, not what it used to be. A helper only one file uses
 * stays private to that file, and a bare mention in a comment or a string does not count as a use.
 *
 * The check resolves each module specifier to the file it names, so a symbol is used only when the importing file's
 * path points at the file that exports it. Two files may each export `Rule`; an import of `Rule` from one of them says
 * nothing about the other.
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
/** Every tracked and untracked-unignored file below `src`, `test` and `scripts`, as the brand guard reads them. */
const FILES = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "src", "test", "scripts"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((path) => /\.(?:ts|mjs)$/.test(path))
const SOURCE = new Map(FILES.map((path) => [path, readFileSync(join(ROOT, path), "utf8")]))

/** `export const name`, `export function name`, `export interface name`, `export type name`, and their async and class forms. */
const DECLARATION = /^export\s+(?:async\s+)?(?:const|function|interface|type|class)\s+([A-Za-z0-9_$]+)/gmu
/** `export { a, b as c }` and `export type { a, b as c }`, whose right-hand names are what another file imports. */
const EXPORT_LIST = /^export\s+(?:type\s+)?\{([^}]*)\}/gmu
/** `export ... from "./module.js"`, a re-export: the names it forwards are exported by the module it names. */
const REEXPORT = /^export\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/gmu
/** A statement that pulls names in: `import { a, b as c } from "./x.js"`, an `import type`, a namespace or a default. */
const IMPORT = /^import\s+(?:type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/gmu

/** The parts of a `{ ... }` clause, without the `type` keyword a part may carry. */
function parts(named: string): string[] {
  return named
    .split(",")
    .map((part) => part.trim().replace(/^type\s+/u, ""))
    .filter((part) => part !== "")
}

/**
 * The names a clause takes from the module it names: `{ a, b as c }` answers `a`, `b`, the names the module exports,
 * not the local aliases. A default or a namespace import binds the identifier it names.
 */
function imported(clause: string): string[] {
  const named = /\{([\s\S]*)\}/u.exec(clause)?.[1]
  if (named === undefined) {
    const local = clause.trim().replace(/^\*\s+as\s+/u, "")
    return /^[A-Za-z0-9_$]+$/u.test(local) ? [local] : []
  }
  return parts(named).flatMap((part) => {
    const [source] = part.split(/\s+as\s+/u)
    return source !== undefined && /^[A-Za-z0-9_$]+$/u.test(source) ? [source] : []
  })
}

/** The names a local `export { ... }` clause publishes to other files: `{ a, b as c }` answers `a` and `c`. */
function exported(clause: string): string[] {
  return parts(clause).flatMap((part) => {
    const alias = /\bas\s+([A-Za-z0-9_$]+)$/u.exec(part)?.[1]
    if (alias !== undefined) return [alias]
    return /^[A-Za-z0-9_$]+$/u.test(part) ? [part] : []
  })
}

/** The file a relative specifier names, with the `.js` of a TypeScript import mapped back to `.ts`. */
function resolve(files: ReadonlyMap<string, string>, from: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined
  const base = join(from.split("/").slice(0, -1).join("/"), specifier).replace(/\\/gu, "/")
  for (const candidate of [base, base.replace(/\.js$/u, ".ts"), `${base}.ts`, `${base}/index.ts`]) {
    if (files.has(candidate)) return candidate
  }
  return undefined
}

/** Every name a file declares as an export, as another file would import it. */
function declarations(text: string): string[] {
  const names = [...text.matchAll(DECLARATION)].flatMap((match) => [match[1] ?? ""])
  for (const match of text.matchAll(EXPORT_LIST)) names.push(...exported(match[1] ?? ""))
  return [...new Set(names.filter((name) => name !== ""))]
}

/** Every module a file imports from or re-exports from, and the names it takes from each. */
function references(text: string): { specifier: string; names: readonly string[] }[] {
  const found: { specifier: string; names: readonly string[] }[] = []
  for (const match of text.matchAll(IMPORT)) found.push({ specifier: match[2] ?? "", names: imported(match[1] ?? "") })
  for (const match of text.matchAll(REEXPORT)) found.push({ specifier: match[2] ?? "", names: imported(match[1] ?? "") })
  return found
}

/** Whether another file imports `name` from `file` through the specifier that resolves to `file`. */
function used(files: ReadonlyMap<string, string>, file: string, name: string): boolean {
  return [...files].some(([other, source]) => {
    if (other === file) return false
    return references(source).some((reference) => resolve(files, other, reference.specifier) === file && reference.names.includes(name))
  })
}

/**
 * Every export few files declare that no other file imports from the declaring file, as `path: name`.
 * `src/index.ts` is exempt: the host loads it, rather than importing it by name.
 */
function deadExports(files: ReadonlyMap<string, string>): string[] {
  const dead: string[] = []
  for (const [file, text] of files) {
    if (file === "src/index.ts") continue
    for (const name of declarations(text)) if (!used(files, file, name)) dead.push(`${file}: ${name}`)
  }
  return dead
}

describe("the tree", () => {
  test("exports nothing another file does not import from the file that declares it", () => {
    expect(deadExports(SOURCE)).toEqual([])
  })
})

describe("the guard", () => {
  /** Two modules each export `Rule`, and `three.ts` imports it from `one.ts` only. */
  const tree = new Map([
    ["src/one.ts", "export interface Rule {\n  readonly action: string\n}\nexport const usedByThree = 1\n"],
    ["src/two.ts", "export interface Rule {\n  readonly resource: string\n}\n"],
    ["src/three.ts", "import type { Rule } from \"./one.js\"\nexport const rule: Rule = { action: \"read\" }\nimport { usedByThree } from \"./one.js\"\nconsole.log(usedByThree)\n"],
  ])

  test("fails a same-named export another file imports from a different module", () => {
    // `Rule` in `two.ts` is imported nowhere, and the import of `Rule` from `one.ts` says nothing about it.
    const dead = deadExports(tree)
    expect(dead).toContain("src/two.ts: Rule")
    expect(dead).not.toContain("src/one.ts: Rule")
  })

  test("credits an export imported through a `.js` specifier that names a `.ts` file", () => {
    expect(deadExports(tree)).not.toContain("src/one.ts: usedByThree")
  })

  test("credits the source name of an aliased import, not the local alias", () => {
    const aliased = new Map([["src/original.ts", "export const name = 1\n"], ["src/user.ts", "import { name as renamed } from \"./original.js\"\nconsole.log(renamed)\n"]])
    expect(deadExports(aliased)).toEqual([])
  })

  test("fails an export nothing imports, and one only its own file names", () => {
    const lonely = new Map([["src/alone.ts", "export const never = 1\nexport const selfOnly = 2\nconsole.log(selfOnly)\n"], ["src/user.ts", "import { never } from \"./alone.js\"\nconsole.log(never)\n"]])
    expect(deadExports(lonely)).toEqual(["src/alone.ts: selfOnly"])
  })

  test("credits a re-export a third file imports through the module that forwards it", () => {
    const forwarded = new Map([
      ["src/origin.ts", "export const forwarded = 1\n"],
      ["src/table.ts", "export { forwarded } from \"./origin.js\"\n"],
      ["src/user.ts", "import { forwarded } from \"./table.js\"\nexport const shown = forwarded\n"],
      ["src/view.ts", "import { shown } from \"./user.js\"\nconsole.log(shown)\n"],
    ])
    expect(deadExports(forwarded)).toEqual([])
  })

  test("fails a re-export nothing imports through the module that forwards it", () => {
    const unread = new Map([["src/origin.ts", "export const forwarded = 1\n"], ["src/table.ts", "export { forwarded } from \"./origin.js\"\n"]])
    // `origin` is credited by the re-export; the re-export itself is read by nobody.
    expect(deadExports(unread)).toEqual(["src/table.ts: forwarded"])
  })

  test("fails each name of an `export { ... }` list nothing imports", () => {
    const listed = new Map([["src/list.ts", "const hidden = 1\nconst alsoHidden = 2\nexport { hidden, alsoHidden }\n"]])
    expect(deadExports(listed)).toEqual(["src/list.ts: hidden", "src/list.ts: alsoHidden"])
  })

  test("exempts the package entry, which the host loads by path rather than by name", () => {
    expect(deadExports(new Map([["src/index.ts", "export default 1\n"]]))).toEqual([])
  })
})
