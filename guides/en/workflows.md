# From ticket to staged change

Follow one fictional release ticket through Work Station and Codediff. You can stop after reading the comments without sending a prompt or connecting a service.

<a id="drivers"></a>

## Open the ticket and Git views

Type `:plugins` on the canvas. The full Mac build includes **Work Station** and **Codediff**. Check that both are enabled. For a new installation, choose **Install plugin…** and open a signed `.vimber` file. For an installed plugin, choose **Update from file…** or press `u` to check for updates.

[Check versions and installation](updates.md#versions) · [Update from a local file](updates.md#file) · [Set up GitHub checks](updates.md#github) · [Pin or roll back](updates.md#rollback)

Use `Space w` or `:work` for Work Station and `Space g` or `:diff` for Codediff. Both follow the [desktop language](start.md#language). Your ticket text, diffs and drafts keep their original language.

<a id="ticket"></a>

## Try an offline ticket in Work Station

Use the [offline example repository](https://github.com/newObjectccc/vimber-source-example). If you already have its `source-company-<version>.vimber` file, skip the build. Otherwise run these commands from **that repository** using Node.js 22.

```sh
npm ci --ignore-scripts
npm test
npm run build
```

1. In Work Station press `s` then `a`. Choose Install from file and select the package in `dist/`. The local sample is a community source. Review the input type before installing.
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

<a id="duty"></a>

## Monitor tickets with AI on call

1. [Connect a source](#sources), then press `w` in the task list. Press `t` to test the rules, then `Enter` to choose a source scope, project, session and mode. Move with `Tab`. Press `⌘Enter` to start when ready.
2. Start with **Notify only** and leave the immediate check off. Existing tasks form a baseline. Later changes trigger notifications without sending issues to a CLI. **Ask first** can send a summary to the selected session for analysis using its permissions and quota. You review the next action before dispatch.
3. Keep Vimber running. In the on-call view, use `j` / `k` to select a suggestion, `Enter` to review it, `i` to open the session and `p` to pause or resume. Press `e` to edit the settings.

**Missing a notification?** Refresh the task list with `r`, check the connection, account and selected scope, then check whether monitoring is paused. If delivery is uncertain, inspect the original terminal before using `:checked` to clear the warning. Avoid sending the same message twice. External clients need separate [MCP access](settings.md#mcp) to read issues.

<a id="diff"></a>

## Stage a single hunk in Codediff

Select a card for a Git project and press `Space g`. Start on a disposable branch with two separate edits to one tracked file. Use `1` for the working tree, `2` for the session, `3` for staged changes and `4` for a comparison with local main.

1. Press `Enter` to enter the diff, then `]c` to select the second change.
2. In the working tree, press `Shift S` to stage only the selected hunk. Under `3` verify the staged hunk. Return to `1` to check the other edit is still unstaged.
3. To undo, select the staged hunk and press `Shift S` again. If the file changed meanwhile, refresh with `r` and review again. Staging does not commit or push.

![The same TypeScript file has staged and unstaged edits. Compare both sides before committing.](../../docs/media/partial-en.webp)

A session filter helps you locate changes. Other processes can edit the same file. Check the branch and the staged diff before opening the commit dialog. Cross-worktree previews and branch comparisons are read-only.

Use lowercase `s` for a **whole file or mode change**. In a partially staged file, use `[c` / `]c` to move between unstaged and staged changes. Even a change to the executable bit alone can be selected. Read the footer to check whether the action will stage or unstage.

When a directory replaces a file named `notes`, select the old file’s deletion, press `s` and verify under `3`. The new `notes/draft.txt` still needs to be staged separately. If undoing the deletion reports a path conflict, review and unstage the conflicting child first. Press `c` to review the **entire index** and `Esc` to cancel. Use `⌘Enter` only when ready to create a local commit.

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
