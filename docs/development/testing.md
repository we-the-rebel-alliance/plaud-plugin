# Testing

The suite has three projects. `npm test` runs all of them, and `npm run check` runs them with the rest of the gate.

| Command | Project | What it proves |
|---|---|---|
| `npm test` | all three | every project below, in one run |
| `npm run test:unit` | `unit` | the handlers, the provider mapping, the settings, the export matcher and the recorded fixture |
| `npm run test:host` | `host` | the built plugin loads in the embedded OpenCode 2.4.5 host and behaves |
| `npm run test:pack` | `pack` | the packed tarball installs alone and loads under stock OpenCode |

A single file runs the same way: `npx vitest run --project unit test/export.test.ts`.

## The unit suite

- `test/status.test.ts`, `test/accounts.test.ts`, `test/events.test.ts` and `test/recent.test.ts` drive the handlers
  against the synthetic provider.
- `test/late-uploads.test.ts` covers a device that reaches Plaud late: the settle window, the two-week lookback and the
  `expired` gap.
- `test/provider.test.ts` pins Plaud's wire shapes: the host result unwrapping and every payload reader.
- `test/manifest.test.ts` holds the package, the method table and the sources to the manifest they declare.
- `test/settings.test.ts` holds the options to their schema and defaults.
- `test/skills.test.ts` covers the skill loader: the YAML frontmatter and every check it refuses.
- `test/export.test.ts` covers the plan and the commit, the destination rules and the atomic write.
- `test/matcher.test.ts` compares the export's matcher with the host's own `evaluate`, on the cases the two must agree
  on. If OpenCode changes its matcher, this test fails; the fix is in the plugin, never in the expectation.
- `test/fixture.test.ts` replays `fixtures/conformance.json` through the handlers, so a changed answer fails the test
  instead of drifting from the recording.
- `test/unit/` holds the repository's own gate: the brand guard and its self-test, the lockfile floors, the bundled
  notices, the dead-code sweep and the repository style (the README, the docs site, the CI workflows and the legacy
  words).

## The host suite

`test/host/` boots a real embedded OpenCode 2.4.5 host on a loopback fake Plaud and loads the built plugin in it. It
covers the tool list and the one namespace, the three doors, the access levels, Code Mode, the export's approvals and
the `external_directory` gate, the skills and the pass-through tools. It reads `dist/`, so run `npm run bundle` first,
as `npm run check` does.

## The pack suite

`npm pack` writes the tarball a consumer installs. `test/pack.test.ts` checks its file list, extracts it into an empty
project, installs it with the host package that stock OpenCode provides, and loads its `./server` entry there.

## The fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. Its two accounts are synthetic: a
deterministic fake Plaud provider in `test/fixtures/plaud-provider.ts`, driven through the plugin's own handlers.
Rebuild it with `npm run fixtures`.

A plugin with real accounts records with `npx plugin-kit record --account <alias>` instead, which redacts credentials,
emails, phone numbers and home directories before it writes. This repository's fake accounts need no redaction.
