/**
 * The local write an export makes: one permission gate, then the bytes are staged in a private file beside the
 * destination, hashed and fsynced, and published with a hard link (a rename when overwriting). The destination is never
 * half-written, and a declined or failed export leaves nothing behind.
 */
import { createHash, randomBytes } from "node:crypto"
import { link, lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises"
import { basename, dirname, join, resolve, sep } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { stripTraceHeaders } from "@we-the-rebel-alliance/plugin-contract/telemetry"

/** The audio download's limits. */
const MAX_REDIRECTS = 5
const REDIRECTS = new Set([301, 302, 303, 307, 308])
/** Filesystems without hard links; publication then checks and renames. */
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"])

/** A loopback host name: the URL points at this machine. Plain http is accepted only there. */
export function onThisMachine(url: URL): boolean {
  return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
}

/** True when `path` is `root` or inside it, both normalised. */
export function underRoot(path: string, root: string): boolean {
  const target = resolve(path)
  const base = resolve(root)
  return target === base || target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)
}

/** The real path of a folder that may not exist yet: realpath the longest existing ancestor, then rejoin the rest. */
export async function realFolder(folder: string): Promise<string> {
  const rest: string[] = []
  for (let at = resolve(folder); ; at = dirname(at)) {
    try {
      return join(await realpath(at), ...rest.reverse())
    } catch (error) {
      if (!(error instanceof Error) || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      const parent = dirname(at)
      if (parent === at) return resolve(folder)
      rest.push(basename(at))
    }
  }
}

type Write = (chunk: Uint8Array) => Promise<void>

async function allowedRoots(roots: readonly string[]): Promise<readonly { readonly real: string }[]> {
  return Promise.all(roots.map(async (root) => ({ real: await realFolder(root) })))
}

/**
 * The canonical file target for `path` inside `roots`, without creating anything: `..` is resolved and every existing
 * symlinked ancestor is followed through the longest existing path, exactly as `prepare` does. A path whose real
 * ancestor leaves the roots, or that is itself a root, is refused.
 */
export async function canonicalTarget(path: string, roots: readonly string[]): Promise<string> {
  const normalized = resolve(path)
  const allowed = await allowedRoots(roots)
  const insideLexical = roots.some((root) => underRoot(normalized, resolve(root)))
  const insideReal = allowed.some((item) => normalized !== item.real && underRoot(normalized, item.real))
  if (!insideLexical && !insideReal) outsideRoots(path, roots)
  if (roots.some((root) => normalized === resolve(root)) || allowed.some((item) => normalized === item.real)) {
    throw new SourceError({ code: "INPUT_INVALID", what: `${path} is an export root, not a file`, next: "Pass a file path inside it." })
  }
  const directory = await realFolder(dirname(normalized))
  if (!allowed.some((item) => underRoot(directory, item.real))) outsideRoots(path, roots)
  return join(directory, basename(normalized))
}

/** True when a canonical or normalised target path lies strictly inside a root's canonical folder. */
export async function withinRoots(path: string, roots: readonly string[]): Promise<boolean> {
  const normalized = resolve(path)
  const allowed = await allowedRoots(roots)
  return allowed.some((item) => normalized !== item.real && underRoot(normalized, item.real))
}

/**
 * The destination's real path inside an export root. Missing folders are created (0700) one level at a time below the
 * root's real path, so a symlink that leads out of the roots is refused before anything is created through it. A planned
 * commit must equal the canonical target the preview showed; a changed target is refused.
 */
export async function prepare(path: string, roots: readonly string[], overwrite: boolean): Promise<string> {
  const canonical = await canonicalTarget(path, roots)
  const expected = resolve(path)
  if (canonical !== expected) {
    throw new SourceError({ code: "PLAN_INVALID", what: `${expected} is now ${canonical}, so the export target changed since the plan`, next: "Plan the export again, then commit the planId it answers." })
  }
  const allowed = await allowedRoots(roots)
  const root = allowed.find((item) => canonical !== item.real && underRoot(canonical, item.real))
  if (root === undefined) outsideRoots(path, roots)
  await mkdir(root.real, { recursive: true, mode: 0o700 })
  const realRoot = await realpath(root.real)
  if (realRoot !== root.real) {
    throw new SourceError({ code: "PLAN_INVALID", what: `${expected} is now ${canonical}, so the export root changed since the plan`, next: "Plan the export again, then commit the planId it answers." })
  }
  let directory = realRoot
  for (const part of relativeParts(root.real, dirname(canonical))) {
    const next = join(directory, part)
    await mkdir(next, { mode: 0o700 }).catch((error: unknown) => (errorCode(error) === "EEXIST" ? undefined : Promise.reject(error)))
    directory = await realpath(next)
    if (!allowed.some((item) => underRoot(directory, item.real))) outsideRoots(path, roots)
  }
  const target = join(directory, basename(canonical))
  if (target !== canonical) {
    throw new SourceError({ code: "PLAN_INVALID", what: `${expected} is now ${target}, so the export target changed while preparing it`, next: "Plan the export again, then commit the planId it answers." })
  }
  const existing = await lstat(target).catch((error: unknown) => (errorCode(error) === "ENOENT" ? undefined : Promise.reject(error)))
  if (existing?.isDirectory()) throw new SourceError({ code: "INPUT_INVALID", what: `${target} is a folder`, next: "Pass a file path, or omit destination for the default file name." })
  if (existing !== undefined && !overwrite) alreadyExists(target)
  return target
}

function relativeParts(root: string, directory: string): string[] {
  const path = resolve(directory)
  if (path === root) return []
  const relative = path.slice(root.endsWith(sep) ? root.length : root.length + 1)
  return relative.split(sep).filter((part) => part !== "")
}

/**
 * A final publication fence: `verify` may await fresh external authority after the staging file is synced and closed,
 * then `check` is the synchronous last check immediately before placement. Any failure leaves the staging file cleaned
 * up and the destination and unrelated files untouched.
 */
export interface PublishFence {
  verify(): Promise<void>
  check(): void
}

/** Writes, hashes and fsyncs a private staging file beside the destination, then publishes it after the final fence. */
export async function publish(
  path: string,
  overwrite: boolean,
  produce: (write: Write) => Promise<void>,
  fence: PublishFence,
): Promise<{ path: string; bytes: number; sha256: string }> {
  const staging = join(dirname(path), `.plaud-export-${randomBytes(8).toString("hex")}.partial`)
  const hash = createHash("sha256")
  const handle = await open(staging, "wx", 0o600)
  let bytes = 0
  try {
    try {
      await produce(async (chunk) => {
        hash.update(chunk)
        bytes += chunk.byteLength
        for (let offset = 0; offset < chunk.byteLength; ) offset += (await handle.write(chunk, offset)).bytesWritten
      })
      await handle.sync()
    } finally {
      await handle.close()
    }
    // Fresh verification happens after sync and close; the synchronous check runs immediately before placement, with no
    // intervening await between that check and the placement call.
    await fence.verify()
    fence.check()
    await place(staging, path, overwrite)
    return { path, bytes, sha256: hash.digest("hex") }
  } finally {
    await unlink(staging).catch(() => undefined)
  }
}

async function place(staging: string, path: string, overwrite: boolean): Promise<void> {
  if (overwrite) return rename(staging, path)
  try {
    await link(staging, path)
  } catch (error) {
    if (errorCode(error) === "EEXIST") alreadyExists(path)
    if (!NO_HARD_LINKS.has(errorCode(error) ?? "")) throw error
    // The content still lands atomically, but a file created here in between would be replaced.
    if (await lstat(path).then(() => true, () => false)) alreadyExists(path)
    await rename(staging, path)
  }
}

/**
 * Fetches the audio, following redirects by hand: each hop must be https (or loopback http) with no user info, and a
 * local address may not be reached through a link that was not local.
 */
export async function download(link: string, options: { readonly maxBytes: number; readonly signal: AbortSignal }): Promise<Response> {
  const start = parseLink(link)
  let url = start
  for (let redirects = 0; ; redirects++) {
    let response: Response
    try {
      response = await fetch(url.href, { headers: stripTraceHeaders(), signal: options.signal, redirect: "manual" })
    } catch (error) {
      if (options.signal.aborted) throw error
      throw new SourceError({ code: "UNAVAILABLE", what: "the audio download could not start", next: "Check the network connection, then retry." })
    }
    if (!REDIRECTS.has(response.status)) {
      const declared = contentLength(response)
      if (!response.ok || (declared !== undefined && declared > options.maxBytes)) {
        await response.body?.cancel().catch(() => undefined)
        if (response.ok) {
          throw new SourceError({
            code: "TOO_LARGE",
            what: `the audio is ${declared} bytes, over maxAudioBytes (${options.maxBytes})`,
            next: "Raise the maxAudioBytes plugin option, or export the transcript or note instead.",
          })
        }
        throw new SourceError({ code: "UNAVAILABLE", what: `Plaud's audio server refused the download (HTTP ${response.status})`, next: "Retry; each export fetches a fresh audio link." })
      }
      return response
    }
    await response.body?.cancel().catch(() => undefined)
    if (redirects === MAX_REDIRECTS) throw new SourceError({ code: "UNAVAILABLE", what: `Plaud's audio link redirected more than ${MAX_REDIRECTS} times`, next: "Retry later." })
    const location = response.headers.get("location")
    const next = location === null ? null : URL.parse(location, url.href)
    if (next === null || !safeHop(next) || (onThisMachine(next) && !onThisMachine(url))) {
      // The link and its target are credentials: the message names neither.
      throw new SourceError({ code: "UNAVAILABLE", what: "Plaud's audio link redirected to an address that is not a valid https URL", next: "Retry later." })
    }
    url = next
  }
}

/** The signed audio link as a URL. The link is a credential, so no error names it. */
export function parseLink(link: string): URL {
  const url = URL.parse(link)
  if (url === null || !safeHop(url)) {
    throw new SourceError({ code: "UNAVAILABLE", what: "Plaud returned an audio link that is not a valid https URL", next: "Retry later." })
  }
  return url
}

/** https, or plain http on this machine only, with no user name or password in it. */
function safeHop(url: URL): boolean {
  return (url.protocol === "https:" || (url.protocol === "http:" && onThisMachine(url))) && url.username === "" && url.password === ""
}

/** Streams the body into staging under the byte cap, telling the caller how far it got. */
export async function stream(response: Response, write: Write, maxBytes: number, signal: AbortSignal, report: (bytes: number, total?: number) => void): Promise<void> {
  const body = response.body?.getReader()
  if (body === undefined) throw new SourceError({ code: "UNAVAILABLE", what: "Plaud's audio server sent no data", next: "Retry the export." })
  const total = contentLength(response)
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await bounded(body.read(), signal)
      if (done) return
      bytes += value.byteLength
      if (bytes > maxBytes) {
        throw new SourceError({
          code: "TOO_LARGE",
          what: `the audio grew past maxAudioBytes (${maxBytes}) during the download`,
          next: "Raise the maxAudioBytes plugin option, or export the transcript or note instead.",
        })
      }
      await write(value)
      report(bytes, total)
    }
  } catch (error) {
    void body.cancel().catch(() => undefined)
    if (error instanceof SourceError || signal.aborted || isSystemError(error)) throw error
    throw new SourceError({ code: "UNAVAILABLE", what: "the audio download was interrupted", next: "Retry the export." })
  }
}

