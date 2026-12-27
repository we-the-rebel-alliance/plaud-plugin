# Contract

What this repository is for, and where its concerns end, so two repositories never hold the same thing. The README
carries the same five lines; this page says them in full.

## For

**For:** a person with a Plaud device who works in OpenCode. The plugin follows an account's recordings as a
cursor-based event feed, reads the newest as a list snapshot, and exports one recording's audio, one transcript block
or its note tabs to a local file. Several Plaud accounts stay apart, one per alias, each with its own MCP sign-in.

Plaud's five MCP tools pass through unchanged. The plugin adds `status`, `probe`, the `plaud.recordings` events
source, the `plaud.recent` list snapshot and the `plaud.export` local action.

## Not for

**Not for:** recording, transcribing, storing or managing Plaud's content and accounts. Plaud's app and hosted
service own that; this plugin reads what they hold and writes only a local export. It is not another vendor's
connector: each lives in its own `<vendor>-plugin` repository. It is not the OpenCode host either, which OpenCode
owns.

## Publishes

**Publishes:** the packed plugin tarball, the conformance report and the checksums, on each `v<version>` GitHub
Release. Nothing is published to npm.

- `we-the-rebel-alliance-plaud-plugin-<version>.tgz` is the packed plugin. It carries `dist/index.js`, the OpenCode
  server entry, the skills and the assets. Its `capabilities` manifest is version 2, and the plugin surface it
  declares is `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.5.
- `conformance.json` is `plugin-kit check --json`'s report of the T0 and T1 conformance suites on
  `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.5.
- `SHA256SUMS` holds the SHA-256 of the tarball and the report.

`v0.0.0-beta.5` is a beta release for OpenCode 2.6.7; a consumer installs it by tag, never from `master`.

## Consumes

**Consumes:** plugin-contract at its pinned version, OpenCode's public plugin API, and Plaud's hosted MCP server.

- `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.5, at commit `3081bcae078bbaa07cdee097e6dc96427004bce5`. `package.json` pins the tag and `package-lock.json` resolves the same commit. Its runtime modules are inlined into `dist/index.js`, and its licence is
  in `NOTICE`.
- OpenCode's public plugin API at `2.6.7`, through the `@opencode/*` packages. The supported release is
  `2.6.7`, with `tested` empty; another release starts and reports untested status, and `allowUntestedHost` is accepted
  and has no effect.
- Plaud's hosted MCP server at `https://mcp.plaud.ai/mcp`. Plaud owns the server, its five tools and their payloads,
  and OpenCode holds each account's sign-in through `/mcps`. This repository pins the endpoint, not a vendor version.

## Run by

**Run by:** the OpenCode hosts that install it, the managed host built in `app` and a person's OpenCode.

The managed host in `app` installs the plugin from a release tag. A person installs it in their own OpenCode with:

```sh
opencode plugin add github:we-the-rebel-alliance/plaud-plugin#v0.0.0-beta.5
```

`deploy` does not run or pin this repository.
