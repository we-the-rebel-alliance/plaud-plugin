/**
 * `accounts_list`: every configured Plaud account alias, in the options' order, without mutating active credentials.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { serverName } from "../provider/client.js"
import type { AccountListEntry, HandlerRuntime } from "./runtime.js"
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

/** `accounts_list`: list every configured alias with its server, non-secret owner/label and active state. */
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
      const accounts = await Promise.all(runtime.accounts.map((profile) => entryFor(runtime, profile.alias)))
      return { accounts, trust: TRUST }
    },
  }
}
