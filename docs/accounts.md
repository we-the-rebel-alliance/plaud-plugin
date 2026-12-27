# Accounts

Several aliases at once, each signed in separately.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

The profile has no fields.
<!-- /generated:accounts -->

## Sign in

The mechanism is `mcp`: Plaud's own MCP server holds the credentials. OpenCode adds one remote server per alias on the
one endpoint in `src/provider/` (or `options.url`), named `plaud` for `default` and `plaud-<alias>` otherwise. Each has
its own OAuth, so two aliases are two independent sign-ins. Sign in through OpenCode's MCP sign-in, once per alias.

The plugin never receives OpenCode's stored sign-in material: OpenCode stores and refreshes it per server.

## Picking an account

Pass `account: "<alias>"` on a method that takes one. With one alias it may be left out. With more than one and no
account, the call is refused with `ACCOUNT_REQUIRED`, whose next step lists the aliases; an alias the plugin does not
serve is `ACCOUNT_UNKNOWN`.

Cursors are bound to the account. A cursor issued for `work` and passed with `personal` is `CURSOR_INVALID`, never a
silent restart.

## Status

`status` lists every alias in the order the options name them, with `ready`, `needs_sign_in` or `error` and the
signed-in owner. For each ready account it reads the owner from Plaud's `get_current_user`, so the entry names the
person's email, or their name when Plaud gives no email, without a `probe` first. The owner id is `plaud:` followed by
Plaud's exact user id (`id`, or `user_id` when `id` is absent); an email address never substitutes for a missing id,
and an id is never trimmed or case-folded. The raw subject is at most 314 characters so the `plaud:` id stays within
the contract's 320-character owner id. A missing or malformed id leaves the owner out rather than inventing a subject.
A read that fails leaves the owner out rather than failing status. The state comes from OpenCode's own MCP list:
connected or pending is `ready`, a sign-in needed is `needs_sign_in`, and a failed, disabled or otherwise unknown server
state is `error` with a redacted one-line reason.

The owner is kept per account for the pages, and `probe` refreshes one account's owner on demand. `accounts_list`
takes no account and returns every configured alias with its server, non-secret owner or label and `active` state without
mutating active credentials. Disconnecting or revoking one alias clears only that alias's cached owner without affecting
other aliases. Each alias also has a revision that increments when its sign-in is revoked or its verified owner changes;
an export plan binds that revision and the exact verified subject digest, so a different sign-in cannot reuse it.

## Connection display

OpenCode owns the sign-in, the redirect and the account state. The package ships a neutral `presentation.v1.json`
with the provider copy and artwork, and the plugin supplies no sign-in UI of its own. Plaud does not expose its OAuth
scope list to the plugin, so the sidecar has no `scopeDescriptions` dictionary; unknown requested or granted scopes are
shown verbatim and `probe` reports no invented scope list. A callback means verification is pending. A fresh host
observation must match the same host, subject, workspace, provider, alias and attempt before the connection is shown as
connected; a stale callback or a different account fails without showing another account's details.

## Pass-through tools

Plaud's own MCP tools are per server, so one alias's tool never reaches another's: `plaud-work_list_files` is `work`'s
and `plaud-personal_list_files` is `personal`'s. A session fenced to one alias is denied the other's tool with
`PERMISSION_DENIED`.
