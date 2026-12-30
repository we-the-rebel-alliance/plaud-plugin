# Exporting a recording

An export writes one recording to one file: its audio, one block of its transcript, or its note tabs as Markdown.
Nothing is read into the conversation; the plugin answers the file's path, size and SHA-256, never the content.

## Plan, then commit

An export is two calls, and the second one writes exactly what the first one named.

```js
const plan = await tools.plaud.plan_export({
  account: "work",
  recordingId: "rec-1",
  kind: "transcript",
  block: "transaction",
})

// plan.output.account is the resolved account; plan.output.path is the canonical file the commit writes.
const written = await tools.plaud.export({ planId: plan.planId })
// written.output is { path, bytes, sha256 }, with the same path.
```

- `plan_export` is a read: it checks the input, resolves the destination and writes nothing. It reads no recording; it
  reads Plaud's signed-in user (`get_current_user`) to bind the plan to that exact subject and the alias revision.
- `export` takes only the plan id. It re-checks the plan and that binding before and after its asynchronous reads,
  verifies a fresh subject and revision fence after fsync and close immediately before placement, re-reads the
  destination's gate, downloads or renders the bytes, and publishes the file atomically. A changed sign-in or alias
  revision refuses the plan with `PLAN_INVALID`. A refused or failed export leaves no file behind and keeps prior
  files.
- A plan commits once and expires 15 minutes after it was made. A completed plan returns its first answer again
  without writing again; an in-flight, failed or expired plan is `PLAN_USED` or `PLAN_INVALID`, so plan again.

Show the person `plan.output.path` before the commit. At `ask-changes` the export asks for confirmation; at `all` it
runs without asking unless an OpenCode rule or `effect: "deny"` says otherwise; at `read-only` it is refused.

## What the plan names

| Field | Meaning |
|---|---|
| `recordingId` | The recording's id, from `recent` or from Plaud's own `list_files`. |
| `kind` | `audio`, `transcript` or `note`. |
| `block` | A transcript's block: `transaction` (the default), `transaction_polish`, `outline` or `mark_memo`. It is refused for another kind. |
| `destination` | An absolute file path inside an export root. Leave it out for the default. |
| `overwrite` | `true` replaces a file that exists. Off by default, and an existing file is then `INPUT_INVALID`. |

`plan.output` answers the same fields plus the resolved `account` alias and the canonical `path` (with `..` resolved
and symlinked ancestors followed, identical to the file the commit writes), so the person confirms an account and a
path, not a guess. The plan also binds a digest of Plaud's exact signed-in subject and the alias revision, without
exposing the provider id in the answer or changes. The commit binds that canonical target and sign-in: a plan whose
account, subject, revision or target changed is refused. The action's output schema accepts the preview plan fields or
the commit receipt (`path`, `bytes`, `sha256`); the preview never invents the future size or hash.

## Where the file goes

The default destination is below the first export root:

| Kind | Default file |
|---|---|
| `audio` | `<root>/audio/<recordingId>.mp3` |
| `transcript` | `<root>/transcript/<recordingId>.<block>.md` |
| `note` | `<root>/note/<recordingId>.md` |

`exportRoots` defaults to `["~/Plaud"]`, and the first root holds the default destination. A destination outside every
root is `PERMISSION_DENIED`. A relative path, a folder, an export root itself, a `block` on another kind and a recording
id with unsafe file-name characters are `INPUT_INVALID`.

Outside the project, the caller's `external_directory` rules must allow the folder. The plugin evaluates them with
OpenCode's own matcher, in the host's order, last match wins. An `ask` counts as a refusal: an unattended run never
waits on a prompt. A saved "Always allow" and a policy plugin's `permission.evaluate` hook are not visible to a plugin,
so a rule in the agent's permissions is what makes an unattended export work. [Security](../security.md) states the
hole in full.

## Limits

- `maxAudioBytes` caps one audio download, 2 GiB by default and up to 64 GiB.
- A transcript or a note is refused with `TOO_LARGE` over 25 MiB of Markdown.
- `exportTimeoutMs` caps the whole export, 30 minutes by default, counted from the commit.
- An audio link is followed by hand: every hop must be https (plain http only on localhost) with no user name or
  password, and a local address may not be reached through a link that was not local.

## When it is refused

| Code | What happened |
|---|---|
| `PERMISSION_DENIED` | The destination is outside the export roots, or the `external_directory` rules do not allow it. |
| `INPUT_INVALID` | The destination is relative, is an export root, or exists and the plan did not say `overwrite`. |
| `TOO_LARGE` | The audio is over `maxAudioBytes`, or the text is over 25 MiB. |
| `PLAN_INVALID`, `PLAN_USED` | The plan is missing or expired, belongs to another method, is in flight or failed after starting, or its bound subject, alias revision, account or target changed. |
| `UNAVAILABLE` | Plaud did not answer, the audio link failed, or the disk write failed. Read `status` first. |

An export from a session on a workspace is `UNAVAILABLE`: the workspace's files are not on this machine.
