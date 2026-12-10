# Changelog

## Unreleased

Polish on OpenCode 2.4.5 and plugin-contract v0.4.3: the docs say 2.4.5 wherever they said 2.4.1, and the greenfield
sweep leaves no dead export.

- **Greenfield sweep:** the two duplicated `milliseconds` helpers and the two duplicated JSON-to-text helpers now live
  once, in `src/provider/client.ts`; the two `utcDay` helpers live once, in `src/handlers/shared.ts`; the redundant
  `Math.max(MIN_PAGE_SIZE, PAGE_SIZE)` asks for `PAGE_SIZE`; the host harness's unread event stream, unread
  `probe()` accessor and unread fake `downloads` list are gone, as are the fake's two branches no test reaches; and
  `docs/automations.md`, `docs/reference/errors.md`, `docs/reference/contract.md`, `docs/development/testing.md` and
  the `Run by` line in `README.md` and `docs/reference/contract.md` say what ships. Two comments lost an en dash.
- **Docs and prose:** the host is 2.4.5 everywhere the docs and comments describe it, `AGENTS.md` and the docs layout
  name `test/unit/` and the brand guard, and the gate descriptions in `README.md`, `CONTRIBUTING.md` and the testing and
  architecture pages say what `npm run check` proves and what the reusable CI adds.
- **Dead-code sweep:** every symbol `src/`, `test/` and `scripts/` exports is imported by name from the file that
  declares it; a helper only one file uses is private to it. The dead `DATA_LINK_FIELD` constant, the re-exported
  `ExportLocation` type and the unused `Rule` interface in the host harness are gone, and the doc claim that all of
  `@opencode/*` stays external now names `@opencode/plugin` alone.
- **No 2.4.1 compatibility shim:** the host harness calls `createWithHost`, the 2.4.5 entry, instead of probing for both
  shapes, and `@opencode/schema` leaves the build's external list, which only `@opencode/plugin` still needs.
- **A guard:** `test/unit/dead-code.test.ts` resolves every module specifier to the file it names, so a symbol counts as
  used only when the importing file points at the file that exports it. It checks export declarations, `export { ... }`
  lists and re-exports, credits an aliased import by its source name, and reads untracked files too. Cases in the test
  prove it fails a dead export whose name another file imports from a different module, and passes a re-export a third
  file imports through the module that forwards it.
- **Doc fixes:** `CONTRIBUTING.md` links the contract and the plugin standard at `docs/reference/`, where they live, and
  the build comment names `@opencode/plugin` as the one external module. The fixture recorder no longer names a probe
  result it never reads.

## [0.0.4] - 2026-12-08

Runs on OpenCode 2.4.5 and plugin-contract v0.4.3, on the reviewed organisation workflows.

- **OpenCode 2.4.5:** `@opencode/plugin`, `@opencode/sdk`, `@opencode/client` and `@opencode/core` move to `2.4.5` in `devDependencies`, and the manifest keeps the range `>=2.4.1 <2.5.0` with `tested` now `["2.4.5"]`. The permission matcher mirrors `@opencode/core` 2.4.5, and the host tests, the conformance fixture and the status assertions follow.
- **Contract pin:** `plugin-contract` moves to `v0.4.3`, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`, over `git+https://`, with `dist/index.js` and the NOTICE rebuilt from it. Its `PERMISSION_DENIED` description now also names a declined change.
- **Organisation workflows:** `ci.yml`, `release.yml` and `docs.yml` call the reusable workflows at commit `9845d9676dc7424f09171cec82ebefa97e77b88a`, and the inline Pages `build` and `deploy` jobs set `NODE_EXTRA_CA_CERTS: /etc/ssl/certs/ca-certificates.crt` so Node trusts the runner's intercepting CA.
- **Version:** prepared as `0.0.4`, one strict `0.0.1` increment above `0.0.3`, with `package.json`, `package-lock.json`, the bundle, the conformance fixture and the install pins moved together.

## [0.0.3] - 2026-12-07

The first release above the `v0.0.2` tag: the plugin keeps the `v0.0.0` wave's layout and ships it as `0.0.3`.

