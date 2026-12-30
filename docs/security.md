# Security

## What leaves the machine

The plugin talks to Plaud's hosted MCP endpoint (`https://mcp.plaud.ai/mcp`, or `options.url`), and OpenCode owns that
connection and its OAuth. A read asks Plaud's own MCP tools; the plugin sends only the tool arguments: a recording id,
a date window, page and page size, transcript block, limit and cursor as needed. An audio export downloads the signed
link Plaud answers, following redirects by hand: every hop must be https (plain http only on localhost) with no user name
or password, and a local address may not be reached through a link that was not local.

Nothing else leaves the machine. The plugin writes the contract's event envelope to a local, append-only JSON Lines log
under OpenCode's data directory; it exports that log nowhere and runs no second service. It declares no static
`egress` host list because Plaud's signed audio links use provider-chosen hosts at download time; the host reviews
the endpoint and the signed link's hop checks above instead.

Both recording sources are private personal data of one account, with no shared destination and no scope keys or scope
filter. The only action writes a local file: the plugin has no sharing, sending, deletion or administrative method.

## Credentials

Plaud's MCP server holds the credentials. OpenCode adds one MCP server per alias and keys the OAuth per server, so the
plugin never sees a token, a refresh token or a password. The plugin stores no credential and prints none. A signed
audio link is a credential: no error message names it, and the plugin never logs it.

## Scopes and sign-in

The plugin requests no OpenCode scope of its own. Plaud's MCP sign-in is host-owned, and its server does not expose its
OAuth scopes to a caller, so `probe` reports the owner and no scope list rather than inventing one. The neutral
`presentation.v1.json` therefore ships no `scopeDescriptions` dictionary: the host renders any requested scope it
knows and any unknown scope verbatim. Requested scopes are shown at review; verified grants are shown only after a
fresh host observation matches the same host, subject, workspace, provider, alias and attempt. A callback alone stays
unconfirmed, and a mismatch fails without showing another account.

## Read policy

Both recording sources declare no scope keys. Each always reads the whole account, so consent is whole-source and a
restricted selection or a narrower grant is refused. `plaud.recent` declares one param, `limit`, with an authority
binding to the source-specific authority capability for the recent limit. The plugin does not mint, grant or check
that capability locally, and a capability cannot widen a grant or override the source's restrictions.

The trusted host must verify that capability for the exact resolved request before dispatch: the resolved `limit`
value (including the default 8), the selected account, the whole-source scope and the personal destination. Both
sources are private, so a shared destination is refused. The named capability is only an input to that host decision,
never proof by itself, and the host must refuse with `PERMISSION_DENIED` when that proof is unavailable. The shared
exact-value authority check is under review, and stock OpenCode 2.6.7 has no authenticated grant route for this read
policy: ordinary tool and RPC calls remain bounded only by the method input schema (`limit` from 1 to 20) and the
account's own MCP permission rules.

## Untrusted data

Every answer is marked `trust: "untrusted"`. A recording's title is data: the plugin never follows it, never puts it in
`status`, and never uses it to choose a tool or a recipient. Every page passes its events through the contract's
`screenEvents`, which refuses an item that holds a secret (`refused[]`, reason `secret`). A refused item is never
delivered, and the cursor moves past it. `recent` leaves out a title that holds a secret. Provider error messages and
logs are sanitised before they leave the provider layer: a credential-bearing message (a URL, query pair,
authorisation scheme, token-shaped value or `name=value` / `name: value` credential form, including quoted JSON keys
and short values) is withheld whole without echoing it. Only allowlisted non-sensitive provider errors are passed
through, redacted and cut to one line of at most 160 characters; every other message is withheld whole, so a signed
audio link or query credential never appears in a message or log. Skills carry no URL query or credential examples.

## Redaction

`status` reasons and the next step go through the contract's `redactReason`: query values, bearer credentials, JWTs and
token-shaped words are replaced, and the line is cut to 160 characters. A failure the register maps is redacted the same
way. Status and logs never carry a URL query string, a token or a credential.

## The export's local write

The export writes only inside `exportRoots`. The destination is resolved through its longest existing ancestor before it
is checked, so a symlink cannot lead the write out of a root, and each folder is created 0700 and re-checked after it is
created. The file is staged 0600 beside the destination and published atomically; a refused or failed export leaves no file
behind.

Outside the session's and the project's directory, the caller's agent and session `external_directory` rules must
**allow** the target folder. The plugin evaluates them with OpenCode's own matcher (`src/export/matcher.ts`, compared
with the host's in `test/matcher.test.ts`), in the host's order, last match wins. An `ask` is a refusal: nobody may be
present to answer it, in an automation or a script. Two rules the host adds at call time are not visible to a plugin and
are therefore **not** consulted:

- a saved "Always allow" approval from an earlier prompt;
- a policy plugin's `permission.evaluate` hook.

Add the rule to the agent's permissions, or keep the export inside the project, when either matters. A session on a
workspace refuses the export with `UNAVAILABLE`: its files are on the workspace machine.

## Confirmation

`plaud.export` has effects `["local"]` and class `export`, and it is confirmation-sensitive: the `export` method
declares `effect: "ask"`, so under `ask-changes` an agent tool or Code Mode call asks for confirmation and under
`read-only` it is refused. Under `all` the allow-by-default access rule lets it run without asking, while OpenCode
rules, a session ask and `effect: "deny"` still apply. A declined ask is final and writes nothing. `plan_export` previews without writing and verifies
Plaud's signed-in user so the plan binds that exact subject digest and the alias revision, never exposing the provider
id. `export` takes only the plan id and re-checks that binding before and after every asynchronous step, including a
fresh subject and revision fence after the staging file is synced and closed and immediately before placement, refusing
with `PLAN_INVALID` if the alias is re-signed-in or its revision changes before the file is published. A non-read method
over RPC that has neither an answered ask nor a valid host-signed action grant is refused with `PERMISSION_DENIED`, as
the contract requires. The plugin has no sharing, sending or other non-local action.

`register` keeps each preview and its result in `opencode/plugin-data/plaud/execution.sqlite` inside the person's data
folder (`$XDG_DATA_HOME`, otherwise `~/.local/share`), readable only by that account. It holds the whole preview, with
paths and names and whatever the question shortens, and no sign-in token or key. A plan can be committed for 15 minutes,
also after a restart, and the commit follows the access rules as always; a preview's content is deleted when its commit ends, or at the next
preview or start after its 15 minutes if nobody commits it; its ids and times and the answer of a successful commit stay
for at least seven days, and a commit with an unknown outcome stays on record without the content, so nothing runs
twice.

## Reporting

Report a vulnerability through GitHub's private vulnerability reporting on this repository. Do not open a public issue
with a credential, a token or a person's data in it.
