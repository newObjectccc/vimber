# Work across sessions

Start with [one session card](start.md#session). Imagine one agent editing sign-in while another runs tests. Check questions first, read new replies, then send the same acceptance criteria to the sessions you choose. These steps start on the canvas. Press `⌘;` to leave a terminal. Use `Ctrl+Alt` for `⌘` on Linux and WSLg.

<a id="triage"></a>

## Pending, running and unread

| Question | Top bar | What to do |
| --- | --- | --- |
| Who needs me? | Pending | Use `]a` / `[a` to find a question, sign-in prompt, approval or error. Press `i` to use the terminal |
| What is still running? | Running | Look for starting or active sessions. Codex can keep working while it waits. Enter its terminal and press `Shift ←` for [queued questions](start.md#pending) |
| What arrived while I was away? | Unread | Jump across projects with `]u` / `[u`. Selection preserves the reminder. Reading with `Enter` or successfully attaching with `i` clears it |
| Where is a result I already read? | Sessions | Use `]d` / `[d` to move among finished turns. Review the result to check whether the task passed |

Each filter counts sessions. One session can appear in several filters, so adding the numbers can count it twice. **Unread · 3 minutes ago** measures time since the last identifiable reply finished. Hover to see the completion time.

Vimber prefers the CLI’s timestamp. Otherwise it estimates the time from the first observation of a completed turn. Silence, an approval prompt, an error or an interruption won’t create a new unread reply. See [completion signals](#signals) if a reminder is missing.

<a id="signals"></a>

## When an agent shows no completion time

| CLI | How Vimber recognizes a completed turn |
| --- | --- |
| Codex, Claude Code, Droid, Pi, Grok Build | Session records, hooks or extension events |
| Qwen Code, GitHub Copilot | Hooks attached to newly launched sessions. Check [minimum versions](settings.md#notes) and start a new session |
| OpenCode, MiMo Code, Kimi Code, Gemini CLI, ZCode, Aider, Crush | Vimber estimates from reply markers and the input area. Window width, themes, language and CLI version can affect detection |
| Other commands without a recognizable signal | You can see terminal activity, but the completion time may be missing |

To try it, ask a signed-in CLI for a short reply. Immediately return to the canvas and switch to another card. When the reply finishes in the background, look for **Unread** on the first card. Following the latest output in the foreground counts as reading it. This test uses the CLI’s account and quota.

<a id="find"></a>

## Find a session without changing the layout

1. Press `⌘K` and combine a project name, agent and part of a title. This searches sessions across projects, including archived cards. To look in drafts or on-screen previews, use `/` on the canvas.
2. In the list, press `Enter` to read in place. An archived card stays archived. To locate a visible card while keeping the unread marker, use `⌘Enter`. Jumping with `]u` expands its group and brings an archived card back to the canvas.
3. While reading, scroll with `j` / `k`, follow the latest output with `G` and return with `q`. Use `i` to reply. You can also [open a local HTML report](keys.md#reports) beside the terminal.

If a project seems to be missing, clear sidebar filters and check the sessions-only switch and the eye beside the project. `:showall` makes every project visible. Review [MCP access](settings.md#mcp) first because showing a project restores access for authorized clients.

<a id="organize"></a>

## Rename, group and arrange cards

Press `r` on each card and name them “Sign-in changes” and “Regression tests”. Press `Enter` to confirm. Lowercase `h j k l` moves focus. Uppercase `H J K L` moves cards.

1. Press `v` on the first card, move to the second and press `Space` to include it. Press `g` to group the selection. `Esc` leaves selection mode.
2. Press `zc` inside the group to fold it. Press `Enter` on the folded group to expand. `zd` dissolves the group and keeps the cards.
3. Use `:arrange` to lay out the current project. To fit the view to the cards without rearranging them, use `za`. On the canvas, `u` undoes recent layout edits.

<a id="drafts"></a>

## Draft and send to one or more agents

- For **one card**, press `cc` to write a draft. Save and return with `⌘S`. Find it again with `:drafts` or preview with `:send`. To draft before launching a new session, use `Space p`.
- For **several cards**, select with `v` and `Space`, then press `c` to write a shared draft. `⌘Enter` opens the preview. To edit individually, use `⌘S` to append to each draft, then `S` to preview.
- **In the preview**, check each target and the full message with `j` / `k`. Press `Space` to exclude or include an entry, or `Esc` to go back. Only `⌘Enter` in the preview starts sending. Canvas undo cannot recall a sent message.

If delivery is uncertain or text was pasted without pressing Enter, use `i` and inspect the original terminal before trying again. After checking, `:checked` clears the warning and keeps the draft without resending. For ongoing shared instructions, [link a Markdown document](settings.md#notes).

<a id="fork"></a>

## Fork a conversation at a chosen turn

To try another approach, select a card with available history and type `:fork`. Use `j` / `k` to choose the last turn to include and `v` to inspect the text. Review the target agent and context. To remove sensitive details, choose an editable excerpt and trim it first.

Use `w` to choose a shared directory or a separate Git worktree. Two agents sharing a directory can edit the same file. Saving a separate worktree creates it at the confirmed Git commit. `⌘Enter` saves and `Esc` cancels. Read the new card before interacting. To reuse just the agent type and working directory, use `:clone`.

<a id="recover"></a>

## Archive, restore, stop or delete

| Goal | Action | Result |
| --- | --- | --- |
| Clear space temporarily | Press `dd` on the canvas | Archives the card while its process continues. Press `u` right away to undo |
| Bring an archived card back | Press `Ctrl h` for the sidebar. Filter by **Archived** with `f`, select with `j` / `k` and press lowercase `l` | Restores the card to the canvas. To read in place, use `Enter` |
| Continue after closing Vimber | Reopen the app, select the card and press `i` | [Reattach to the terminal](start.md#resume) if tmux still has the process. After exit, recovery depends on the CLI and local history |
| Stop this card’s processes | Type `:stop` and verify the title before confirming | Stops associated processes and retains the card and draft |
| Delete a local record | Type `:delete` and confirm only if you intend to delete it | Also removes related local drafts and fork snapshots and clears undo history. The CLI keeps its own history |

Pay attention to focus. A single `d` in the sidebar requests deletion. On the canvas `dd` archives the card. Press `n` or `Esc` to cancel a stop or deletion prompt.
