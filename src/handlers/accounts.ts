/**
 * Account handlers: `accounts_list`, `accounts_add`, and `accounts_remove`.
 *
 * `accounts_list` returns every configured static and dynamic Plaud account alias without mutating credentials.
 * `accounts_add` and `accounts_remove` manage dynamic accounts stored in `ctx.storage` via `createDynamicAccountsManager`
 * and use the contract's `ACCOUNTS_ADD_SCHEMA` / `ACCOUNTS_REMOVE_SCHEMA` directly.
 */
import {
  ACCOUNTS_ADD_SCHEMA,
  ACCOUNTS_REMOVE_SCHEMA,
  type DynamicAccountAddInput,
  type DynamicAccountErrorCode,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError, TRUST, type ErrorCode } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { serverName } from "../provider/client.js"
import { currentAccounts, type AccountListEntry, type HandlerRuntime } from "./runtime.js"
import { EMPTY, refuseInput } from "./shared.js"

/** Strict answer schema for `accounts_list`. */
export const ACCOUNTS_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          server: { type: "string", minLength: 1 },
          integrationID: { type: "string", minLength: 1 },
          credentialID: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          owner: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "server", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
}

/** Strict answer schema for `accounts_add` (no `undefined` properties). */
const ACCOUNTS_ADD_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    addedAt: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    ownerId: { type: "string", minLength: 1 },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "addedAt", "problems"],
  additionalProperties: false,
}

/** Strict answer schema for `accounts_remove` (no `undefined` properties). */
const ACCOUNTS_REMOVE_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    removed: { type: "boolean", enum: [true] },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "removed", "problems"],
  additionalProperties: false,
}

const DYNAMIC_ERROR_CODE: Readonly<Record<DynamicAccountErrorCode, ErrorCode>> = {
  ACCOUNT_UNKNOWN: "ACCOUNT_UNKNOWN",
  ACCOUNT_INVALID: "INPUT_INVALID",
  ACCOUNT_DUPLICATE: "INPUT_INVALID",
  ACCOUNT_STATIC: "PERMISSION_DENIED",
  UNSUPPORTED: "OPTIONS_INVALID",
}

function throwDynamicError(error: { readonly code: DynamicAccountErrorCode; readonly what: string; readonly next: string }): never {
  throw new SourceError({ code: DYNAMIC_ERROR_CODE[error.code], what: error.what, next: error.next })
}

async function entryFor(runtime: HandlerRuntime, alias: string): Promise<AccountListEntry> {
  if (runtime.accountDetails !== undefined) return runtime.accountDetails(alias)
  const signal = await runtime.accountSignal(alias).catch(() => ({ state: "error" as const }))
  const cachedOwner = runtime.owners.get(alias)
  return {
    account: alias,
    server: serverName(alias),
    ...(cachedOwner === undefined ? {} : { owner: cachedOwner.label }),
    active: signal.state === "ready",
  }
}

/** `accounts_list`: list every configured static and dynamic alias with its server, non-secret owner/label and active state. */
export function accountsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List every configured Plaud account alias with its server name, non-secret owner or label and whether its sign-in is active. " +
      "Takes no input and no account; does not change credentials.",
    input: EMPTY,
    output: ACCOUNTS_SCHEMA,
    async run(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const extra = Object.keys(input)
      if (extra.length > 0) {
        refuseInput([`accounts_list takes no input fields; remove ${extra.join(", ")}`])
      }
      const accounts = await Promise.all(currentAccounts(runtime).map((profile) => entryFor(runtime, profile.alias)))
      return { accounts, trust: TRUST }
    },
  }
}

/** `accounts_add`: add a dynamic Plaud account alias and reload the host MCP servers without restarting the plugin. */
export function accountsAddHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Add a dynamic Plaud account alias and register its MCP server without restarting the plugin. " +
      "Input: optional alias, profile, label and ownerId. Generates an opaque alias when omitted; stores no credential.",
    input: ACCOUNTS_ADD_SCHEMA,
    output: ACCOUNTS_ADD_OUTPUT_SCHEMA,
    async run(input) {
      if (runtime.dynamicAccounts === undefined) {
        throw new SourceError({
          code: "OPTIONS_INVALID",
          what: "dynamic account management is not configured in this runtime",
          next: "Enable dynamic accounts in plugin setup before calling accounts_add.",
        })
      }
      const result = await runtime.dynamicAccounts.add((input ?? {}) as DynamicAccountAddInput)
      if (!result.ok) throwDynamicError(result)
      return result.value
    },
  }
}

/** `accounts_remove`: remove a dynamic Plaud account alias and reload the host MCP servers without disturbing sibling accounts. */
export function accountsRemoveHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Remove a dynamic Plaud account alias and unregister its MCP server without disturbing other accounts. " +
      "Input: alias of the dynamic account to remove. Static options.accounts aliases cannot be removed here.",
    input: ACCOUNTS_REMOVE_SCHEMA,
    output: ACCOUNTS_REMOVE_OUTPUT_SCHEMA,
    async run(input) {
      if (runtime.dynamicAccounts === undefined) {
        throw new SourceError({
          code: "OPTIONS_INVALID",
          what: "dynamic account management is not configured in this runtime",
          next: "Enable dynamic accounts in plugin setup before calling accounts_remove.",
        })
      }
      const raw = input as Readonly<Record<string, unknown>>
      if (typeof raw["alias"] !== "string") refuseInput(["alias is required"])
      const result = await runtime.dynamicAccounts.remove({ alias: raw["alias"] })
      if (!result.ok) throwDynamicError(result)
      return result.value
    },
  }
}
