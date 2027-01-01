# Install and update plugins

**Already have a new `.vimber` file?** Type `:plugins` on the canvas, find the plugin, choose **Update from file…**, check the version and permissions, then select **Update**. You can upgrade Work Station and Codediff independently, usually without reinstalling Vimber.

<a id="versions"></a>

## Install plugins and check versions in :plugins

The public release includes the Plugin Kit. Work Station and Codediff are distributed separately. Use these steps if you already have a plugin or its signed package.

From an agent terminal, press `⌘;` to return to the canvas. Type `:plugins` and press Enter, or press `Space` followed by uppercase `P`. On Linux and WSLg, use `Ctrl+Alt` for `⌘`.

| Look for this name | Open from the canvas | Example signed package |
| --- | --- | --- |
| Work Station | `:work` or `Space w` | `work-station-1.6.0.vimber` |
| Codediff | `:diff` or `Space g` | `codediff-1.1.1.vimber` |

Read the **version next to the name**. **Bundled** means that Vimber has selected the copy shipped with the desktop app. **Update available** and **Queued for idle update** show a target version. Two machines running the same Vimber version can have different plugins.

- **Installing for the first time?** The full Mac build includes both plugins. If yours came without them, use **Install plugin…** to open a signed package or **Get from GitHub** for a public stable release. Choose **Reinstall** to bring back a bundled plugin you removed.
- **Missing an entry?** If the card offers **Enable**, select it and try the command above. Updating a disabled plugin leaves it disabled.
- **Prefer the keyboard?** Use `j` / `k` to move and `Enter` to open. In a dialog, use `Tab` to move, `⌘Enter` to confirm or `Esc` to cancel.

<a id="file"></a>

## Update plugins from a file

For private repositories, offline computers or plugins without a public release, get the signed package from the publisher. If you received a local distribution folder, look in `Extras/`. Authors can also use the signed file from their plugin’s `dist/` directory. Select the `.vimber` file and leave the desktop ZIP, source archive and Plugin Kit unopened.

1. To upgrade Work Station from `1.5.1` to `1.6.0`, choose **Update from file…** on the **Work Station** card and select `work-station-1.6.0.vimber`.
2. Check the name, `v1.5.1 → v1.6.0`, publisher signature and access. Both official plugins run in Vimber’s window with the same access as the app. If you see **Reinstall** or **Roll back**, cancel and check the file version.
3. Select **Update**. In the manager, look for `v1.6.0` beside the name. Open `:work` to check the entry. Projects, sessions, preferences and custom shortcuts stay in place.

![Work Station file update in a demo profile. Review the versions, signature and permissions before confirming.](../../docs/media/plugin-review-en.png)

<a id="folder"></a>

## Check the local update folder

If you receive several packages at once, put them in the same folder, check once with `u` and review each update separately.

1. In `:plugins`, select **Local update folder**. The default is `~/.vim-canvas/plugin-updates/`. If you use a separate profile, use the directory the button opens.
2. Copy the signed packages there with the filenames shown above. Vimber also accepts `work-station.vimber` and `codediff.vimber`. A version in the filename must match the one inside.
3. In the **plugin manager**, press `u` or select **Check for updates**. Select **View update** to review an offer and confirm it. To use a package in Downloads, choose [Update from file](#file).

![Work Station has been updated. Codediff is still on the bundled version until you review and confirm the local update.](../../docs/media/plugin-offer-en.png)

<a id="github"></a>

## GitHub releases and automatic checks

By default Vimber checks the bundled copy and the local update folder. To check public releases, choose **Update source → Use official GitHub → Save** separately for each plugin. Saving starts a check. Choose **Local only** and save to turn off network checks.

- Enable **Check at startup and every 6 hours** to discover new versions. You can still press `u` with automatic checks off. **Every update needs your confirmation.**
- Online checks read the latest stable release of a public repository and its signed package without using personal Git credentials. A push to `main`, a tag alone or a prerelease will not offer an update. For a private repository, use [a local file](#file).
- **No local updates** only covers local copies. Check the source shown on the card to see whether Vimber also checks a repository.

<a id="rollback"></a>

## Defer, pin or roll back an update

| Situation | Action | What to expect |
| --- | --- | --- |
| A workflow is running | Choose **Update when idle**, leave the plugin view and keep Vimber running | Check the version after the work ends. Use **Cancel pending update** before it applies. Saving the update source again also cancels a queued package |
| Keep the current version | Select **Pin** | The card shows **Pinned to v…**. To check again, **Unpin** and press `u` |
| Return to the last installation | If **Roll back to v…** appears, check the target and choose **Roll back and pin** | Vimber activates the previous version and pins it. Unpin before the next update |
| Follow the desktop copy again | Choose **Restore bundled v…** when available | After confirmation the card says **Bundled**. Replacing the desktop app alone can leave a personal installation active |

If the rollback button is missing, use **Update from file…** with a saved, signed older package. Check the **Roll back** prompt. Select **Pin** afterwards if you want to keep that version. Rolling back a plugin leaves previously sent messages, completed tasks and Git commits in place.

<a id="problems"></a>

## Troubleshoot plugin upgrades

| Symptom | Next step |
| --- | --- |
| **Update from file…** is missing | For a new plugin, choose **Install plugin…**. Otherwise unpin it, or wait for a queued update to finish or cancel it |
| No offer after `u` | Check that you are in the manager. Verify the folder, plugin ID, version and source. Checks skip pinned and queued plugins and ignore identical versions |
| Signature, ID or key check fails | Keep your current version. Select an original signed package for this plugin or resolve the [shortcut conflict](settings.md#keymaps). Leave the file contents intact |
| A feature is still missing | Check the plugin and desktop requirements. For example, staging a deletion without including files in a replacement directory requires Vimber 0.2.7 or later. If needed, [upgrade the desktop app](start.md#upgrade) using your original installation method and keep its data directory |

<a id="sources"></a>

## Update task sources and community panels

The meaning of `u` depends on the current view. **Check for updates** in the plugin manager covers the two official plugins. For Outlook, Feishu or a custom task source, open `:work`, press `s`, select the source, press `m` to manage it and `u` to choose a newer file. See [Connect a service](workflows.md#sources) for access and setup.

To update a standalone panel or install a new source package, open `:plugins` and choose **Install plugin…**. For an update, select a newer `.vimber` file with the same ID and review any additional permissions. To make your own extension, see [Build a plugin](plugins.md).
