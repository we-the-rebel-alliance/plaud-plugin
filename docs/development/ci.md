# CI

Every job runs on the organisation's own runners: the `boxd-public` scale set for this public repository. No job uses a
GitHub-hosted runner, and every action is pinned by commit.

## The required check

`ci` is the one required check. It needs the `docs` job, so a site that does not build fails `ci` as well.

| Job | Runs |
| --- | --- |
| `docs` | `mkdocs build --strict` with the pinned requirements in `docs/requirements.txt` |
| `ci` | the whole gate: typecheck, bundle and the committed-`dist/` freshness check, the unit, host and pack suites, `plugin-kit check` and `plugin-kit docs --check` |

The gate is the same one a person runs locally with `npm ci --ignore-scripts && npm run check`; see
[Testing](testing.md).

## The other workflows

- `docs` builds the site strictly and publishes it to GitHub Pages on a push to `master`. Its deploy job runs only
  then, so a pull request or a manual run builds and stops.
- `release` runs on a tag `v*`. It checks that the tag names `package.json`'s version, runs the gate, packs the tarball
  with the conformance report and `SHA256SUMS`, and creates the GitHub Release. See [Release](release.md).

## Pull requests

A pull request from a fork waits for approval before its jobs run. CI checks `master` and every pull request; it never
pushes to a branch.

Published from `master`, the site is <https://we-the-rebel-alliance.github.io/plaud-plugin/>.
