// The lockfile's floors: what `npm ci` installs must be past every advisory that names a release range. The test reads
// the committed lockfile rather than an audit, so an advisory cannot be ignored or allow-listed, and a resolution that
// falls back under a floor fails the gate.
//
// cross-spawn 7.0.0 to 7.0.6 carries GHSA-ghv9-86vm-4v8m (CVE-2026-137199, command injection on Windows when spawning
// batch files). 7.1.0 is the first release past it, and the manifest asks for 7.1.2, the newest 7.x.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"))

interface Lockfile {
  readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string }>
}

interface Manifest {
  readonly overrides?: Record<string, string>
}

/** A version as three numbers, so a floor compares without a dependency of its own. */
function version(text: string): readonly [number, number, number] {
  const [major = 0, minor = 0, patch = 0] = text.split(".").map((part) => Number.parseInt(part, 10))
  return [major, minor, patch]
}

/** Whether `candidate` is at or above `floor`. */
function atLeast(candidate: string, floor: string): boolean {
  const left = version(candidate)
  const right = version(floor)
  for (const at of [0, 1, 2] as const) {
    if (left[at] !== right[at]) return left[at] > right[at]
  }
  return true
}

/** Every lockfile entry whose package is `name`, with the path npm keyed it by. */
function entries(lockfile: Lockfile, name: string): { readonly path: string; readonly version: string }[] {
  return Object.entries(lockfile.packages ?? {}).flatMap(([path, entry]) => {
    const settled = path.split("node_modules/").pop() ?? ""
    return settled === name && entry.version !== undefined ? [{ path, version: entry.version }] : []
  })
}

describe("the lockfile", () => {
  test("resolves no cross-spawn below 7.1.0, the first release past GHSA-ghv9-86vm-4v8m", () => {
    const found = entries(read("package-lock.json") as Lockfile, "cross-spawn")
    expect(found.length, "the lockfile resolves cross-spawn at all").toBeGreaterThan(0)
    expect(found.filter((entry) => !atLeast(entry.version, "7.1.0")).map((entry) => `${entry.path} resolves ${entry.version}`)).toEqual([])
  })

  test("holds cross-spawn at 7.1.2 with an override, because @opencode/util pins 7.0.6 exactly", () => {
    const manifest = read("package.json") as Manifest
    expect(manifest.overrides?.["cross-spawn"]).toBe("7.1.2")
  })

  test("resolves plugin-contract over HTTPS, so a runner needs no SSH key or insteadOf workaround", () => {
    const lockfile = read("package-lock.json") as Lockfile
    const contract = Object.entries(lockfile.packages ?? {}).filter(([path]) => path.endsWith("node_modules/@we-the-rebel-alliance/plugin-contract"))
    expect(contract.length, "the lockfile resolves plugin-contract at all").toBe(1)
    expect(contract[0]?.[1].resolved, "the lockfile resolves plugin-contract over SSH").toMatch(/^git\+https:\/\/github\.com\//)
  })
})
