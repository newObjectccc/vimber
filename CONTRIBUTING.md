# Contribute to Vimber

[简体中文](CONTRIBUTING.zh-CN.md) · [Security](SECURITY.md)

Use this repository for the desktop and Pocket apps, relay, native services, bundled source verification and shared contracts. Change driver behavior in [Work Station](https://github.com/newObjectccc/vimber-workstation) or [Codediff](https://github.com/newObjectccc/vimber-codediff). Each [source](README.md#from-ticket-to-commit) has its own mapping, fixtures and tests. Prefer [panels or source adapters](app/plugins/README.md) for extensions within the public contracts.

## Interface languages

Write app-owned labels as English literals and add Simplified Chinese values in the matching `zh-CN.js` catalog. Use `tr('Open {0}', name)` to keep user input separate. Preserve numbered placeholders. Rebuild persistent labels on language changes. Keep previously saved content, command names, shortcuts, protocol fields and IDs stable. Avoid translating arbitrary CLI output, filenames or task text.

Check an empty profile and a previous layout with no preference. Both should open in English. Switch in **Settings → Language**, check the menu and plugin, reopen and switch back. Pocket uses its own saved choice. Test a Chinese title in English UI and an English title in Chinese UI. See [language tests](app/test/language.test.js) and [catalog checks](app/test/language-catalog.test.js).

## Run locally

On Linux and Windows with WSL 2, follow the [Linux prerequisites](guides/en/start.md#linux-build). Run `npm test` and `npm run build` from `app`, then `cargo test --locked --lib` from `app/src-tauri`. For an installed build see [package checks](RELEASING.md#linux-and-windows-packages). The app bundle, Apple signing and Pocket tests below need a Mac.

On a Mac, use Node.js 22.14+ in the 22.x series with npm, stable Rust 1.97+ with Cargo, Xcode Command Line Tools and tmux for terminal tests. See the [environment checks](guides/en/start.md#requirements). Run the following from the root without production credentials. For development run `npm run tauri -- dev` in `app/`.

```sh
(cd app && npm ci --ignore-scripts && npm test && npm run build)
(cd app/pocket && npm run build)
(cd app && node plugins/check.mjs plugins/sources/*.vimber)
(cd app/src-tauri && cargo test --locked --features e2e -- --test-threads=4)
(cd relay && npm ci --ignore-scripts && npm test)
```

### Test driver upgrades

From `app/` prepare two directories containing signed `work-station.vimber` and `codediff.vimber`. Include at least one newer version. The other can be identical to exercise reinstallation. Use isolated application data and a private tmux socket.

```sh
npm run build
(cd src-tauri && cargo build --locked --release --features tauri/custom-protocol,e2e --bin vim-canvas)
sandbox="$(mktemp -d)"
cp "${CARGO_TARGET_DIR:-src-tauri/target}/release/vim-canvas" "$sandbox/Vimber"
export VC_TEST_BINARY="$sandbox/Vimber"
export VIMBER_RELEASES="$HOME/fixtures/previous"
export VIMBER_UPDATES="$HOME/fixtures/next"
node test/native/official-plugins.mjs "$sandbox"
node plugins/seed.mjs "$sandbox/Plugins" "$VIMBER_RELEASES"/*.vimber
node test/native/official-plugins.mjs "$sandbox"
```

E2E binaries execute test scripts. Keep them local. See [the desktop guide](app/README.md) for other workflows. Rebuild distribution binaries from clean sources using the [release guide](RELEASING.md).

### Test first launch without a system tmux

After the previous steps, set `VIMBER_FULL_LOCAL` to the absolute path of the verified Full ZIP you built locally. From `app/`, use a fresh directory to exercise its runtime with the test binary. The test uses a private socket, temporary home and a local stand-in for Pi. It checks the language switch, path entry, CLI rescan and reconnection to the same process.

```sh
first="$(mktemp -d)"
ditto -x -k "$VIMBER_FULL_LOCAL" "$first"
test_bin="$first/Vimber.app/Contents/MacOS/Vimber"
cp "$VC_TEST_BINARY" "$test_bin"
VC_TEST_BINARY="$test_bin" node test/native/first-session.mjs "$first"
```

## Update the handbook

Edit the [English and Chinese chapters](guides/README.md) together. Keep the section IDs aligned. After installing dependencies in `app/`, run the following from the repository root.

```sh
node scripts/docs/build.mjs
node scripts/docs/build.mjs --check
node scripts/docs/examples.mjs
open docs/index.html
```

Try the language switch, search, narrow screens and the example you changed. Commit the source and generated files together. See [site maintenance](scripts/docs/README.md) for offline checks and the separate Pages review.

## Share a plugin

Use [Plugin showcase](.github/ISSUE_TEMPLATE/plugin-showcase.md) to propose a listing. Include the supported versions, permissions, data handling, a fictional test case, checksums and a rollback path. Follow the [plugin contribution guide](guides/en/contribute.md#plugin). A listing grants no native access or publisher signature.

## Before sending a change

- Keep each pull request focused. Describe the visible behavior, reproduction steps and checks. Remove personal data from screenshots. Cover keyboard and pointer input for interactive changes.
- Preserve compatibility tests for old layouts and installed plugins. Exercise failure and recovery. Keep real tickets, terminal output and credentials out of logs.
- Use code and assets you have permission to contribute. Include third-party credits and licenses. Review `git diff --cached` and the author address before publishing. See [LICENSE](LICENSE).
