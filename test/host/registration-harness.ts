/**
 * A faithful public registration harness around the plugin's real `setup(context, hostRegister)` callback.
 *
 * It loads the extracted packed entry, wires the contract's public `createHostRegistration` with a disposable SQLite
 * execution journal, and implements the OpenCode plugin context doors the plugin and the contract use: MCP server
 * transforms and status, integration connections, durable scratch storage, agent and session permission rules with
 * evaluate hooks and explicit asks, registered tools, RPC handlers and quiet skills. Every raw Plaud MCP tool executor
 * delegates to the fixture factory's actual adapter and records its exact request, order and outcome before and after
 * dispatch. No embedded SDK, model or network is involved.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { createHostExecution, openExecutionJournal } from "@we-the-rebel-alliance/plugin-contract/execution"
import { createHostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import type {
  SyntheticEffectInput,
  SyntheticMcpCall,
  SyntheticProviderContext,
  SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import type { Plugin } from "@opencode/plugin"
import { serverName } from "../../src/provider/client.js"

const ALIASES = ["work", "personal"] as const
const TOOL_NAMES = ["get_current_user", "list_files", "get_file", "get_note", "get_transcript"] as const

type Decision = "approve" | "deny"

interface SessionRecord {
  readonly agent: string
  readonly permissions: readonly PermissionRule[]
}

interface RegisteredTool {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly options?: { readonly namespace?: string; readonly permission?: string; readonly codemode?: boolean | object }
  readonly execute: (input: unknown, call: unknown) => Promise<unknown>
}

interface RpcCallContext {
  readonly signal: AbortSignal
  error(type: string, message: string, data: unknown): Error
}

type RpcHandler = (raw: unknown, call: RpcCallContext) => Promise<unknown>

interface AskRecord {
  readonly order: number
  readonly attemptsBefore: number
  readonly action: string
  readonly resources: readonly string[]
  readonly decision: Decision
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly source?: unknown
}

interface AttemptRecord {
  readonly order: number
  readonly server: string
  readonly account: string
  readonly tool: string
  readonly arguments: unknown
  ok: boolean
  output?: unknown
  error?: string
}

interface MutationRecord {
  readonly order: number
  readonly kind: "storage.set" | "mcp.set" | "mcp.remove" | "mcp.update"
  readonly name: string
  readonly value?: unknown
}

export type RpcResult =
  | { readonly ok: true; readonly answer: Record<string, unknown> }
  | { readonly ok: false; readonly code: string; readonly message: string }

type ToolResult = { readonly ok: true; readonly output: unknown } | { readonly ok: false; readonly code: string; readonly message: string }

export interface RegistrationHarness {
  readonly root: string
  readonly exportRoot: string
  readonly asks: readonly AskRecord[]
  readonly attempts: readonly AttemptRecord[]
  readonly mutations: readonly MutationRecord[]
  readonly effects: readonly SyntheticEffectInput[]
  readonly mcpServers: () => readonly string[]
  readonly mcpServerConfigs: () => Readonly<Record<string, unknown>>
  readonly rpcMethods: () => readonly string[]
  readonly toolIds: () => readonly string[]
  readonly skillIds: () => readonly string[]
  session(permissions?: readonly PermissionRule[]): string
  rpc(method: string, input: unknown, sessionID: string): Promise<RpcResult>
  tool(id: string, input: unknown, sessionID: string): Promise<ToolResult>
  close(): Promise<void>
}

interface RegistrationHarnessOptions {
  readonly entryUrl: string
  readonly root: string
  readonly fixtureSpec: SyntheticProviderFixtureSpec
  readonly state: Record<string, unknown>
  readonly access?: "ask-changes" | "all" | "read-only"
  readonly ask?: (ask: { readonly action: string; readonly resources: readonly string[]; readonly metadata?: Readonly<Record<string, unknown>>; readonly source?: unknown }) => Decision | Promise<Decision>
}

const codeOf = (message: string): string => /^([A-Z][A-Z0-9_]*):/.exec(message)?.[1] ?? "UNAVAILABLE"

function snapshot(value: unknown): unknown {
  return typeof value === "object" && value !== null ? structuredClone(value) : value
}

function readStorage(path: string): Map<string, unknown> {
  if (!existsSync(path)) return new Map()
  const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`the fixture storage at ${path} is not an object`)
  return new Map(Object.entries(parsed as Record<string, unknown>))
}

export async function startRegistrationHarness(options: RegistrationHarnessOptions): Promise<RegistrationHarness> {
  const { root, state, fixtureSpec } = options
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const exportRoot = join(root, "exports")
  mkdirSync(exportRoot, { recursive: true, mode: 0o700 })
  const accounts = fixtureSpec.accounts ?? []
  const credentials = Object.fromEntries(accounts.flatMap((account) => (account.credential === undefined ? [] : [[account.alias, account.credential]])))
  const rawAdapter = fixtureSpec.mcp?.call as ((call: SyntheticMcpCall, context: SyntheticProviderContext) => Promise<unknown>) | undefined
  if (rawAdapter === undefined) throw new Error("the fixture specification has no actual MCP adapter callback")
  const answerAsk = fixtureSpec.answerAsk
  const activeAliases = ALIASES.filter((alias) => accounts.some((account) => account.alias === alias))
  const pluginOptions = {
    access: options.access ?? "ask-changes",
    accounts: Object.fromEntries(activeAliases.map((alias) => [alias, {}])),
    url: "https://mcp.plaud.test/mcp",
    exportRoots: [exportRoot],
  }

  const journal = openExecutionJournal({ path: join(root, "execution.sqlite") })
  const hostExecution = createHostExecution({
    journal,
    authorize(request) {
      return {
        operationId: `op:plaud-fixture:${request.method}:${request.planId ?? request.account}`,
        package: request.package,
        principal: { actor: { kind: "agent", id: "build" }, onBehalfOf: { kind: "person", id: "acct_plaud_fixture" } },
        credential: `credential:${request.account}`,
        policyVersion: "policy:plaud-fixture:1",
        authority: { grantRev: 1, scope: "fixture" },
        authorityExpiresAt: 4_102_444_800_000,
        targets: { package: request.package, plugin: request.plugin, account: request.account, resource: request.action ?? "plugin" },
      }
    },
  })
  const hostRegistration = createHostRegistration({
    execution: hostExecution,
    authenticateInvocation(request) {
      return { sessionID: request.claimedSessionID, agent: "build", consumer: "build", messageID: "msg_plaud_fixture_rpc" }
    },
  })

  const asks: AskRecord[] = []
  const attempts: AttemptRecord[] = []
  const mutations: MutationRecord[] = []
  const effects: SyntheticEffectInput[] = []
  const agents = new Map<string, { id: string; permissions: PermissionRule[] }>([
    ["build", { id: "build", permissions: [{ action: "external_directory", resource: "*", effect: "allow" }] }],
  ])
  const sessions = new Map<string, SessionRecord>()
  let nextSession = 0
  let nextOrder = 0
  let pendingAsks = 0
  const beforeMutation = (kind: MutationRecord["kind"], name: string): void => {
    if (pendingAsks > 0) throw new Error(`the fixture harness refused ${kind} for ${name} while a permission ask was unresolved`)
  }
  const tools = new Map<string, RegisteredTool>()
  const mcpServers = new Map<string, Record<string, unknown>>()
  const skills = new Map<string, unknown>()
  const evaluators: ((event: Record<string, unknown>) => void | Promise<void>)[] = []
  const storagePath = join(root, "host-storage.json")
  const storage = readStorage(storagePath)
  let rpcDefinition: { readonly id: string; readonly methods?: Record<string, unknown> } | undefined
  let rpcHandlers: Record<string, RpcHandler> = {}
  let currentNamespace = "plaud"

  const persistStorage = (): void => {
    const record = Object.fromEntries([...storage.entries()].sort(([left], [right]) => left.localeCompare(right)))
    writeFileSync(storagePath, `${JSON.stringify(record)}\n`, { mode: 0o600 })
  }

  const recordEffect = (input: SyntheticEffectInput): void => {
    effects.push(input)
  }

  for (const alias of activeAliases) {
    const server = serverName(alias)
    for (const tool of TOOL_NAMES) {
      const id = `${server}_${tool}`
      tools.set(id, {
        id,
        name: tool,
        description: `Fixture ${tool}`,
        options: { namespace: server },
        async execute(input, _call) {
          const attempt: AttemptRecord = { order: nextOrder++, server, account: alias, tool, arguments: snapshot(input), ok: false }
          attempts.push(attempt)
          try {
            const output = await rawAdapter(
              { server, account: alias, tool, arguments: input as never },
              {
                state,
                method: `mcp:${tool}`,
                account: alias,
                credentials,
                recordEffect,
              },
            )
            attempt.ok = true
            attempt.output = snapshot(output)
            return { output, content: JSON.stringify(output) }
          } catch (error) {
            attempt.error = error instanceof Error ? error.message : String(error)
            throw error
          }
        },
      })
    }
  }

  const context = {
    app: { version: "2.6.7" },
    options: pluginOptions,
    location: { directory: root, project: { directory: root } },
    storage: {
      async get(key: string) {
        const value = storage.get(key)
        return value === undefined ? undefined : structuredClone(value)
      },
      async set(key: string, value: unknown) {
        beforeMutation("storage.set", key)
        const written = structuredClone(value)
        storage.set(key, written)
        persistStorage()
        mutations.push({ order: nextOrder++, kind: "storage.set", name: key, value: structuredClone(written) })
      },
    },
    agent: {
      async list() {
        return { data: [...agents.values()] }
      },
      async get(input: { readonly agentID: string }) {
        const agent = agents.get(input.agentID)
        if (agent === undefined) throw new Error(`Agent not found: ${input.agentID}`)
        return { data: { permissions: [...agent.permissions] } }
      },
      async transform(callback: (editor: {
        list(): readonly { id: string; permissions: PermissionRule[] }[]
        update(id: string, update: (agent: { id: string; permissions: PermissionRule[] }) => void): void
      }) => void) {
        callback({
          list: () => [...agents.values()],
          update(id, update) {
            const agent = agents.get(id)
            if (agent !== undefined) update(agent)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    tool: {
      async list() {
        return [...tools.values()]
      },
      async transform(callback: (editor: {
        namespace(value: { name: string; description?: string }): void
        add(registration: {
          name: string
          description?: string
          options?: { namespace?: string; permission?: string; codemode?: boolean | object }
          execute: (input: unknown, call: unknown) => Promise<unknown>
        }): void
        list(): readonly RegisteredTool[]
        update(id: string, update: (tool: RegisteredTool) => void): void
        remove?(id: string): void
      }) => void) {
        callback({
          namespace(value) {
            currentNamespace = value.name
          },
          add(registration) {
            const namespace = registration.options?.namespace ?? currentNamespace
            const id = `${namespace}_${registration.name}`
            tools.set(id, {
              id,
              name: registration.name,
              ...(registration.description === undefined ? {} : { description: registration.description }),
              ...(registration.options === undefined ? {} : { options: registration.options }),
              execute: registration.execute,
            })
          },
          list: () => [...tools.values()],
          update(id, update) {
            const existing = tools.get(id)
            if (existing === undefined) return
            const copy: { -readonly [K in keyof RegisteredTool]: RegisteredTool[K] } = { ...existing }
            update(copy)
            tools.set(id, copy)
          },
          remove(id) {
            tools.delete(id)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    skill: {
      async transform(callback: (editor: { add(skill: { id: string }): void }) => void) {
        callback({
          add(skill) {
            skills.set(skill.id, skill)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    integration: {
      async transform(callback: (editor: Record<string, unknown>) => void) {
        callback({})
        return { dispose: async () => undefined }
      },
      async reload() {
        return undefined
      },
      async list() {
        return { data: [] }
      },
      connection: {
        async active(integrationID: string) {
          if (!mcpServers.has(integrationID)) return undefined
          return { type: "credential", id: `fixture-credential-${integrationID}`, label: `Fixture ${integrationID}` }
        },
        async resolve() {
          return undefined
        },
        async status() {
          return undefined
        },
      },
    },
    mcp: {
      async transform(callback: (editor: {
        get(name: string): Record<string, unknown> | undefined
        set(name: string, config: Record<string, unknown>): void
        remove(name: string): void
        update(name: string, update: (config: Record<string, unknown>) => void): void
        list(): readonly [string, Record<string, unknown>][]
      }) => void) {
        callback({
          get: (name) => mcpServers.get(name),
          set: (name, config) => {
            beforeMutation("mcp.set", name)
            const copy = structuredClone(config)
            mcpServers.set(name, copy)
            mutations.push({ order: nextOrder++, kind: "mcp.set", name, value: structuredClone(copy) })
          },
          remove: (name) => {
            beforeMutation("mcp.remove", name)
            if (mcpServers.delete(name)) mutations.push({ order: nextOrder++, kind: "mcp.remove", name })
          },
          update: (name, update) => {
            beforeMutation("mcp.update", name)
            const existing = mcpServers.get(name)
            if (existing === undefined) return
            const copy = structuredClone(existing)
            update(copy)
            mcpServers.set(name, copy)
            mutations.push({ order: nextOrder++, kind: "mcp.update", name, value: structuredClone(copy) })
          },
          list: () => [...mcpServers.entries()],
        })
        return { dispose: async () => undefined }
      },
      async reload() {
        return undefined
      },
      async list() {
        return {
          location: { directory: root },
          data: [...mcpServers.keys()].map((name) => ({
            name,
            status: { status: "connected" },
            integrationID: name,
            config: mcpServers.get(name),
          })),
        }
      },
    },
    session: {
      async get(input: { readonly sessionID: string }) {
        const session = sessions.get(input.sessionID)
        if (session === undefined) throw new Error(`Session not found: ${input.sessionID}`)
        return { agent: session.agent, permissions: [...session.permissions] }
      },
    },
    permission: {
      async hook(eventName: string, callback: (event: Record<string, unknown>) => void | Promise<void>) {
        if (eventName === "evaluate") evaluators.push(callback)
        return {
          dispose: async () => {
            const index = evaluators.indexOf(callback)
            if (index >= 0) evaluators.splice(index, 1)
          },
        }
      },
      async assert(input: {
        readonly sessionID: string
        readonly agent?: string
        readonly action: string
        readonly resources: readonly string[]
        readonly metadata?: Readonly<Record<string, unknown>>
        readonly source?: unknown
      }) {
        const session = sessions.get(input.sessionID)
        if (session === undefined) throw new Error("Permission denied: unknown session")
        const agent = agents.get(input.agent ?? session.agent)
        if (agent === undefined) throw new Error(`Permission denied: unknown agent ${input.agent ?? session.agent}`)
        const rules = [...agent.permissions, ...session.permissions]
        let effect = "allow"
        for (const resource of input.resources.length === 0 ? ["*"] : input.resources) {
          const resourceEffect = evaluate(rules, input.action, resource)
          if (resourceEffect === "deny") effect = "deny"
          else if (resourceEffect === "ask" && effect !== "deny") effect = "ask"
        }
        const event: Record<string, unknown> = {
          action: input.action,
          resources: [...input.resources],
          effect,
          sessionID: input.sessionID,
          agent: input.agent ?? session.agent,
          ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
          ...(input.source === undefined ? {} : { source: input.source }),
        }
        for (const hook of evaluators) await hook(event)
        effect = String(event["effect"])
        if (effect === "ask") {
          const attemptsBefore = attempts.length
          pendingAsks += 1
          let decision: Decision
          try {
            decision = await (options.ask?.({
              action: input.action,
              resources: input.resources,
              metadata: input.metadata,
              source: input.source,
            }) ?? answerAsk?.({ action: input.action, resources: [...input.resources], probe: "normal" }) ?? "approve")
          } finally {
            pendingAsks -= 1
          }
          const order = nextOrder++
          asks.push({
            order,
            attemptsBefore,
            action: input.action,
            resources: [...input.resources],
            decision,
            ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
            ...(input.source === undefined ? {} : { source: input.source }),
          })
          if (decision !== "approve") throw new Error(`Permission denied: ${input.action}`)
          return
        }
        if (effect === "deny") throw new Error(`Permission denied: ${input.action}`)
      },
    },
    rpc: {
      async register(definition: { readonly id: string; readonly methods?: Record<string, unknown> }, handlers: Record<string, RpcHandler>) {
        rpcDefinition = definition
        rpcHandlers = handlers
        return { events: { emit: async () => undefined }, dispose: async () => undefined }
      },
    },
  }

  const loaded = (await import(options.entryUrl)) as { readonly default?: Plugin.Plugin }
  if (loaded.default === undefined || typeof loaded.default.setup !== "function") throw new Error("the packed entry exported no plugin definition")
  const setup = loaded.default.setup as unknown as (context: unknown, hostRegister?: unknown) => Promise<(() => void | Promise<void>) | void> | (() => void | Promise<void>) | void
  const cleanup = await setup(context, hostRegistration.register)
  const pluginCleanup = typeof cleanup === "function" ? cleanup : undefined

  return {
    root,
    exportRoot,
    asks,
    attempts,
    mutations,
    effects,
    mcpServers: () => [...mcpServers.keys()].sort(),
    mcpServerConfigs: () => Object.fromEntries([...mcpServers.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([name, config]) => [name, structuredClone(config)])),
    rpcMethods: () => Object.keys(rpcDefinition?.methods ?? {}).sort(),
    toolIds: () => [...tools.keys()].sort(),
    skillIds: () => [...skills.keys()].sort(),
    session(permissions = []) {
      const id = `ses_fixture_${++nextSession}`
      sessions.set(id, { agent: "build", permissions })
      return id
    },
    async rpc(method, input, sessionID) {
      const handler = rpcHandlers[method]
      if (handler === undefined) return { ok: false, code: "UNAVAILABLE", message: `no RPC method ${method}` }
      try {
        const answer = await handler(
          { sessionID, input },
          {
            signal: new AbortController().signal,
            error(type, message, data) {
              return Object.assign(new Error(message), { type, data })
            },
          },
        )
        if (answer instanceof Error && typeof (answer as { readonly type?: unknown }).type === "string") {
          const data = (answer as { readonly data?: Record<string, unknown> }).data
          const code = typeof data?.["code"] === "string" ? data["code"] : codeOf(answer.message)
          return { ok: false, code, message: answer.message }
        }
        return { ok: true, answer: (answer ?? {}) as Record<string, unknown> }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const data = (error as { readonly data?: Record<string, unknown> } | undefined)?.data
        const code = typeof data?.["code"] === "string" ? data["code"] : codeOf(message)
        return { ok: false, code, message }
      }
    },
    async tool(id, input, sessionID) {
      const tool = tools.get(id)
      if (tool === undefined) return { ok: false, code: "UNAVAILABLE", message: `no tool ${id}` }
      const session = sessions.get(sessionID)
      if (session === undefined) return { ok: false, code: "UNAVAILABLE", message: `no session ${sessionID}` }
      try {
        const result = await tool.execute(input, {
          sessionID,
          agent: session.agent,
          messageID: "msg_plaud_fixture_tool",
          id: `call_plaud_fixture_${Date.now()}`,
          signal: new AbortController().signal,
          codemode: false,
          progress: async () => undefined,
        })
        const output = result !== null && typeof result === "object" && "output" in result ? (result as { output: unknown }).output : result
        return { ok: true, output }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const data = (error as { readonly data?: Record<string, unknown> } | undefined)?.data
        const code = typeof data?.["code"] === "string" ? data["code"] : codeOf(message)
        return { ok: false, code, message }
      }
    },
    async close() {
      await pluginCleanup?.()
      try {
        journal.close()
      } catch {
        // The journal may already be closed by a failed setup.
      }
    },
  }
}
