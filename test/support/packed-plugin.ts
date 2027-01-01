/** Pack this repository, extract the tarball into a disposable directory, and verify the entry bytes match dist/. */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const REPO = fileURLToPath(new URL("../..", import.meta.url))

export interface PackedPlugin {
  readonly root: string
  readonly entry: string
  readonly entryUrl: string
  readonly sha256: string
}

function run(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${result.status}):\n${result.stderr}\n${result.stdout}`)
  return result.stdout
}

export function packPlugin(destination: string): PackedPlugin {
  const packed = join(destination, "packed")
  mkdirSync(packed, { recursive: true })
  run("npm", ["pack", "--ignore-scripts", "--pack-destination", packed], REPO)
  const tarballName = readdirSync(packed).find((file) => file.endsWith(".tgz"))
  if (tarballName === undefined) throw new Error("npm pack wrote no tarball")
  const extracted = join(destination, "package")
  mkdirSync(extracted, { recursive: true })
  run("tar", ["-xzf", join(packed, tarballName), "-C", extracted, "--strip-components=1"], destination)
  const entry = join(extracted, "dist", "index.js")
  const sha256 = createHash("sha256").update(readFileSync(entry)).digest("hex")
  const repositorySha256 = createHash("sha256").update(readFileSync(join(REPO, "dist", "index.js"))).digest("hex")
  if (sha256 !== repositorySha256) throw new Error(`the packed entry ${sha256} does not match the repository dist entry ${repositorySha256}`)
  mkdirSync(join(extracted, "node_modules", "@opencode"), { recursive: true })
  symlinkSync(join(REPO, "node_modules", "@opencode", "plugin"), join(extracted, "node_modules", "@opencode", "plugin"), "dir")
  return { root: extracted, entry, entryUrl: pathToFileURL(entry).href, sha256 }
}
