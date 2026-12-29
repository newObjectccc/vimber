# Contribute to Vimber

Start with a reproducible user action, a test for a keyboard interaction, a clearer example or an independent plugin. Pick the repository that owns the behavior.

<a id="repositories"></a>

## Find the right repository

| Repository | Maintains |
| --- | --- |
| [vimber](https://github.com/newObjectccc/vimber) | Canvas, terminals, Pocket, relay, plugin APIs and this site |
| [vimber-workstation](https://github.com/newObjectccc/vimber-workstation) | Task sources UI, delegation, review and retries |
| [vimber-codediff](https://github.com/newObjectccc/vimber-codediff) | Reviewing and staging Git changes |
| [vimber-source-example](https://github.com/newObjectccc/vimber-source-example) | Offline example and test fixtures |
| [vimber-source-linear](https://github.com/newObjectccc/vimber-source-linear) | Mapping Linear issues and discussions |
| [vimber-source-outlook](https://github.com/newObjectccc/vimber-source-outlook) | Mapping flagged mail in one folder |
| [vimber-source-feishu](https://github.com/newObjectccc/vimber-source-feishu) | Mapping your incomplete tasks |

<a id="test"></a>

## Test the desktop

Use the [desktop prerequisites](start.md#build) from the main checkout. Use fictional records in screenshots and tests. For a first documentation or UI change, start with the following checks.

```sh
(cd app && npm ci --ignore-scripts && npm test && npm run build)
node scripts/docs/build.mjs --check
node scripts/docs/examples.mjs
```

For a Rust, protocol, mobile or relay change, run the related checks in [CONTRIBUTING.md](https://github.com/newObjectccc/vimber/blob/main/CONTRIBUTING.md). Independent drivers and sources have their own test instructions. Normal development requires no publisher private key.

<a id="plugin"></a>

## Share a plugin

Start with a [tested starter](plugins.md#choose) and keep its repository independent. Use the main repository’s **Plugin showcase** issue template to propose a listing. Describe a complete user action and include the following details.

- A source repository, versioned package, checksums, license and maintainer contact.
- Minimum supported host, API and dependency versions.
- Every permission, what is stored, any network destinations and behavior if access is denied.
- A fictional sample, installation, update, rollback and removal instructions.

A listing is a documentation contribution. Signing and privileged host capabilities have a separate review. For a new capability, explain the smallest host change and the behavior of old packages before writing code.

<a id="site"></a>

## Edit this site

Edit both language files in `guides/`. Preserve paired section IDs so the language link keeps readers in the same section. Build the static output from the repository root.

```sh
node scripts/docs/build.mjs
node scripts/docs/build.mjs --check
open docs/index.html
```

Check a narrow screen, keyboard focus and the other language. Commit the sources and generated files together. The site uses relative links and works from a local copy of `docs/`.

<a id="report"></a>

## Send a useful report

Include the versions, platform, starting state, steps, expected result, observed result and a small test case. For visual changes include a clean before/after pair. Explain how to undo storage or permission changes.

Do not publish logs with tokens, prompts, project paths, names or live task content. Use the [private reporting process](https://github.com/newObjectccc/vimber/blob/main/SECURITY.md) for sensitive issues.
