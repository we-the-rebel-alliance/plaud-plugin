# Plaud plugin for OpenCode

<!-- header:start -->
<!-- header:meta {"title":"Plaud","tagline_1":"Plaud recordings in OpenCode.","tagline_2":"Voice notes, transcripts and exports.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/plaud-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/plaud-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/plaud-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/plaud-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/plaud-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 ____  _                 _
|  _ \| | __ _ _   _  __| |
| |_) | |/ _` | | | |/ _` |
|  __/| | (_| | |_| | (_| |
|_|   |_|\__,_|\__,_|\__,_|

   Plaud recordings in OpenCode.
   Voice notes, transcripts and exports.
```

<div align="center">

**Plaud recordings in OpenCode. Voice notes, transcripts and exports.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/plaud-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/plaud-plugin/security/policy)

</div>

<!-- header:end -->

Plaud records conversations on a small device and uploads them when its app connects. This plugin connects OpenCode to
your recordings through Plaud's hosted MCP server, so an agent can list the newest ones, follow them as a cursor-based
feed, and export one recording's audio, transcript or note to a local file. Plaud's own MCP tools pass through
unchanged. It is for a person with a Plaud device who works in OpenCode, and it keeps several Plaud accounts apart,
one per alias.

## What it does

- Follow an account's recordings as a cursor-based event feed, one `meeting` event per recording.
- Read the newest recordings as a list snapshot, one line each: title, start (UTC) and length.
- Export a recording's audio, one transcript block or its note tabs as Markdown to a local file.
- Preview the exact file before it is written: `plan_export` names the path, `export` writes it.
- Keep several Plaud accounts apart, one per alias, each with its own MCP sign-in.
- Use Plaud's own five MCP tools unchanged, and read an account's state with `status`, `probe` and `accounts_list`.

## Contract

- **For:** a person with a Plaud device who works in OpenCode: follow an account's recordings as events, read the
  newest as a list, and export one recording's audio, transcript or note to a local file, one account per alias.
- **Not for:** recording, transcribing, storing or managing Plaud's content and accounts; Plaud's app and hosted
  service own that. It is not another vendor's connector: each lives in its own `<vendor>-plugin` repository.
- **Publishes:** the packed plugin tarball `@we-the-rebel-alliance/plaud-plugin` at each `v<version>` GitHub Release,
  with its capabilities manifest at version 2; the `conformance.json` report for `@we-the-rebel-alliance/plugin-contract` v0.8.3; and
  `SHA256SUMS`. Nothing on npm.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.8.3, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`
  (`package-lock.json` resolves the same commit); OpenCode's public plugin API `2.6.7`, with OpenCode `2.6.7` the supported beta target and other
  versions starting and reporting untested status, refusing only when a required API is missing; and Plaud's hosted
  MCP server at `https://mcp.plaud.ai/mcp`.
- **Run by:** the OpenCode hosts that install it, the managed host built in `app` and a person's OpenCode, from
  `github:we-the-rebel-alliance/plaud-plugin#v0.0.10`; not `deploy`.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.

## Highlights

- **Plaud's own tools, unchanged.** Its five MCP tools pass through, declared as reads and covered by the plugin's
  access rules, per alias.
- **A cursor that never invents an item.** The feed orders on `(timestamp, id)` and reports late recordings and
  unverified history as a `gap`, so a consumer never fills one in.
- **One account per alias.** `plaud` for the default, `plaud-<alias>` for the others, each signed in through `/mcps`.
- **One ceiling for everything.** `access` is `all`, `ask-changes` or `read-only`; every read runs at every level,
  `all` allows every non-denied method, `ask-changes` asks for mutating methods such as the export, and `read-only`
  refuses them. OpenCode rules and an `effect: "deny"` still apply.
- **A plan, then a commit.** `plan_export` writes nothing and names the exact file; `export` takes only the plan id.
- **Personal by default.** Both recording sources are private, the only action writes a local file, and nothing is
  shared or sent to another person.
- **The host's own matcher.** The export evaluates `external_directory` rules exactly as OpenCode does, and an ask is a
  refusal, so an unattended run never waits on a prompt.
- **Provider text is data.** Every answer is marked `trust: "untrusted"`, a title that holds a secret is refused, and
  no title ever chooses a tool.
- **No runtime dependencies.** The built entry is committed, so the install needs no build step.

## 30-second start

```sh
# Install the plugin at the beta release tag.
opencode plugin add github:we-the-rebel-alliance/plaud-plugin#v0.0.10

# Open OpenCode, run /mcps, choose plaud and sign in, then ask:
# "Export the transcript of my latest Plaud recording."
opencode
```

The export lands in `~/Plaud/transcript/` unless [`exportRoots`](docs/configuration.md) says otherwise.
`v0.0.10` is a release for OpenCode `2.6.7`; other releases start and report untested status, refusing only
when a required API is missing. `allowUntestedHost` is accepted and has no effect.

## Documentation

- **Getting started**: [installation](docs/getting-started/installation.md),
  [quickstart](docs/getting-started/quickstart.md), [configuration](docs/configuration.md).
- **Guides**: [accounts](docs/accounts.md), [exporting a recording](docs/guides/export.md),
  [automations](docs/automations.md), [security](docs/security.md).
- **Reference**: [contract](docs/reference/contract.md), [capabilities](docs/capabilities.md),
  [errors](docs/reference/errors.md).
- **Development**: [architecture](docs/architecture.md), [testing](docs/development/testing.md),
  [CI](docs/development/ci.md), [release](docs/development/release.md).

The same pages are published at <https://we-the-rebel-alliance.github.io/plaud-plugin/>.

## Capabilities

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

## Errors

Every failure reads `CODE: What happened. Next step: What to do.`

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` runs the whole gate: typecheck, the bundle, the unit, host and pack suites, `plugin-kit check` and
`plugin-kit docs --check`; `npm run lint` is the lint gate. CI calls the organisation's reusable plugin workflow, which
runs the lint, the typecheck, `npm run bundle && git diff --exit-code dist/` (the committed-`dist/` freshness check),
`npm test` (the unit, host and pack suites), both `plugin-kit` checks and actionlint. Two local jobs build the site
strictly with its self-hosted faces, and run the brand guard and its self-test. The required `ci` job fails unless every
one passes.
[CONTRIBUTING.md](CONTRIBUTING.md) has the pull request rules, the manifest-first order for a new capability and the
contract pin; [Testing](docs/development/testing.md) has the projects.

## Release

A release is an annotated tag `v<version>` on a green commit of `master`, which starts `release.yml`. It checks that the
tag is on `master` and matches `package.json`, and creates the GitHub Release with the packed tarball, the conformance
report and `SHA256SUMS`. `v0.0.10` is a release for OpenCode 2.6.7; a consumer pins
`github:we-the-rebel-alliance/plaud-plugin#v0.0.10`. See [Release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE).

This plugin is not affiliated with or endorsed by Plaud.
