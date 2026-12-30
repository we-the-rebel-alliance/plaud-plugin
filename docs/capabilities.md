# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `accounts_add` | admin | none | none |
| `accounts_remove` | admin | none | none |
| `probe` | read | optional | `get_current_user` |
| `events_list` | read | optional | `get_current_user`, `list_files` |
| `recent` | read | optional | `list_files` |
| `plan_export` | read | optional | `get_current_user` |
| `export` | export | optional | `get_current_user`, `get_file`, `get_note`, `get_transcript` |
| `mcp:get_current_user` | read | none | none |
| `mcp:get_file` | read | none | none |
| `mcp:get_note` | read | none | none |
| `mcp:get_transcript` | read | none | none |
| `mcp:list_files` | read | none | none |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `plaud.recordings` | events | `meeting` | `events_list` | meeting | true | `get_current_user`, `list_files` | free |
| `plaud.recent` | snapshot | `list` | `recent` | meeting | true | `list_files` | free |

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `plaud.export` | local | `plan_export` | `export` |

### Bus events

None.
<!-- /generated:capabilities -->

## Notes

- **`status`** takes no account. It reports the plugin's version, the OpenCode host range, one entry per alias with its
  signed-in owner, the agents whose rules lack the generated access rules, and one next step. It reads each ready
  account's owner from Plaud's `get_current_user`: the email, or the name when Plaud gives no email. A read that fails
  leaves the owner out rather than failing status. It carries no recording and no credential.
- **`probe`** reads one account's owner from Plaud's `get_current_user`, under the `plaud:` scheme. It reads no
  recording. The owner is kept per account, so `status` and every page name the same one.
- **`accounts_list`** takes no account and returns every configured alias with its server, non-secret owner or label
  and `active` state, without mutating active credentials.
- **`events_list`** reads `plaud.recordings` for one account, oldest first: one event per recording, kind `meeting`,
  with its title, start (UTC) and length. A recording is listed once it started six hours ago, and a page reads two
  weeks back for recordings that reached Plaud after the cursor passed their start. A recording whose title holds a
  secret is refused for good (`refused[]`), and the cursor moves past it. A recording that reached Plaud later than the
  lookback answers `gap: { reason: "expired", since }` once. A recording before the lookback whose upload time
  (`created_at`) is absent is refused rather than assumed to predate the cursor. When a cursor has advanced past the
  history its re-read window covers, the page answers `gap: { reason: "window-truncated", since }` once from the
  cursor's floor, so a consumer re-reads that history instead of assuming it was verified.
- **`recent`** reads `plaud.recent`, a `list` snapshot: the newest recordings of one account from the last 40 days,
  newest first, one line each, ordered and displayed by its start time, or its upload time when no start is given. It
  asks for the whole window first and reads one UTC day at a time only when Plaud repeats a page. It makes at most 5
  requests, and the last item carries a `note` when there may be more recordings. Its one declared param is `limit` (whole number 1 to 20, default 8), bound to the host-verified authority
  capability for the recent limit; the read policy resolves the default 8 and requires that capability for the exact
  request. An
  out-of-bounds or unknown param is refused before reading Plaud. An opaque recording id is never truncated: an id too
  long for the list schema is left out, and a title that holds a secret is left out. It is the read a Home tile or a
  quick glance uses.
- **`plan_export`** previews the `plaud.export` action and writes nothing. It reads only Plaud's signed-in user
  (`get_current_user`) to bind the exact verified subject digest and alias revision, without exposing the provider id,
  reads no recording, and names the resolved account alias and the canonical file the commit writes (`..` resolved and
  symlinked ancestors followed): `account`, `recordingId`, `kind`, the block for a transcript, the path and whether it
  overwrites. It never fabricates the future size or hash.
- **`export`** commits that plan. It takes only `{ planId }`, declares `effect: "ask"` (so `ask-changes` asks for confirmation, `all` allows it by default and `read-only` refuses it), re-checks the plan's account,
  bound subject and alias revision before and after its asynchronous reads, re-checks that the destination is still
  the canonical target inside an export root, re-checks the destination's `external_directory` gate, and writes that
  exact file: audio as the recording's MP3, a transcript block or the note tabs as Markdown. A changed sign-in or
  alias revision is `PLAN_INVALID`. It answers the path, size and SHA-256, never the content, and a failed read leaves
  no file behind. The action's output schema covers both the preview plan fields and the commit receipt.
- **The pass-through `mcp:<tool>` rows** are Plaud's own MCP tools, declared so a consumer knows they are reads and the
  access rules cover them per alias. The vendor's server owns them; this plugin registers no handler and no proxy for
  any of them.
- **`plaud.recordings`** is an events source of `meeting` events with category `meeting`, private and free, at most
  256 KB per page. It declares no scope keys: consent is whole-source, and a restricted selection or a narrower grant
  is refused. It has no scope filter and no push signal: Plaud lists every recording of the account, and the plugin
  never narrows that by a filter of its own or claims a nudge.
- **`plaud.recent`** is a `meeting` snapshot source with output `list`; it reads the last 40 days. It is private,
  free, pull only, declares no scope keys, and takes one declared param, `limit`, bound to the authority capability
  for the recent limit.
- **One action, effect `local`, irreversible:** `plaud.export`, previewed by `plan_export` and committed by the
  confirmation-sensitive `export`. Nothing leaves the provider's account except the bytes written to the person's own
  disk; nothing is shared.
- **No bus events.** Plaud's server has no write tool, so the plugin never learns that a source changed, and its only
  write is the local export, which changes no source. `events` is therefore empty; there is no `changed` nudge to send.
