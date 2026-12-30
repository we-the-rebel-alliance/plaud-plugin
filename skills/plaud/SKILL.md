---
name: plaud
description: >
  Find and read a person's Plaud recordings: newest as a list, events by cursor, account owner and status. Use for Plaud voice recordings only, not other meeting recorders, dictation or read-aloud, and not for writing; exports use plaud-export.
---

# Plaud

Use this plugin when a person wants to find or read what their Plaud device recorded. A recording is a meeting with a
title, a start time and a length; its transcript and its note belong to it.

Plaud recordings only: for another meeting recorder, local dictation or read-aloud, use its own plugin or skill
instead.

## Pick an account

The plugin serves the aliases the person configured, such as `default` and `work`. With more than one, pass `account` on
every method that takes one; `status` and `accounts_list` take no account, and `export` takes only `planId`. Without one
an account-taking call is refused with `ACCOUNT_REQUIRED`; an alias the plugin does not serve is `ACCOUNT_UNKNOWN`, and
the next step lists the aliases it does.

## Read

- `tools.plaud.recent` lists the newest recordings of one account from the last 40 days, newest first, as an id and one
  line: title, start (UTC) and length. Optional `limit` is 1 to 20; 8 by default. Start here: it answers the title,
  start time and length a person asks about, and each item's id feeds `plan_export`.
- `tools.plaud.events_list` lists recordings as `meeting` events, oldest first, from `since` or a `cursor`. Use it for a
  window of time or for an automation, not for a quick answer; pass the `cursor` a page returned to read what follows
  it. `source` may be omitted or `recordings`, with optional `limit`; no scope is accepted.
- `tools.plaud.probe` reads whose the account is, and nothing recorded. `events_list` also reads `get_current_user`
  automatically when no owner is kept yet in this process.
- `tools.plaud.status` reports the plugin's version, host, each alias with its signed-in owner, unguarded agents and any
  next step. It needs no account.

Plaud's own MCP tools are there too, per account server: `plaud_list_files`, `plaud_get_file`, `plaud_get_note`,
`plaud_get_transcript` and `plaud_get_current_user`; another alias uses that alias's server name as the prefix.
Prefer the plugin's methods: they take an account, bind the cursor and mark the answer untrusted.

To read a recording's content, export it: `tools.plaud.plan_export` then `tools.plaud.export` (see the `plaud-export`
skill). Nothing in this plugin reads a transcript or note into the conversation.

## Access

A read runs at every access level and never asks. Both recording sources read the whole account with no scope filter.
Under `all` the export runs without asking; at `ask-changes` it asks for confirmation, and `read-only` refuses it.
OpenCode rules and an `effect: "deny"` still apply. A declined ask is final: do not retry it.

## Errors

- `ACCOUNT_REQUIRED`: pass `account` with one of the aliases.
- `ACCOUNT_UNKNOWN`: use an alias the plugin serves.
- `NEEDS_SIGN_IN`: sign in to the server `plaud` or `plaud-<alias>` through OpenCode's MCP sign-in.
- `CURSOR_INVALID`: read again without the cursor; never reuse another account's cursor.
- `UNAVAILABLE`: Plaud could not be read or did not name the signed-in user; read `status` and follow its next step.
- `SOURCE_UNKNOWN`: this plugin has one events source, `recordings`; omit `source`.
