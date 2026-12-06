/**
 * The brand guard as the CI `brand` job runs it: its self-test proves a planted name and a stale allowlist entry both
 * fail, and the tree itself writes no product name the allowlist does not hold (principles#169).
 */
import { execFileSync } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

function guard(...args: string[]): string {
  return execFileSync(process.execPath, [join(ROOT, "scripts", "brand-guard.mjs"), ...args], { cwd: ROOT, encoding: "utf8" })
}

describe("the brand guard", () => {
  test("catches a planted name, its compounds and a named path, and a stale allowlist entry, and passes a clean file", () => {
    expect(guard("--self-test")).toContain("compounds and a path caught")
  })

  test("passes on the tree", () => {
    expect(guard()).toContain("brand-guard: ok")
  })
})
