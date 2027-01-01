# Vimber handbook maintenance

The [English and Chinese chapters](../../guides/README.md) are readable as Markdown. Node renders both sets into [docs/](../../docs/) for offline use and GitHub Pages. The product build does not depend on a published website.

## Preview first

Open `docs/index.html` or `docs/zh/index.html` directly. To test the project path using only the public files, run these commands from the repository root. Stop the server with Ctrl C.

```sh
preview="$(mktemp -d)"
ln -s "$PWD/docs" "$preview/vimber"
python3 -m http.server 8080 --bind 127.0.0.1 --directory "$preview"
```

Visit `http://127.0.0.1:8080/vimber/` and `http://127.0.0.1:8080/vimber/zh/`. Test a nested page, a theme comparison, a local search and an in-page language switch. Keep asset paths relative to each page.

## Make a change

Use the same Node.js 22 and locked Markdown renderer as the desktop project. Install the app dependencies once, then rebuild after changing a chapter, template, version, palette, icon or license.

```sh
(cd app && npm ci --ignore-scripts)
node scripts/docs/build.mjs
node scripts/docs/build.mjs --check
node scripts/docs/examples.mjs
```

- Edit `guides/en/` and `guides/zh/` as a pair. Each second-level heading has a preceding explicit anchor. Keep anchor IDs and order identical in both languages. Use relative Markdown links for chapters, and `../../docs/media/` for screenshots.
- Edit `templates.mjs` for shared navigation, the cover and the theme viewer. `docs/assets/site.css` and `docs/assets/site.js` are served directly. The build generates the HTML, search indexes and copies of the app icon and notices. Keep the generated files in the same commit.
- Theme names and colors come from `app/src/themes/palettes.json`. Capture each new theme in the same sample workspace as the other previews. Save a full-size WebP at `docs/media/themes/<id>.webp`. For chapter GIFs include a static `<name>-still.webp` as the initial frame.
- Use fictional data and a separate profile. Check images at full resolution for project names, personal paths, real conversations, addresses, access codes and metadata. Keep raw recordings, credentials, local reports and installers outside the site.
- The check command verifies generated content, locale anchors, local asset paths, internal links and links into handbook chapters from the GitHub READMEs and driver docs. The settings checker ships as a small, read-only script built with the app’s locked Vite version. Rebuild whenever `scripts/docs/appearance.mjs` or its imported parser changes. The offline checker supplies its own bilingual hints, so the site build omits the desktop translation dictionary. The examples check compares the generated script against the full implementation for both languages. Never add telemetry, file access or user input to addresses or persistent storage. The examples command exercises the app’s config parser and keymaps, then builds and checks a panel update, a JSON view and a source package in a temporary kit.

## Refresh a release

When an official plugin changes, verify the signed filenames and the on-screen version transition in both `updates.md` chapters. Keep the example versions separate from the desktop version. Check the archive version in both `start.md` files against `app/package.json` and keep the shell examples in the root READMEs aligned with the handbook. Run `node scripts/docs/examples.mjs` to compare both translations, exercise the width limits against the real parser and try the panel in English, Simplified Chinese and the default fallback. When changing a CLI integration, check the shared context tables in both desktop guides and both `settings.md` chapters.

Use a private demo profile for new captures. Match all twelve palette IDs in `docs/media/themes/en/` (English) and `docs/media/themes/` (Chinese). Check both languages in the theme comparison. The HTML preview in `docs/media/report-*.webp` uses a sample CLI with no provider. The English Work Station and Codediff views use lossless WebP copies of the corresponding `station-en.png` and `partial-en.png` from their repositories. Recheck the captions, demo data, keyboard actions and permissions with the current build.

## Publish and verify the handbook

GitHub Pages serves the [English handbook](https://newobjectccc.github.io/vimber/) and [Chinese handbook](https://newobjectccc.github.io/vimber/zh/) directly from `main` at `/docs`. The repository uses GitHub’s branch publishing settings.

1. Review the contents of `docs/` as public files. The product’s launch decision, repository visibility and release assets are separate decisions.
2. Push the reviewed guides and generated files together to `main`. If the site needs to be re-enabled, choose **Settings → Pages → Deploy from a branch**, select **main** and **/docs**, then save. Keep `docs/.nojekyll`. See [GitHub’s publishing source instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
3. Verify the public URL without signing in, including `zh/index.html` and `themes.html?theme=everforest-light&compare=catppuccin-mocha#studio`. Check all linked repositories and downloads separately. Keep the repository website and both README links in sync with the verified site.
4. Once enabled, pushes that change the publishing source can update the site. To roll back, restore the previous reviewed site sources and generated output together. To take it offline, unpublish Pages in the repository settings.