/** Settles with `work`, or rejects as soon as the signal aborts, even when `work` ignores the signal. */
function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  let abort = (): void => undefined
  const stopped = new Promise<never>((_resolve, reject) => (abort = () => reject(signal.reason)))
  signal.addEventListener("abort", abort, { once: true })
  return Promise.race([work, stopped]).finally(() => signal.removeEventListener("abort", abort))
}

function contentLength(response: Response): number | undefined {
  const length = Number(response.headers.get("content-length") ?? Number.NaN)
  return Number.isSafeInteger(length) && length >= 0 ? length : undefined
}

function errorCode(error: unknown): string | undefined {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === "string" ? code : undefined
}

/** A filesystem failure: an error with an errno code and the failing syscall. */
function isSystemError(error: unknown): error is Error & { code: string } {
  return error instanceof Error && errorCode(error) !== undefined && typeof (error as { syscall?: unknown }).syscall === "string"
}

function outsideRoots(path: string, roots: readonly string[]): never {
  throw new SourceError({
    code: "PERMISSION_DENIED",
    what: `${path} is outside the export roots (${roots.join(", ")})`,
    next: "Choose a destination inside an export root, or add a folder to the exportRoots plugin option.",
  })
}

function alreadyExists(path: string): never {
  throw new SourceError({
    code: "INPUT_INVALID",
    what: `a file already exists at ${path}`,
    next: "Ask the person whether to replace it; if they agree, plan again with overwrite: true, or choose another destination.",
  })
}
