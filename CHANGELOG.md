# Changelog

## [0.0.10] - 2026-12-30

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`) and rebuilds `dist/index.js`.
- **Allow-by-default access:** under `options.access: "all"` every non-denied method now runs without asking; `ask-changes` asks for mutating methods and `read-only` denies them. `effect: "deny"` and OpenCode user rules always apply.
- **Sources and actions audit:** confirmed Plaud's MCP server exposes five read-only tools (`get_current_user`, `list_files`, `get_file`, `get_note`, `get_transcript`) and no write tool; the `plaud.recordings` events source, `plaud.recent` list snapshot and `plaud.export` local action cover every readable feed and export capability.
- **Version:** prepared as plain `0.0.10` and updated docs, fixture, skills and tests for the access semantics.

## 0.0.9 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.1` (commit `ac7885054679c116c4df5633dfd6a258063fd324`) and rebuilds `dist/index.js`.
- **OAuth setup:** forwards `redirect_uri` only via `openCodeOAuthConfig` during `setup()` without making network calls at load time.
- **Added accounts:** inherits `plugin-contract` `v0.8.1` dynamic account profile validation and status aggregation.

## 0.0.0-beta.7 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.7` (commit `3a916c63e9f3696ad9be5793f2ce54d6eda71444`) and rebuilds `dist/index.js`.
- **Execution timeout:** sets a 120-second `timeout.execution` limit (`EXECUTION_TIMEOUT_MS = 120_000`) on every registered Plaud MCP server.
- **Status owner after restart:** caches each account's verified owner in plugin storage alongside the host's active credential identifier, falling back to it in `status` when the live lookup is unavailable only if the active credential matches and clearing it on sign-out or account change.

## 0.0.0-beta.6 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.6` (commit `c8fbd1b6d9af4bdb8459ef82f6979051c16aed23`) and rebuilds `dist/index.js`.
- **OAuth client registration:** when `options.oauth.clientId` is set, fetches the Client ID Metadata Document and registers once at `https://mcp.plaud.ai/register` using the app's own `client_name`, `logo_uri`, and `client_uri` (no hardcoded app name, `token_endpoint_auth_method: "none"`, any returned `client_secret` ignored), caches the issued `client_id` in plugin storage, and passes `{ client_id, redirect_uri }` to OpenCode. When `clientId` is omitted, forwards strictly `{ redirect_uri }` without fetching or registering; when `options.oauth` is absent, passes `{}`. Keeps the single awake `dist/index.js` entry so registration runs consistently at setup.
- **Re-sign-in note:** if you signed in previously with a dynamically registered client, sign in once more so token renewal uses the registered client.

## 0.0.0-beta.5 (2026-12-27)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.5` and rebuilds `dist/index.js`.

## 0.0.0-beta.4 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.4, commit `df67af905f984eb7d88ec2eae63bedfa25e61bc2`.
- **Cursor owner binding:** hashes the verified owner identifier inside each `events_list` cursor and re-verifies the
  active owner on cursor reads, refusing a changed owner with `CURSOR_INVALID`.
- **OAuth options:** accepts `options.oauth` with `redirectUri` and optional `clientId`, validates against client
  secrets and explicit ports, and forwards only `redirect_uri` for dynamic client registration.
- **Quiet skills surface:** registers Plaud skills once at least one account is connected and disposes them when no
  account remains ready.
- **Dynamic accounts:** adds `accounts_add` and `accounts_remove` as `admin` methods with `accounts: "none"` and
  `effect: "ask"` using the contract's schemas and dynamic accounts manager, returning unwrapped outputs without
  `undefined` fields. `accounts_list` and revoke tracking read the live account list without restart.
- **Conformance fixture:** records `ownerSwap` and `isolation` checks alongside the two-account fixture answers.

## 0.0.0-beta.3 (2026-12-27)

