# Releasing BrAId

Releases are created through the `Release` GitHub Actions workflow. Do not edit `CHANGELOG.md` or any version number in a feature or fix PR.

## Commit messages

The changelog is generated from commit subjects, so use [Conventional Commits](https://www.conventionalcommits.org/): `feat(scope): ...` (listed under *Added*), `fix(scope): ...` (*Fixed*); `docs`, `refactor`, `perf`, `test`, `ci`, `build` and `chore` are listed under *Changed*. A subject without a recognized type is listed under *Changed* as is.

## Procedure

1. Merge the desired changes into `main`.
2. Open **Actions > Release > Run workflow** on the `main` branch.
3. Enter the next semantic version, with or without the `v` prefix, for example `v0.2.0`.
4. Review the generated release commit and the created Git tag.
5. Review the GitHub release: its description is the changelog entry, and it carries the macOS artifacts (`.dmg` and zipped `.app`, Apple silicon only).

The workflow, in order:

- validates that the version is a new semantic version greater than the current one;
- generates a `CHANGELOG.md` entry from the non-merge commit subjects since the latest reachable version tag (the first release has no previous tag, so it covers the whole history);
- updates the version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`;
- commits the release metadata to `main` and pushes an annotated `vMAJOR.MINOR.PATCH` tag;
- builds the tagged source on a macOS Apple silicon runner (Intel Macs are not supported);
- creates the GitHub release with the changelog entry as its body.

The workflow needs repository write permission and only runs on the default branch. If `main` is protected against direct pushes from GitHub Actions, prepare the release commit locally and push an annotated `vMAJOR.MINOR.PATCH` tag instead:

```sh
node scripts/release.mjs --version v0.2.0
git add CHANGELOG.md package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
git commit -m "chore: prepare release 0.2.0"
git push origin main
git tag -a v0.2.0 -m v0.2.0
git push origin v0.2.0
```

Pushing the tag triggers the `build` and `github-release` jobs directly.

## Notes

- The application is not signed or notarized: macOS may block it at first launch (right-click → Open, or `xattr -cr BrAId.app`). Signing needs an Apple Developer account and the matching secrets in the repository.
- The `CI` workflow type-checks and builds every branch and pull request.
- To try the release script locally without changing anything, run it in a copy of the repository: `node scripts/release.mjs --version v0.2.0`.