- **Reusable release:** a `v*` tag calls `reusable-plugin-release.yml` at the reviewed commit, with the public runner
  and `contents: write` on the job. It packs the committed `dist/`, writes bare-filename `SHA256SUMS`, checks it with
  `sha256sum -c SHA256SUMS` in the download folder, and creates a non-draft GitHub Release. Nothing publishes to npm.
- **Reusable CI:** `ci.yml` calls `reusable-plugin-ci.yml` for the code gate and keeps the `pack` and `brand` jobs
  beside it; the required `ci` check needs all of them, and `docs` builds the site strictly and proves its faces.
- **Docs typefaces:** every code block, inline code span, key, JSON or log snippet and API example is set in
  self-hosted OpenMono 1.001, and normal text in self-hosted Inter 4.1. The MkDocs theme's font loader is off, so the
  site asks no other host for a font. Each face is pinned by SHA-256 beside its OFL licence.
- **Brand-neutral text:** the repository-style test reads the contract's deny list instead of copying app names, and
  the forbidden allowlist holds no exception. The brand guard runs over the source, docs, skills, tests, scripts and
  changelog, in file names as well as text, and its self-test proves it refuses planted names.
- **Contract pin:** `plugin-contract` stays at `v0.4.1`, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, over
  `git+https://`, the wave release the plugin already pins.
- **Version:** prepared as `0.0.3`, the next `0.0.1` increment above the `v0.0.2` tag, with `package.json`,
  `package-lock.json`, the bundle, the conformance fixture and the install pins moved together.

## 0.0.0 (2026-12-06)

The first release on the plugins' `v0.0.0` wave, on plugin-contract v0.4.1.

- The plugin runs on plugin-contract v0.4.1, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, pinned in
  `package.json` by tag and in `package-lock.json` by commit. That release carries the action metadata, the published
  event and page schemas and the package and `SHA256SUMS` checks, and it trusts an RPC method's output schema with the
  same Standard Schema validator as its input envelope, so a page with `pattern` keywords validates over the RPC door on
  OpenCode 2.4.1. It also removes the contract's default sign-in brand and writes `none` rather than an em dash in
  generated tables. `status` writes the contract's account events: `account.signed_in.v1` when an account becomes ready,
  `account.signed_out.v1` when a ready account needs a new sign-in, and `account.needs_sign_in.v1` for one that has never
  signed in.
- The `capabilities` manifest: `status`, `probe`, `events_list`, `recent`, `plan_export` and `export`, Plaud's five MCP
  tools as pass-through reads (`mcp:<tool>`), the `plaud.recordings` events source, the `plaud.recent` list snapshot and
  the `plaud.export` local action. No bus events are declared: Plaud has no write tool, and the only write is the local
  export, which changes no source.
- The `plaud.export` action declares an input JSON Schema whose every property has a title and a description, so a host
  can preview and commit it under a host-signed grant. It is the only write-capable method; every read is a source or a
  read method.
- Accounts through the contract's `accounts` module: one Plaud MCP server per alias, `plaud` and `plaud-<alias>`, each
  with its own sign-in; `account` on every method that takes one, `ACCOUNT_REQUIRED` and `ACCOUNT_UNKNOWN` included.
- Access through the contract's `access` module: every read runs at every level, the export asks at `ask-changes` and is
  refused at `read-only`.
- The export is a local action: `plan_export` names the exact file and writes nothing, `export` takes only `{ planId }`
  and writes atomically inside an export root, re-checking the destination's `external_directory` gate with the host's
  own matcher (macOS case-folding and Windows backslash normalisation included).
- The events cursor is a total order `(timestamp, external_id)`, so two recordings that share a start are each listed
  once across a page boundary; the lookback for recordings that reach Plaud late and the cursor's size bound are kept.
- The release workflow calls the organisation's reusable plugin release, which publishes the packed package, the
  conformance report and bare-filename `SHA256SUMS` from the committed `dist/`. The package is private and nothing is
  published to npm.
- The documentation site sets code in OpenMono 1.001 and text in Inter 4.1, both self-hosted in `docs/fonts/` with their
  licences and SHA-256 pins, so no page asks a font host.
- Tests: unit, the synthetic two-account conformance fixture, the real OpenCode 2.4.1 host and the packed tarball.