- **Owner recovery on read:** `events_list` reads `get_current_user` when no owner is cached for the account, keeps it
  for subsequent pages, refuses missing or invalid user payloads or a mid-flight account change with `UNAVAILABLE`,
  avoids overwriting a concurrently cached owner, and still rejects a cursor issued for another user with
  `CURSOR_INVALID`.
- **Manifest:** declares `get_current_user` alongside `list_files` on `events_list` and `plaud.recordings`.
- **Auth and rate-limit errors:** maps provider authentication failures (`401`, `unauthorized`/`unauthorised`,
  `unauthenticated`, `needs auth`, `needs sign-in`, `sign-in required`, `needs_sign_in`) to `NEEDS_SIGN_IN` and
  rate-limit responses (`429`, `too many requests`/`too_many_requests`, `rate-limit`/`rate limit`/`rate_limit`/`ratelimit`) to
  `RATE_LIMITED` with an optional integer `retryAfterSec` clamped to `1..3600` (skipped for credential-bearing
  messages). Permission refusals remain `PERMISSION_DENIED`, stack-trace line numbers such as `:401:` and `:429:`
  remain `UNAVAILABLE`, and raw or credential-bearing provider messages remain withheld.

## 0.0.0-beta.2 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- **Release workflow:** pins the shared release workflow to `we-the-rebel-alliance/.github` commit `676c58ee37ae4d3661ffca68150f37bfe84adabc`.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.
- Bump the beta host baseline from exact stock OpenCode `2.6.6` to `2.6.7`, with the `@opencode/*` development pins
  at `2.6.7` and empty `tested`.
- Tighten every tool and skill description, remove dead code, tests and fixture scaffolding, and align the docs,
  changelog, fixture and committed bundle with the capabilities manifest; no permission, consent, security,
  read-policy, metering or error rule changes.
- Bind the `plaud.recent` `limit` param (1 to 20, default 8) to the host-verified authority capability
  `plaud.recent.limit`; keep both sources whole-account with no scope keys, and align the handler input schema, docs
  and offline policy tests with the manifest.
- Bind each export plan to the resolved alias, a digest of Plaud's exact verified signed-in subject, the alias
  revision and the canonical target (including symlinked roots and `..`), matching the file the commit writes; never
  expose the provider id; re-check the binding before and after asynchronous reads and verify a fresh subject and
  revision fence after fsync and close, with no intervening await before placement, refusing a changed account,
  subject, revision or target; render frontmatter dates in UTC.
- Withhold any credential-bearing provider message whole, including colon, query and quoted JSON forms with short
  values; pass through only allowlisted non-sensitive provider errors, redacted and cut to one line; check that skills
  carry no query credentials.
- Order recent recordings by the same `start_at ?? created_at` used for filtering and display, never truncate opaque
  ids, and refuse checks that lack an upload time instead of assuming the start time was the upload time.
- Validate both action phases through the contract's `act()`: the action output schema accepts the preview plan fields
  or the commit receipt (`path`, `bytes`, `sha256`), without fabricating future results.
- Read `recent` over the whole 40-day window first, fall back day by day only when a page repeats, make at most 5
  requests per refresh, and note on the last item when there may be more recordings.
- Report a `window-truncated` gap once when cursor history falls outside the re-read window, with the cursor floor as
  the recovery point, and shift to the exact Plaud subject id without trimming or email substitution.
- Prepare `0.0.0-beta` for plugin-contract v2: `capabilities.version: 2`, the exact `2.6.6` host with
  empty `tested`, and exact `2.6.6` `@opencode/*` development pins.
- Classify both recording sources as personal `meeting` sources with no scope filter; declare the recent snapshot's
  bounded `limit` param (1 to 20, default 8) in the manifest and handler; keep both sources pull only.
- Complete the `plaud.export` action metadata (`title`, `description`, `reversible: false`, `effects: ["local"]`) and
  make the `export` method confirmation-sensitive (`effect: "ask"`), still plan then commit with a local only effect.
