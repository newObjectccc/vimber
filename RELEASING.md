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

## Linux and Windows packages

Use the same clean commit and version on each build host. On Debian 12 x86_64 and ARM64, follow the [Linux build prerequisites](guides/en/start.md#linux-build) and add `rpm`, `zip` and `unzip`. Start at the repository root. Supply a new output directory per architecture. Use native Rust, Node and system libraries on each machine.

```sh
(cd app && npm ci --ignore-scripts)
arch=$(dpkg --print-architecture)
mkdir -p ../linux
node scripts/linux-release.mjs "../linux/$arch"
(cd "../linux/$arch" && sha256sum -c SHA256SUMS.txt)
```

Each directory contains the DEB, RPM, tar archive, Windows WSL 2 ZIP with the same DEB, and checksums. The script checks architecture, metadata, runtime linkage and license files. Linux packages come without bundled drivers. Test the package manager on a clean distribution. Keep each release directory intact.

Before testing, compare `dpkg-query -W vimber` or `rpm -q vimber` with the package version and run `dpkg -V vimber` or `rpm -V vimber`. When upgrading from an older Fedora build, use `dnf install` with the new RPM path. A successful `dnf reinstall` can leave the previous version in place.

Use an ordinary test account with Bash, Xvfb, xauth, xdotool, D-Bus and ImageMagick on a disposable test system. After installing the DEB, run the commands below. The GUI test creates a private display, profile, tmux socket and local test CLI. It leaves screenshots and the printed profile for inspection. It can also exercise an installed RPM or the path to the extracted `vimber` binary.

```sh
qa=$(mktemp -d)
bash scripts/test-linux-package.sh /usr/bin/vimber "$qa/screens"
bash scripts/test-wsl-package.sh "../linux/$(dpkg --print-architecture)"
```

The second check simulates APT without elevating privileges. Before claiming Windows validation, also test extracting the full ZIP to a folder with spaces, launching `Install-Vimber.cmd`, starting the app from Start and reconnecting to a live terminal on Windows with WSLg. Check the failure path on WSL 1 or a mismatched architecture.

## Include Intel Mac or Linux assets

The Mac packaging host is Apple silicon. To add a standalone Intel app, install the Rust target and set `VIMBER_WITH_INTEL=1`. For Linux and WSL assets, copy the intact `amd64` and/or `arm64` release directories to a trusted local folder and pass its parent path as below. Omit either setting to leave that platform out.

```sh
rustup target add x86_64-apple-darwin
export VIMBER_WITH_INTEL=1
export VIMBER_LINUX_DIR="$PWD/../linux"
```

Use the local or public Mac commands below in the same shell. The packager checks each Linux manifest before producing one combined `SHA256SUMS.txt`. Verify all checksums and compare the Linux files against the trusted build output. Apple signing and notarization apply only to the Mac apps. Full and its bundled tmux are Apple silicon only. Test an Intel build on Intel hardware before claiming native hardware coverage.

## Publish Linux and Windows WSL 2 packages without Mac archives

On a clean Apple silicon checkout, use `VIMBER_LINUX_DIR` from the previous step to collect the tested builds. Each architecture needs a complete set of DEB, RPM, tar and WSL 2 ZIP files. The script also prepares the plugin kit, notices and checksum manifest.

```sh
tag="v$(node -p 'require("./app/package.json").version')"
node scripts/macos-release.mjs linux release
node scripts/macos-release.mjs verify-linux release "$tag"
```

Continue to the GitHub steps below and use `verify-linux` in place of `verify` for both checks. This mode compares the embedded DEB and installer scripts byte for byte and rejects all Mac archives. A release containing a Mac app always requires the signing, notarization and `verify` steps below.

### Optional Pocket test APK for private repositories

Confirm the GitHub repository is private. To include an Android test build alongside Linux and WSL, follow the [Pocket guide](app/pocket/README.md) to build an ARM64 release APK. Before building, export `RUSTFLAGS="--remap-path-prefix=$HOME=/builder"` to keep local paths out of the native library. Sign outside the checkout with the existing test key. Install over the previous version on a test device and check that preferences survive. With JDK 17, Android SDK Build Tools and `ANDROID_HOME` configured, set both variables before running the `linux` command above.

```sh
export VIMBER_PRIVATE_RELEASE=true
export VIMBER_POCKET_TEST_APK=/path/to/signed-pocket.apk
```

Keep `VIMBER_PRIVATE_RELEASE=true` for `verify-linux`. Actions reads repository visibility from GitHub. Verification checks the independent Pocket version, package ID, ARM64 ABI, signing certificate and checksum. Label `-test.apk` as an Android test build in the release notes. Unset the two variables after publishing. Before making the repository public, remove test APKs, regenerate checksums and verify the assets again. Never upload signing keys or passwords.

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

When shipping Full, put the `-full-arm64.zip` download first in the notes, alongside its checksum, supported hardware, plugin versions and [first steps](guides/en/start.md). Publish signed plugin assets in their own repositories under stable version tags before advertising online installation. Test both `:plugins` downloads and `u` checks from the distributed build without GitHub credentials.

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
