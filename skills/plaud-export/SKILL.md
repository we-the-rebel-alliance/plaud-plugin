---
name: plaud-export
description: >
  Export one Plaud recording to a local file: its audio, one transcript block or note tabs as Markdown. Use when a person wants a Plaud file, not content in chat, other recorders, dictation or read-aloud.
---

# Plaud export

An export is two calls. `tools.plaud.plan_export` previews it and writes nothing; `tools.plaud.export` commits the plan
and writes one file. Use it only for Plaud recordings, not for another meeting recorder or dictation.

## Plan

```ts
const plan = await tools.plaud.plan_export({ recordingId, kind: "transcript", block: "transaction" })
// plan.output.account is the alias the plan binds to Plaud's verified signed-in user; plan.output.path is the canonical
// file the commit writes; plan.planId is what the commit takes.
```

- Pass `account` whenever the plugin serves more than one alias; the plan names the resolved alias and verifies Plaud's
  signed-in user with `get_current_user`, reading no recording. The commit refuses if that sign-in, the alias revision
  or the target changes.
- `recordingId` comes from `tools.plaud.recent` (or Plaud's `list_files`).
- `kind` is `audio`, `transcript` or `note`. `block` is only for a transcript: `transaction` (the default),
  `transaction_polish`, `outline` or `mark_memo`.
- The default destination is `<first export root>/<kind>/<recordingId>.<ext>`: `.mp3` for audio, `.md` for a note, and
  for a transcript `<root>/transcript/<recordingId>.<block>.md`. Pass an absolute `destination` inside an export root
  for another file.
- Show the person `plan.output.account` and the canonical `plan.output.path` before committing. `overwrite: true`
  replaces an existing file; without it an existing file is refused.

## Commit

```ts
const written = await tools.plaud.export({ planId: plan.planId })
// written.output: { path, bytes, sha256 }
```

- The commit takes only the plan id. It answers the path, size and SHA-256, never the content.
- A plan commits once and expires after 15 minutes. A completed plan returns its first answer again without writing
  again; `PLAN_USED` or `PLAN_INVALID` means plan again.
- The file is written atomically. A refused or failed export leaves no new or partial file behind and keeps prior files.

## Where it may write

The export writes only inside the `exportRoots` option. Outside the project, the caller's `external_directory` rules
must allow the folder; an ask is a refusal, so an unattended run never waits on a prompt. Add the folder to
`exportRoots` and to the agent's or session's permissions, or keep the export inside the project, rather than retrying.

## Access and errors

Under `all` the export runs without asking; at `ask-changes` it asks for confirmation, and `read-only` refuses it.
OpenCode rules and an `effect: "deny"` still apply. A declined ask is final: do not retry it.

- `PERMISSION_DENIED`: the path is outside the export roots, reaches out through a symlink, or is not allowed by
  `external_directory`; follow the next step instead of retrying.
- `TOO_LARGE`: the audio is over `maxAudioBytes` or the text over 25 MiB; suggest the note or the outline block.
- `INPUT_INVALID`: the destination is relative, a folder or an export root, already exists without `overwrite`, the
  recording id cannot be a file name, or `block` was given for another kind.
- `PLAN_INVALID` or `PLAN_USED`: the plan expired, was in flight or failed, or its sign-in, alias revision, account or
  target changed; plan again.
- `UNAVAILABLE`: Plaud did not answer, the block is missing, the audio link failed, the disk write failed, the export
  timed out, or the session is on a workspace; read `status` first.
