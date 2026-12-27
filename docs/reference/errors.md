# Errors

Every failure reads `CODE: What happened. Next step: What to do.` The code is stable, so a script can branch on it,
and the next step says what a person can do now.

The full table of codes is generated from the manifest into the
[README](https://github.com/we-the-rebel-alliance/plaud-plugin#errors), one line for each. This page says what to do
about the ones a person meets.

## A call says `ACCOUNT_REQUIRED`

More than one alias is configured and the call named none. Pass `account: "work"`, or another alias the next step
lists. With one alias the field may be left out. An alias the plugin does not serve is `ACCOUNT_UNKNOWN`.

## A call says `NEEDS_SIGN_IN`

Sign in to that alias's server through `/mcps`: `plaud` for the default account, `plaud-<alias>` for any other. Then
read `status`; a failed or disabled server is an `error` there with a one-line reason.

## A call says `RATE_LIMITED`

Plaud throttled the read. Wait for the duration in the next step (parsed from `Retry-After` when Plaud includes it,
clamped to `1..3600` seconds, or one minute when none is given), then retry.

## An export says `PERMISSION_DENIED`

The destination is outside `exportRoots`, or it is outside the project and the agent's or the session's
`external_directory` rules do not allow it. Choose a folder inside `exportRoots`, or add the folder to both
`exportRoots` and the rules. An ask is a refusal, so no prompt appears.

## An export says `INPUT_INVALID`

A file already exists at the destination and the plan did not say `overwrite: true`, the destination is relative, a
folder or an export root itself, `block` was given for another kind, or the recording id cannot be a file name. Plan
again with the flag, or name another file and valid input.

## An export says `PLAN_INVALID` for a changed sign-in

The plan is bound to Plaud's exact verified signed-in subject and the alias revision. If the alias is re-signed-in,
its credential is switched or revoked, or its verified owner changes before the commit publishes the file, plan the
export again for the current sign-in. The provider id is never shown in the plan or the refusal.

## `events_list` says `UNAVAILABLE` and could not name the signed-in user

A page names its account's owner. When no owner is cached yet in this process, `events_list` reads `get_current_user`
first; if Plaud returns no valid user id, read `status` and sign in again if it shows a problem.

## A cursor is refused

`CURSOR_INVALID` means the cursor belongs to another plugin, source, account or scope, or is malformed. Read again with
`since`, without the cursor. Never reuse another account's cursor: the plugin refuses it rather than starting again
silently.

`CURSOR_EXPIRED` means Plaud no longer keeps the history the cursor names. Read again from the oldest date you need.

## A page carries a gap

`gap: { reason: "expired", since }` means a recording reached Plaud after the cursor passed it and later than the
lookback. `gap: { reason: "window-truncated", since }` means history older than this page's re-read window was not
checked for late uploads. In both cases report the gap and read again from `since` before treating that history as
complete.

## `recent` notes that there may be more recordings

Plaud repeated a page, or the read stopped after 5 requests. The list holds what was read, so newer or older
recordings may be missing. Use `events_list` for a complete read.

## `HOST_UNTESTED`

OpenCode is not `2.6.7`, the supported release for this beta. The plugin still starts and reports untested status;
install `2.6.7` to run the supported release.

## A title is missing from a page

A recording whose title holds a secret is never delivered: `events_list` refuses it for good in `refused[]`, and
`recent` leaves the line out. The cursor moves past the refused item, so a consumer never sees it and never invents it.
