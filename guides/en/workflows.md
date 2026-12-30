# From ticket to staged change

Follow one fictional release ticket through Work Station and Codediff. You can stop after reading the comments without sending a prompt or connecting a service.

<a id="drivers"></a>

## Install and update plugins

[Vimber Full](start.md#archives) includes **Work Station** and **Codediff**. On the canvas, type `:plugins` or press `Space` followed by uppercase `P`. Use `j` / `k` to move, `Enter` to open, `Tab` to move in a dialog and `⌘Enter` to confirm. Both official plugins run in the main window with host privileges. Review publisher, version and access.

1. **Install.** In the standalone build, choose **Get from GitHub** to preview the latest public stable release. Or choose **Install plugin…** and open a signed `work-station-<version>.vimber` or `codediff-<version>.vimber`. Use **Reinstall** for a removed bundled copy.
2. **Update.** Press `u` to check bundled and local files by default. For public releases, choose **Update source → Use official GitHub → Save** for that plugin. You can enable checks at startup and every six hours. Choose **View update**, review and confirm. Unpin a pinned version first.
3. **Offline updates.** If the repository is private, has no stable release or cannot be reached, use a local package. For an installed official plugin, choose **Update from file…**. For [community panels and task sources](plugins.md), use **Install plugin…** to open a `.vimber` file. To update, open the newer file with the same ID and review access.

Press `Space w` to pick up Linear issues in Work Station or `Space g` to review Git changes in Codediff. You can also use `:work` or `:diff`. If an entry is missing, check whether the plugin is enabled.

For bilingual controls, use Vimber 0.2.2 with Work Station 1.5.0, Codediff 1.1.0 and the 1.1.0 sources. Switch [the desktop language](start.md#language) once. Your ticket text, diffs and drafts keep their original language.

<a id="ticket"></a>

## Try an offline ticket

Use the [offline example repository](https://github.com/newObjectccc/vimber-source-example). If you already have its `source-company-<version>.vimber` file, skip the build. Otherwise run these commands from **that repository** using Node.js 22.

```sh
npm ci --ignore-scripts
npm test
npm run build
```

1. In Work Station 1.5.0 press `s` then `a`. Choose Install from file and select the package in `dist/`. The local sample is a community source. Review the input type before installing.
2. Select **Example Company** and press `Enter`. With no external file, `OPS-24` and `UX-12` appear. Open `OPS-24`. Press `d` to inspect the comment asking for acceptance evidence.
3. Stop here to explore safely. Reading the sample needs no service account or CLI call. To build your own input, try the [source starter](plugins.md#source).

![OPS-24 in Work Station. The ticket, project, comment and paired-session controls use fictional data.](../../docs/media/station-en.webp)

<a id="delegate"></a>

## Delegate or request review

Press `p` to check the local project and `e` to choose an agent. Filtering remote issues does not change the working directory.

- **One agent.** Press `g` to delegate directly. Some terminal-only CLIs require a manual first message.
- **Two agents.** Press `c` to define the change and `t` to write acceptance criteria. Choose the executor and reviewer with `e` and `a`. Check the directory, both documents and the round limit before starting from the launch step with `⌘Enter`.

> Starting a real task uses the selected CLIs’ existing permissions and quota. For this example, limit the change to the rollback section of `RELEASE.md`. Ask the reviewer to check that saved sessions can be recovered.

Press `v` to locate the linked cards. `1` and `2` reopen the original execution and review sessions. A returned review sends evidence to the executor. The default limit is three rounds including the first review.

![The demo creates two linked cards, one for execution and one for review. CLI activity is simulated.](../../docs/media/pair.webp)

<a id="diff"></a>

## Stage only the intended hunk

Select a card for a Git project and press `Space g`. Start on a disposable branch with two separate edits to one tracked file. Use `1` for the working tree, `2` for the session, `3` for staged changes and `4` for a comparison with local main.

1. Press `Enter` to enter the diff, then `]c` to select the second change.
2. In the working tree, press `Shift S` to stage only the selected hunk. Under `3` verify the staged hunk. Return to `1` to check the other edit is still unstaged.
3. To undo, select the staged hunk and press `Shift S` again. If the file changed meanwhile, refresh with `r` and review again. Staging does not commit or push.

![The same TypeScript file has staged and unstaged edits. Compare both sides before committing.](../../docs/media/partial-en.webp)

A session filter helps you locate changes. Other processes can edit the same file. Check the branch and the staged diff before opening the commit dialog. Cross-worktree previews and branch comparisons are read-only.

<a id="sources"></a>

## Connect a service

In Work Station press `s`, then `a`. Linear is supplied with the host. The bundled Outlook and Feishu packages require confirmation before installation and authorization.

![Source management before connecting a service in Work Station.](../../docs/media/sources.webp)

| Source | Scope |
| --- | --- |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | Your open issues, projects and comments. Authorize in the browser |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | Flagged mail in one folder. Use a Microsoft Graph user token with `User.Read` and `Mail.Read` |
| [Feishu](https://github.com/newObjectccc/vimber-source-feishu) | Your incomplete tasks. Use a user token with `task:task:read` |

In the source list, press `m` for management. Outlook and Feishu tokens are temporary by default. Use `Shift L` to reauthorize and `Shift D` to disconnect those sources. Check any previously granted MCP or duty access after account or scope changes.
