# CI

Every job runs on the organisation's own runners: the `boxd-public` scale set for this public repository. No job uses a
GitHub-hosted runner, and every action is pinned by commit. The plugin CI is called at `master`, the repository check
v2 is pinned to `1d5cdcc4ce63e6419b3a53ed2f0ce13aa1f173d1`, and the release pins the reviewed commit.

## The organisation's reusable workflow

`.github/workflows/ci.yml` calls `reusable-plugin-ci.yml` from `we-the-rebel-alliance/.github` at `master`, with
`opencode-version: "2.6.7"`. It runs on a pull request, on a push to `master` and in the merge queue, so every plugin
repository runs one CI.

The called workflow's jobs report their checks as `plugin / <job>`: `check` runs `npm run lint`, the typecheck, the
committed-`dist/` freshness check, `npm test` (the unit, host and pack projects), `plugin-kit check` and
`plugin-kit docs --check`; `docs` runs `mkdocs build --strict` with the pinned requirements in `docs/requirements.txt`;
`actionlint` lints the workflows with the organisation's runner labels; and `install` installs the pushed commit in
OpenCode 2.6.7 as a smoke test.

## The repository's own jobs

Three jobs in `ci.yml` are this repository's own checks and standards calls:

- `docs` builds the site strictly with the pinned requirements, then proves the built site carries its self-hosted
  OpenMono and Inter faces and asks no font host ([decision 0040](https://github.com/we-the-rebel-alliance/principles/blob/master/decisions/0040-every-repository-sets-code-in-openmono.md)).
- `brand` runs `node scripts/brand-guard.mjs --self-test`, which plants a product name and a stale allowlist entry and
  fails unless both are caught, then `node scripts/brand-guard.mjs`, which reads every runtime file and fails on a name
  that `scripts/brand-allowlist.json` does not hold for it.
- `repo-check` calls `reusable-repository-check-v2.yml` pinned to `1d5cdcc4ce63e6419b3a53ed2f0ce13aa1f173d1`
  with `scripts_ref` at the same commit, `kind: plugin`, `check_site_assets: true` and `check_llms: true`, the
  organisation's repository standards check (decision 0058): the README's sections and managed header, the `AGENTS.md`
  baseline and its line budget, `CODEOWNERS`, the docs pins, the workflows' pins and runner labels, and the house style;
  it also builds the site and rejects any loaded script, stylesheet, image or font from another host, and proves the
  site publishes a non-empty `llms.txt`.

## The required check

The organisation's ruleset requires a check named exactly `ci`, and a called workflow reports its own jobs' names, never
that one. So `ci.yml` keeps a top-level job named `ci`: it needs `plugin`, `docs`, `brand` and `repo-check`, runs even
when one failed or was cancelled (`if: always()`), and fails unless every result succeeded, so a skipped job can never
pass the required check.

A person runs the same steps locally with `npm ci --ignore-scripts && npm run lint && npm run check`; `npm run check`
runs the typecheck, the bundle, `npm test` and both `plugin-kit` checks, and `npm test` includes the brand guard's
self-test and its scan of the tree. See [Testing](testing.md).

## The other workflows

- `.github/workflows/docs.yml` builds the site strictly, proves its faces and asks no font host, then publishes it to
  GitHub Pages. The deploy job carries the push-to-master condition, so a pull request or a manual run on another branch
  builds and stops.
- `.github/workflows/release.yml` calls `reusable-plugin-release.yml` at the reviewed commit
  `676c58ee37ae4d3661ffca68150f37bfe84adabc` on a tag `v*`. The called workflow checks that the
  tag is on `master` and names `package.json`'s version, packs the tarball with the conformance report and
  bare-filename `SHA256SUMS`, and creates the GitHub Release. See [Release](release.md).

## Pull requests

A pull request from a fork waits for approval before its jobs run. CI checks `master` and every pull request; it never
pushes to a branch.

Published from `master`, the site is <https://we-the-rebel-alliance.github.io/plaud-plugin/>.
