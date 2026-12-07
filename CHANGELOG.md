# Changelog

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
