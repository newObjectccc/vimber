# Contributing to Vimber

[简体中文](CONTRIBUTING.zh-CN.md) · [Find the right repository](guides/en/contribute.md#repositories) · [Plugin authors](guides/en/plugins.md) · [Private security reports](SECURITY.md)

Start with one action a user can repeat. Include the initial state, expected result, actual result and affected versions. Documentation, a regression test or an isolated sample plugin make good first changes. Discuss changes to native services, permissions, data migrations and public contracts before implementation.

## Choose a home for the change

- [Canvas and terminal UI](app/src) and [native services](app/src-tauri/src) live in this repository.
- [Plugin host](app/src/plugins), [SDK and contracts](app/plugins) govern extension behavior. Drivers and task mappings have [their own repositories](guides/en/contribute.md#repositories).
- [Pocket](app/pocket) and the [relay](relay) share a connection protocol. Include the behavior of older peers when changing it.
- [Handbook sources](guides/README.md) and [site generation](scripts/docs/README.md) cover both languages. Commit the reviewed static output with the source change.

## Run local checks

Use macOS, Node.js 22.14 or a newer 22.x release, stable Rust, Xcode Command Line Tools and tmux. Run commands from the repository root. The standard checks use test fixtures and need no production credentials.

```sh
(cd app && npm ci --ignore-scripts && npm test && npm run build)
(cd app/pocket && npm run build)
(cd app && node plugins/check.mjs plugins/sources/*.vimber)
(cd app/src-tauri && cargo test --locked --features e2e -- --test-threads=4)
(cd relay && npm ci --ignore-scripts && npm test)
node scripts/docs/build.mjs --check
node scripts/docs/examples.mjs
```

For a desktop development build use `npm run tauri -- dev` in `app/`. Keep test data separate from your running profile. Never distribute an e2e binary. It includes a script execution entry point.

## Test the extension boundary

An ordinary panel or source can stay in its own repository. For a [community listing](.github/ISSUE_TEMPLATE/plugin-showcase.md), include a versioned install, sample input, smallest required permissions and a way to roll back. A listing does not grant trusted publisher status.

Check an old and a new package when changing a contract. Replace a bundled `app/plugins/sources/` file only with an intact signed artifact from the corresponding release. Compare bytes and run the host checker. Test missing dependencies, revoked permissions, conflicting commands and unsaved work. See [the native upgrade scenario](CONTRIBUTING.zh-CN.md#实测驱动升级) for a temporary profile and signed fixtures.

## Before opening a pull request

Keep each change focused. Describe the user-visible difference, checks run, untested cases and how to undo migrations. Include keyboard and pointer steps for UI changes. Use synthetic data for screenshots and avoid personal paths, transcripts and access tokens. Review `git diff --cached` and your commit identity. Include attribution for any third-party assets and ensure your contribution can be distributed under [Apache-2.0](LICENSE).
