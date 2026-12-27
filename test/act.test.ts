/**
 * The export action through the contract's actual `act()`, preview and commit, against the plugin's real `register`
 * and handlers. The synthetic host is in-process: no OpenCode server, network service, credential or provider is
 * involved. The grant verifier's public key and single-use store are wired here as the host integration supplies them.
 */
import { generateKeyPairSync } from "node:crypto"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { act, type ActHost, type ActGrant } from "@we-the-rebel-alliance/plugin-contract/act"
import { evaluate, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { createHostExecution, openExecutionJournal } from "@we-the-rebel-alliance/plugin-contract/execution"
import { manifestHash, type InstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createHostRegistration, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, it } from "vitest"
import { handlersFor } from "../src/handlers/index.js"
import { manifest, packageName, version } from "../src/manifest.js"
import { tempDir } from "./temp-dirs.js"
import { runtimeFor } from "./support/handlers.js"

const NOW_SECONDS = 1_800_000_000

interface RpcCall {
  readonly signal: AbortSignal
  error(type: string, message: string, data: unknown): Error
}

type RpcHandler = (input: unknown, call: RpcCall) => Promise<unknown>

/** A synthetic, in-process host for `register`, its RPC door and `act()`. */
function syntheticHost() {
  const agents = [{ id: "build", permissions: [] as PermissionRule[] }]
  const sessions = new Map<string, { readonly agent: string; readonly permissions: readonly PermissionRule[] }>()
  let handlers: Record<string, RpcHandler> = {}
  let nextSession = 0
  const rulesFor = (sessionID: string, agentID?: string) => {
    const session = sessions.get(sessionID)
    const agent = agents.find((item) => item.id === (agentID ?? session?.agent))
    return [...(agent?.permissions ?? []), ...(session?.permissions ?? [])]
  }
  const context = {
    options: { accounts: { work: {}, personal: {} }, access: "all" },
    agent: {
      async list() {
        return { data: agents }
      },
      async transform(callback: (editor: { list(): typeof agents; update(id: string, update: (agent: { permissions: PermissionRule[] }) => void): void }) => void) {
        callback({
          list: () => agents,
          update(id, update) {
            const agent = agents.find((item) => item.id === id)
            if (agent !== undefined) update(agent)
          },
        })
        return { dispose: async () => undefined }
      },
      async get(input: { readonly agentID: string }) {
        const agent = agents.find((item) => item.id === input.agentID)
        if (agent === undefined) throw Object.assign(new Error(`Agent not found: ${input.agentID}`), { _tag: "Agent.NotFoundError" })
        return { data: { permissions: agent.permissions } }
      },
    },
    tool: {
      async transform() {
        return { dispose: async () => undefined }
      },
    },
    session: {
      async get(input: { readonly sessionID: string }) {
        const session = sessions.get(input.sessionID)
        if (session === undefined) throw Object.assign(new Error(`Session not found: ${input.sessionID}`), { _tag: "Session.NotFoundError" })
        return session
      },
    },
    permission: {
      async hook() {
        return { dispose: async () => undefined }
      },
      async assert(input: { readonly sessionID: string; readonly agent?: string; readonly action: string; readonly resources: readonly string[] }) {
        const rules = rulesFor(input.sessionID, input.agent)
        for (const resource of input.resources.length === 0 ? ["*"] : input.resources) {
          if (evaluate(rules, input.action, resource) !== "allow") throw new Error(`Permission denied: ${input.action}`)
        }
      },
    },
    rpc: {
      async register(definition: { readonly id: string }, registered: Record<string, RpcHandler>) {
        if (definition.id !== "plaud") throw new Error(`unexpected RPC id ${definition.id}`)
        handlers = registered
        return { events: { emit: async () => undefined }, dispose: async () => undefined }
      },
    },
  } as unknown as RegisterContext

  const host: ActHost = {
    async openSession({ rules }) {
      const sessionID = `ses_${++nextSession}`
      sessions.set(sessionID, { agent: "build", permissions: rules })
      return { sessionID, close: async () => void sessions.delete(sessionID) }
    },
    async status() {
      return { name: "plaud", accounts: [{ alias: "work", state: "ready" }, { alias: "personal", state: "ready" }] }
    },
    async call({ method, sessionID, input, grant, consumer }) {
      const handler = handlers[method]
      if (handler === undefined) throw new Error(`no RPC method ${method}`)
      const result = await handler(
        {
          sessionID,
          input,
          ...(grant === undefined ? {} : { grant }),
          ...(consumer === undefined ? {} : { consumer }),
        },
        {
          signal: new AbortController().signal,
          error: (type, message, data) => Object.assign(new Error(message), { type, data }),
        },
      )
      if (result instanceof Error && typeof (result as { readonly type?: unknown }).type === "string") throw result
      return result
    },
  }
  return { context, host }
}

describe("plaud.export through the contract's act()", () => {
  it("previews the plan without fabricating bytes and commits through a verified grant to the exact file", async () => {
    const root = tempDir("plaud-act-")
    try {
      const runtime = runtimeFor({ exportRoots: [root], location: { directory: root, project: { directory: root } } })
      const { context, host } = syntheticHost()
      const { publicKey, privateKey } = generateKeyPairSync("ed25519")
      const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString()
      const spent = new Set<string>()
      const consumer = "plaud.trial"
      const journal = openExecutionJournal({ path: join(root, "execution.sqlite") })
      const hostExecution = createHostExecution({
        journal,
        authorize(request) {
          return {
            operationId: `op:act:${request.method}:${request.planId ?? "preview"}`,
            package: request.package,
            principal: { actor: { kind: "agent", id: "build" }, onBehalfOf: { kind: "person", id: "acct_act_test" } },
            credential: `credential:${request.account}`,
            policyVersion: "policy:act:1",
            authority: { grantRev: 1, scope: "act-test" },
            authorityExpiresAt: 4_102_444_800_000,
            targets: { package: request.package, plugin: request.plugin, account: request.account, resource: request.action ?? "plugin" },
          }
        },
      })
      const hostRegistration = createHostRegistration({
        execution: hostExecution,
        authenticateInvocation(request) {
          return { sessionID: request.claimedSessionID, agent: "build", consumer, messageID: "msg_act_rpc" }
        },
      })
      const registration = await hostRegistration.register(context, manifest, handlersFor(runtime), {
        telemetry: { version },
        grant: {
          keys: { keys: { host_test: publicPem } },
          audience: packageName,
          store: {
            async consume(claims) {
              if (spent.has(claims.jti)) return false
              spent.add(claims.jti)
              return true
            },
          },
          now: () => NOW_SECONDS,
        },
      })
      try {
        const installed: InstalledManifest = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
        const grant: ActGrant = { consumer, action: "plaud.export", account: "work", manifestHash: installed.hash }
        const destination = join(root, "chosen", "note.md")

        const preview = await act(host, {
          installed,
          action: "plaud.export",
          grant,
          consumer,
          phase: "preview",
          input: { recordingId: "w-1", kind: "note", destination },
        })
        expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
        if (!preview.ok || preview.phase !== "preview") return
        expect(preview.preview.method).toBe("export")
        expect(preview.preview.planId).toBeTruthy()
        expect(preview.preview.output).toEqual({ account: "work", recordingId: "w-1", kind: "note", path: destination, overwrite: false })
        expect(existsSync(destination)).toBe(false)
        expect((runtime.provider as unknown as { calls: unknown[] }).calls).toEqual([{ account: "work", tool: "get_current_user", args: {} }])

        const grantToken = signGrant({
          key: privateKey,
          kid: "host_test",
          audience: packageName,
          consumer,
          capability: "plaud.export",
          account: "work",
          act: "plaud.export",
          input: { planId: preview.preview.planId },
          manifest: installed.hash,
          iat: NOW_SECONDS,
          exp: NOW_SECONDS + 60,
          jti: "grant_1",
          cfm: true,
        })
        const commit = await act(host, {
          installed,
          action: "plaud.export",
          grant,
          consumer,
          phase: "commit",
          planId: preview.preview.planId,
          grantToken,
        })
        expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
        if (!commit.ok || commit.phase !== "commit") return
        const output = commit.result.output as { path: string; bytes: number; sha256: string }
        expect(output.path).toBe(destination)
        expect(output.bytes).toBe(Buffer.byteLength(readFileSync(destination)))
        expect(output.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(readFileSync(destination, "utf8")).toContain("## Summary")
        expect(Object.keys(output).sort()).toEqual(["bytes", "path", "sha256"])
      } finally {
        await registration.dispose()
        journal.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
