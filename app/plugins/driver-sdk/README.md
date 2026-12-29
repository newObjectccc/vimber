# Vimber Driver SDK v1

[简体中文](README.zh-CN.md)

This snapshot contains the builder, signing tools and shared helpers. The `sdk/` directory in each plugin repository is self-contained. To upgrade it, replace the whole snapshot and run that repository’s tests. Each driver takes its release version from its own `package.json`.

| File | Purpose |
| --- | --- |
| `protocol.js` | Envelope, signature domain, size limit and version checks |
| `build.mjs` | Bundle `src/driver.js` and its styles using esbuild, with no external imports |
| `keygen.mjs` | Create a new Ed25519 key pair for a publisher. The private key goes to a new file outside the repository. |
| `release.mjs` | Rebuild from source, check `publisher.json` and sign with the specified private key |
| `verify.mjs` | Verify signature, ID, service and API version without running the module |
| `i18n.js` | Handle the explicit UI preference, language changes and numbered placeholders |
| `session.js`, `deadlines.js`, `text.js`, `ui.js` | Session labels, dates, text escaping and UI helpers |

## Build from a plugin checkout

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run release -- "$VIMBER_SIGNING_KEY_FILE"
npm run verify -- dist/example-1.0.0.vimber
```

The first three commands require no private key. For a release, point `VIMBER_SIGNING_KEY_FILE` at the maintainer’s existing PKCS#8 file and use the actual package name in the last command.

The build reads only this repository. It produces an ES module with separate CSS. The default export has `{ kind, panel, create(context) }`. The instance returned by `create` implements `open` and `close` and can implement `dispose`. Register page listeners using `context.listen` to release them when the instance is disabled or replaced.

## Language

In Vimber, open **Settings → Language** or run `:language en` or `:language zh-CN`. English is the default. No account or separate plugin preference is required.

Call `setLanguage(context.language)` from `sdk/i18n.js` when creating the driver. Implement `setLanguage(value)` on the returned instance to update an open view without discarding a draft. `localize(build)` immediately runs a builder and reruns it on changes. Unsubscribe per-view builders on disposal. Keep task data and session identifiers unchanged. Use `tr(en, zh, ...values)` for a short label or `translator(zhCatalog)` for a full catalog. Use `changes` for English release notes and optional `changesZh` for Simplified Chinese. The Node author tools accept `VIMBER_LANGUAGE=zh-CN`.

## Versions and trust

In `plugin.json`, `api` and `serviceVersion` are both 1. `entry.version` stays at `0.1` to preserve the configuration protocol. Release numbers have three integer components such as `1.2.0`. A `.vimber` file is UTF-8 JSON up to 512 KiB. Its `format` is `vimber-driver/1`, `payload` is the original string containing metadata, version, JavaScript and CSS, and `signature` uses standard Base64. The signed bytes are the UTF-8 encoding of `Vimber driver v1\n` followed by the exact payload string.

A signed driver can access the entire host window. Review code and dependencies before signing. Each public key is bound to a plugin ID and host service. For a fork, run `node sdk/keygen.mjs "$HOME/private/new-key.pem"`, put the printed public key in the fork’s `publisher.json` and update `app/plugins/official-keys.json` in your own Vimber build. Existing releases reject unknown keys. Reuse the same key for normal updates.

The tools use the Ed25519 interfaces in [Node.js crypto](https://nodejs.org/api/crypto.html). Maintainers sign locally. CI produces unsigned builds.
