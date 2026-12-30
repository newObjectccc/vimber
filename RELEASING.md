# Release Vimber

[简体中文](RELEASING.zh-CN.md) · [Contributor checks](CONTRIBUTING.md)

The desktop, Pocket, two drivers and four source projects have independent versions. Each repository controls its tags and releases. Before going public, enable private vulnerability reports and check publication rights, assets, Git history, identities and the actual downloads.

## Choose a build

The standalone desktop uses only this repository. It includes three source packages that require Work Station to use. For a preloaded build, obtain verified releases of [Work Station](https://github.com/newObjectccc/vimber-workstation/releases) and [Codediff](https://github.com/newObjectccc/vimber-codediff/releases). Both build modes produce a standalone plugin kit with bilingual guides.

Use a clean checkout on Apple silicon with Node.js 22.14+ in the 22.x series, stable Rust, Xcode, Python 3 and tmux. Run the contributor checks. Ensure the three desktop version fields agree. Pocket has a separate version.

Recommend **Full** to new users on Apple silicon. [The runtime builder](scripts/macos-tmux.mjs) downloads pinned source archives for tmux, libevent, utf8proc and jemalloc, verifies their SHA-256 digests and builds them with the system tools. For an offline build, set `VIMBER_RUNTIME_SOURCES` to a directory containing all four archives under their original filenames. The standalone build skips this step. Full signs the helper and library before the outer app and includes their license files.

```sh
node -p 'require("./app/package.json").version'
node -p 'require("./app/src-tauri/tauri.conf.json").version'
grep '^version =' app/src-tauri/Cargo.toml | head -1
git status --short
git log --all --format='%an <%ae> | %cn <%ce>' | sort -u
(cd app && npm ci --ignore-scripts && node plugins/check.mjs plugins/sources/*.vimber)
```

Rebuild and verify updated official sources in their own repositories. Use `cmp` against the matching files in `app/plugins/sources/`. Review themes, icons, runtime dependencies and [notices](THIRD_PARTY_NOTICES.md). Keep private profiles, keychain exports and signing keys outside the repository.

## Rehearse locally

At the repository root choose a new output directory. The script rebuilds, copies, checks optional drivers, adds notices, signs locally, compresses and verifies the extracted result.

```sh
tag="v$(node -p 'require("./app/package.json").version')"
node scripts/macos-release.mjs local release
node scripts/macos-release.mjs verify-local release "$tag"
```

To also produce the preloaded app, supply the actual driver paths in place of the standalone build command.

```sh
node scripts/macos-release.mjs local release "$WS_PACKAGE" "$DIFF_PACKAGE"
```

Archives marked `-local` are for local testing. Use a separate data directory and tmux socket. Check that the standalone edition has no drivers, and that `Space w` and `Space g` work in the preloaded edition. Check both languages, previous profiles, overrides, custom key bindings, first launch, updates, uninstall and session recovery.

Test Full without tmux on the login shell PATH. Confirm that the welcome screen detects the helper, lists a missing CLI, and lets you rescan after adding one. Start a session, quit and reconnect with `i`. The [first-session test](app/test/native/first-session.mjs) uses an isolated test app and a local stand-in for the CLI.

## Sign and notarize a public release

Use [Apple Developer ID and notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). Configure a signing identity and `notarytool` profile in the local keychain. Only the public `VIMBER_TEAM_ID` is needed as an Actions variable.

- `VIMBER_TEAM_ID` contains the ten-character team ID.
- `VIMBER_DEVELOPER_ID` contains the complete Developer ID Application identity including the team ID in parentheses.
- `VIMBER_NOTARY_PROFILE` is the name saved with `xcrun notarytool store-credentials`.

```sh
tag="v$(node -p 'require("./app/package.json").version')"
node scripts/macos-release.mjs public release "$WS_PACKAGE" "$DIFF_PACKAGE"
node scripts/macos-release.mjs verify release "$tag"
```

Omit both package paths for a standalone release. Public mode submits to Apple, staples and verifies the result. Stop on a failed signature, team, ticket, assessment or checksum check. Keep local archives out of public releases. Verify first launch and driver installation on a clean Mac using the downloaded archive.

## Publish through GitHub

The maintainer verifies the account, repository and reviewed commit, then separately creates and pushes the matching `vX.Y.Z` tag. Confirm the checked-out commit matches before creating a draft.

Put the `-full-arm64.zip` download first in the notes, alongside its checksum, supported hardware, plugin versions and [first steps](guides/en/start.md). Publish signed plugin assets in their own repositories under stable version tags before advertising online installation. Test both `:plugins` downloads and `u` checks from the distributed build without GitHub credentials.

```sh
set -e
repo=newObjectccc/vimber
tag="v$(node -p 'require("./app/package.json").version')"
test "$(gh api user --jq .login)" = newObjectccc
test "$(git rev-parse HEAD)" = "$(git rev-parse "$tag^{commit}")"
node scripts/macos-release.mjs verify release "$tag"
gh release create "$tag" release/* --repo "$repo" --draft --verify-tag --generate-notes
download="$(mktemp -d)"
gh release download "$tag" --repo "$repo" --dir "$download"
node scripts/macos-release.mjs verify "$download" "$tag"
```

Review the draft and downloaded files before manual publication. The [read-only workflow](.github/workflows/release.yml) downloads and verifies assets after publication or on manual rerun. It has no publish permission. For a faulty release, pause distribution, document affected versions, retain evidence and ship a new version with fresh checksums. Never silently replace same-name assets.

## Review the handbook separately

Before tagging, compare archive names, versions, CLI support and example commands with [the handbook](guides/README.md). Run `node scripts/docs/build.mjs --check` and `node scripts/docs/examples.mjs` after installing the app dependencies. Review both languages and the contents of `docs/`. [Publishing GitHub Pages](scripts/docs/README.md#publish-only-after-release-approval) is an independent decision. Check any public URLs before adding them to the READMEs.
