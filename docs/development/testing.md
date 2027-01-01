# Testing

The suite has three projects. `npm test` runs all of them, and `npm run check` runs them with the rest of the gate.

| Command | Project | What it proves |
|---|---|---|
| `npm test` | all three | every project below, in one run |
| `npm run test:unit` | `unit` | the handlers, the provider mapping, the settings, the export matcher and the recorded fixture |
| `npm run test:host` | `host` | the built plugin loads in the embedded OpenCode 2.6.7 host and behaves |
| `npm run test:pack` | `pack` | the packed tarball installs alone and loads under stock OpenCode |

A single file runs the same way: `npx vitest run --project unit test/export.test.ts`.

## The unit suite

- `test/status.test.ts`, `test/accounts.test.ts`, `test/events.test.ts` and `test/recent.test.ts` drive the handlers
  against the synthetic provider, including recent's whole-window read, its day-by-day fallback and its limit of 5 requests.
- `test/late-uploads.test.ts` covers a device that reaches Plaud late: the settle window, the two-week lookback, the
  `expired` gap and the `window-truncated` gap with re-read recovery.
- `test/release-probes.test.ts` covers the export preview for two aliases with similarly titled recordings, and a
  recordings cursor that resumes across a restart and overlapping pages without skipped or reattributed ids.
- `test/provider.test.ts` pins Plaud's wire shapes: the tool names, the payload readers, error sanitisation, the exact
  subject id rules and the cursor's order.
- `test/settings.test.ts` holds the options to their schema and defaults.
- `test/skills.test.ts` covers the skill loader: the YAML frontmatter and every check it refuses.
- `test/export.test.ts` covers the plan and the commit, the destination rules and the atomic write.
- `test/act.test.ts` runs the contract's actual `act()` preview and commit through the plugin's `register`, a verified
  test grant and the synthetic provider and filesystem.
- `test/presentation.test.ts` covers the neutral sidecar, the indexed artwork, neutral and alternate brand screens,
  the absent scope dictionary and the wrong-account refusal.
- `test/matcher.test.ts` compares the export's matcher with the host's own `evaluate`, on the cases the two must agree
  on. If OpenCode changes its matcher, this test fails; the fix is in the plugin, never in the expectation.
- `test/fixture.test.ts` replays `fixtures/conformance.json` through the handlers, so a changed answer fails the test
  instead of drifting from the recording.
- `test/conformance-fixture.test.ts` proves the programmatic fixture in `test/conformance/synthetic-fixture.ts`:
  trust checked by the matching caller conformance instance including clean and instrumented genuinely separately
  loaded public factories, an independent immutable pre-invocation reference compared with exact own data descriptors
  and recursively frozen public contents, fresh factory inputs that cannot contaminate later fixtures, rejection of
  wrong plugin, plain, mutable clone, getter, extra-field, nested extra undefined or mutated factory results, two
  synthetic aliases, opt-in newer-kit `options` and `mcpStatus` defaults and values, exact adapter answers for all five
  raw MCP tools, full top-level attempts including extras and outputs, ordered refused and successful attempts through
  the captured factory adapter, read-only effect counts, complete state validation including sibling content, strict
  alias, server, null, calendar and cursor bounds, the inclusive fractional last millisecond of a date end,
  malformed-call rejection, deterministic ask answers, and a disposable copy exporting its own
  `serializeSyntheticFixture` to prove the actual returned adapters, tools and uncertainty independently, including
  rejection of fetch, answer ask, MCP call, tools, uncertainty and ownership substitutions each tested alone.
- `test/unit/` holds the repository's own gate: the brand guard and its self-test, the lockfile floors, the bundled
  notices, the dead-code sweep and the repository style (the README, the docs site, the CI workflows and the legacy
  words).

## The host suite

`test/host/` boots a real embedded OpenCode 2.6.7 host on a loopback fake Plaud and loads the built plugin in it. It
covers the tool list and the one namespace, the three doors, the access levels, Code Mode, the export's approvals and
the `external_directory` gate, the skills and the pass-through tools. `test/host/release-probes.test.ts` also proves a
declined export writes and downloads nothing, the actual RPC door refuses an asked export or account removal and an
explicit deny with `PERMISSION_DENIED` and no effects, an approved export replays across a restart with one intact
output, account removal asks and cancels before revocation, and a recordings cursor resumes across a restart. It reads
`dist/`, so run `npm run bundle` first, as `npm run check` does.

`test/host/conformance-fixture.test.ts` uses `test/host/registration-harness.ts` and `test/support/packed-plugin.ts`
to pack the current checkout, extract the tarball into a disposable directory, check the extracted `dist/index.js`
bytes against the repository entry, and drive the plugin's real registered RPC and tool callbacks through the
contract's public `createHostRegistration` with a disposable SQLite journal. The harness uses the fixture factory's
actual captured adapter as the five raw MCP tool executors per alias, preserves raw inputs including null, records
ordered requests and outcomes, supplies a connected MCP list, durable scratch storage, permission rules with evaluate
hooks and explicit asks with full resources and no early dispatch, and quiet skills. There is no embedded SDK, model
turn, network request or sign-in. The tests cover:

