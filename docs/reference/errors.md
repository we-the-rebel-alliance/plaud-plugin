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

## An export says `PERMISSION_DENIED`

The destination is outside `exportRoots`, or it is outside the project and the agent's or the session's
`external_directory` rules do not allow it. Add the folder to the rules or to `exportRoots`. An ask is a refusal, so no
prompt appears.

## An export says `INPUT_INVALID`

A file already exists at the destination and the plan did not say `overwrite: true`, or the destination is a folder or
an export root itself. Plan again with the flag, or name another file.

## `events_list` says `UNAVAILABLE` and names a probe

A page names its account's owner, and the plugin keeps the owner only after a `probe` or a `status` read. Call
`probe` for that account after a restart, then list again.

## A cursor is refused

`CURSOR_INVALID` means the cursor belongs to another plugin, source, account or scope, or is malformed. Read again with
`since`, without the cursor. Never reuse another account's cursor: the plugin refuses it rather than starting again
silently.

When Plaud holds a recording that reached it later than the page's lookback, the plugin never invents it and never
refuses the cursor: the page carries `gap: { reason: "expired", since }` once, and a consumer reads again from `since`.

## `HOST_UNTESTED`

OpenCode is outside the plugin's tested range `>=2.4.1 <2.5.0`. Install a supported release, or set `allowUntestedHost`
to start anyway. A host nobody tested may work; nobody promised it.

## A title is missing from a page

A recording whose title holds a secret is never delivered: `events_list` refuses it for good in `refused[]`, and
`recent` leaves the line out. The cursor moves past the refused item, so a consumer never sees it and never invents it.