- Add presentation screen tests for neutral and alternate brands, unknown scopes and wrong-account verification;
  update skills, docs and the CI install version to `2.6.6`.
- Upgrade `@we-the-rebel-alliance/plugin-contract` from `v0.10.0` to `v0.0.0-beta`, at commit
  `78e3b630da527a181959529001963477ddd046ba`, and rebuild `dist/index.js` and `NOTICE` from it.
- Widen the contract pin assertion to accept a prerelease tag, and name the new tag and commit in `README.md`,
  `docs/reference/contract.md` and `CONTRIBUTING.md`.

## 0.0.7 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.6 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.5 (2026-12-14)

Moves the plugin to OpenCode 2.5.1 and plugin-contract v0.6.0, and adopts the organisation's repository standards
check. No rule is loosened and no manifest method changes.

- **OpenCode 2.5.1.** `@opencode/plugin`, `@opencode/sdk`, `@opencode/client` and `@opencode/core` move from 2.4.5 to
  `2.5.1` in `devDependencies`, and `capabilities.plugin.host` becomes `>=2.4.5 <2.6.0` with `tested: ["2.5.1"]`. The
  permission matcher mirrors `@opencode/core` 2.5.1, and the host tests, the pack check, the conformance fixture and
  the status assertions follow.
- **Multi-account reconciliation & `plugin-contract` 0.8.0.** Updates the contract pin to `v0.8.0`
  (`97fdf34a7deb0aebacf364b94174312a9ed41eff`), sets explicit `"accounts": "none"` on all five `mcp:*` pass-through
  tools, adds `accounts_list` (`accounts: "none"`) returning every configured alias with its server, label/owner and
  `active` state without mutating active credentials, and adds per-alias `revoke` cleanup clearing only that alias's
  cached owner on disconnect.
- **`plugin-contract` 0.6.0.** The pin moves from the tag `v0.5.0` to the tag `v0.6.0`, which names the commit
  `b3af392c48abf670a85706b13230af0db119d63e`, and `NOTICE` names the new version. `register(...)` receives
  `{ telemetry: { version } }`, and the recorder strips trace headers on external audio downloads. The account recorder
  continues the call's W3C trace, so `status` passes `call.traceparent` and `call.tracestate` into
  `accountTelemetry.record`, and a test reads both back off the written events. A commit of a plan that already
  completed is now idempotent: it answers the result the first commit recorded, and the handler does not run again.
- **The organisation's reusable workflows.** `ci.yml` calls `reusable-plugin-ci.yml` at `master` with
  `opencode-version: "2.5.1"` and adds the `repo-check` job, which calls `reusable-repository-check.yml` at `master`
  with `kind: plugin`; the required `ci` check needs it too. `release.yml` pins
  `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- **Decision 0058's house style.** `LICENSE` names `we-the-rebel-alliance` as the copyright holder, `AGENTS.md` stays
  inside its line budget with no stale release literal, and the README carries the managed header. The install pins
  are `#v0.0.5`.
- **Docs and prose:** the host is 2.5.1 everywhere the docs and comments describe it, `AGENTS.md` and the docs layout
  name `test/unit/` and the brand guard, and the gate descriptions in `README.md`, `CONTRIBUTING.md` and the testing and
  architecture pages say what `npm run check` proves and what the reusable CI adds.
- **Dead-code sweep:** every symbol `src/`, `test/` and `scripts/` exports is imported by name from the file that
  declares it; a helper only one file uses is private to it. The dead `DATA_LINK_FIELD` constant, the re-exported
  `ExportLocation` type and the unused `Rule` interface in the host harness are gone, and the doc claim that all of
  `@opencode/*` stays external now names `@opencode/plugin` alone.
- **No 2.4.1 compatibility shim:** the host harness calls `createWithHost`, the 2.5.1 entry, instead of probing for both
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