- export planning for the work and personal aliases without a recording read or file write, exact confirmation
  payloads with account, plan ID and changes, a declined ask with zero provider attempts and no file, an approved ask
  writing one exact path, content, mode and hash, plan replay with zero second provider attempts and unchanged file
  inode and bytes, complete export trees with directories, symlinks, file bytes and modes, exact post-approval preview
  answers and attempts before resetting the marker, full independent provider state including sibling accounts across
  successful exports and replay, complete provider and persistent snapshots across every refusal including a decline
  after approval, a wrong-account commit refused with nothing written, and an extra rejected attempt failing an exact
  attempt assertion;
- all five raw MCP tools with exact requests, answers, outcomes, arguments and order, note and transcript exports with
  independent file contents and paths, the earlier note still intact after the transcript, only those files,
  directories and the sentinel symlink in the disposable export root, and full unchanged provider state including the
  sibling account;
- `plaud.recordings` returning two distinguishable nonempty pages with exact full event answers and independently
  checked events, an exact personal event answer including its title, owner, trust and fields, continuation across a
  fresh harness instance, consumption of the final cursor after another restart returning the exact empty page or the
  exact added record, wrong-alias and wrong-owner cursor refusal with no list read, personal isolation, unchanged
  provider state and no lost recording ids;
- host-local `accounts_list`, `accounts_add` and `accounts_remove`: exact full account list answers including trust,
  exact full add and removal answers without extra fields, exact confirmation payloads including the account and
  operation alias, declined asks change nothing, approved add and remove record their storage and MCP registration
  mutations strictly after the evaluated approval order, no storage or registration writes happen before approval,
  approved changes alter the complete alias list and MCP servers while sibling entries stay identical, and the harness
  reopens immediately after every approval or refusal checking exact persisted storage contents, exact server configs,
  aliases, provider state and sibling identities, preserving three servers across declined and approved controls and
  two after approved removal, with the final packed probe answered and attempted exactly;
- unresolved permission asks count no completed decision, make no provider call or storage or registration mutation,
  and change no provider state or export tree until their decision resolves, for both export and account addition.

The historical unproven paths map to these focused proofs: `cursor-persistence` for `capabilities.methods.events_list`
(`plaud.recordings`), `rpc-confirmation` for `capabilities.methods.accounts_remove` with the fixture's valid
`accounts_add` and `accounts_remove` input pair, `rpc-confirmation` for `capabilities.methods.export` through
`plan_export` and the approved or declined local write, and `replay-safe` for `capabilities.methods.export` through
plan replay. The fixture declares `expectedEffects: {}` because Plaud has no provider mutation: the export is a local
file write and dynamic accounts are host-local state, so no generic provider mutation or state transition is invented
for them.

Remaining limitations:

- These are direct tests and faithful public registration harness tests, not a generic `runConformance` or CLI
  conformance run, and they do not claim release qualification. Pinned contract v0.8.3 does not pass controlled
  fixture options or MCP statuses into its worker, does not expose the mock MCP tools through the plugin's
  `ctx.tool.list()` boundary, and its generic effect checks expect a provider state transition for commits and direct
  mutations. The generic checks `T1.synthetic-fixture`, `T1.cursor-persistence`, `T1.effect-plan`, `T1.effect-refusal`,
  `T1.effect-approved`, `T1.effect-replay`, `T1.effect-uncertain`, `T1.accounts`, `T1.accounts.dynamicProfile` and the
  related `T1.rpc-confirmation` and `T1.replay-safe` probes still need shared host support for fixture tool executors,
  controlled status and local-only effects. Proving Plaud's local export and host-local account mutations through the
  generic worker needs that shared host support rather than a fabricated provider effect.
- The newer-kit `options` and `mcpStatus` controls are accepted only when a caller opts in; the pinned v0.8.3 factory
  ignores them, and the direct host harness emulates connected MCP status without dialing a real server or completing
  a sign-in.
- The packed entry test checks the current checkout tarball against the committed `dist/`, not a released archive.
  Audio download bytes are covered directly by the fixture `fetch` adapter; the host tests export note and transcript
  files without a loopback audio server or real signed link.

## The pack suite

`npm pack` writes the tarball a consumer installs. `test/pack.test.ts` checks its file list, extracts it into an empty
project, installs it with the host package that stock OpenCode provides, and loads its `./server` entry there.

## The fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. Its two accounts are synthetic: a
deterministic fake Plaud provider in `test/fixtures/plaud-provider.ts`, driven through the plugin's own handlers.
Rebuild it with `npm run fixtures`.

A plugin with real accounts records with `npx plugin-kit record --account <alias>` instead, which redacts credentials,
emails, phone numbers and home directories before it writes. This repository's fake accounts need no redaction.
