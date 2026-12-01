# Release

Releases are tags, not npm packages. A consumer installs a tag, and `dist/` is committed, so the install needs no build
step.

## Cutting a release

1. Open one pull request, `chore(release): prepare vX.Y.Z`, with the version in `package.json` and `package-lock.json`,
   the `CHANGELOG.md` section, and `npx plugin-kit docs` when the manifest changed.
2. Merge it once `master`'s `ci` is green.
3. The owner pushes the tag `vX.Y.Z` on that commit. An agent never pushes a tag on its own.

## What the tag does

The release workflow checks that the tag names the version in `package.json`, runs the same gate as `ci`, packs the
tarball with `plugin-kit check --json` and `SHA256SUMS`, and checks the files against `SHA256SUMS` before it creates the
GitHub Release with those files. Each sum names its file by bare name, so `sha256sum -c SHA256SUMS` passes in the folder
a person downloads. A tag that names another version fails before anything is published.

## Installing a release

```sh
opencode plugin add github:we-the-rebel-alliance/plaud-plugin#vX.Y.Z
```

The consumer pins the tag, and OpenCode keeps it on the version it installed. A `master` install is never a release.
