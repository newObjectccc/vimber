# Vimber Pocket

[简体中文](README.zh-CN.md) · [Desktop](../README.md) · [Device and relay requirements](../../guides/en/pocket.md#requirements) · [Relay](../../relay/README.md)

**Pocket 0.2.11** requires iOS 16.0+, iPadOS 16.0+ or Android 8.0+ (API 26). The Android example build targets arm64-v8a. Update Android System WebView. The offline demo runs on its own. Live sessions need the Mac and a private relay. CLIs stay on the Mac.

**Pocket** is available as source code. [Build and sign the Android app](../../guides/en/pocket.md#android), then [try the offline demo](../../guides/en/pocket.md#demo) without a relay or account.

Read a session, continue a conversation or review a pending request from your phone or tablet. Your Mac keeps the project files, CLI processes, model logins and full history. The Tauri 2 and Preact client runs on Android, iPhone and iPad without installing the CLIs on the mobile device.

## Language

Pocket opens in English. On the pairing screen choose **English → 简体中文** to switch. Once connected, tap the Mac name in the session list to open **Connection and permissions → Language**. The selection applies immediately and is saved on this device independently of the desktop. A warning appears if local storage is unavailable. Your messages, drafts and project names stay in their original language.

## Try it before pairing

Choose **Try demo**. The fictitious Travel Journal project runs offline. Open **Offline map cache strategy** to try code blocks and drafts or **Fix calendar dates across time zones** to preview an approval. Leaving the demo clears its contents.

- Tap the Mac name for connection details and permissions. Tap the project to switch projects or branches. Search by title, agent or branch. The filter menu also includes agent, running work and drafts.
- **Pending** distinguishes questions, command approvals and tasks that need the Mac. **Issues** includes failures, unexpected exits, paused queues and unconfirmed deliveries. Automatic retries show as reconnecting.
- Tap **Unread** to catch up. A session counts once, even after several replies. The final reply must be visible in the foreground to clear the marker. Tap **New reply** to jump down from older messages. In the demo, open **Prepare release notes** and return to the list to see the remaining unread session.
- Open a session. Copy a complete response or just a code block. Use **+** to format a selection as code or quote the latest reply. When the agent is ready, send with the arrow, `⌘ Enter` or `Ctrl Enter`. [While it works](#while-an-agent-is-running), these shortcuts queue the message. Enter alone adds a line.
- Return with the back control or swipe from the left edge. A tablet with 760 CSS pixels of available width shows a collapsible list alongside the thread. Switching sessions, rotating and changing the split preserve separate drafts during the current run. Quitting clears them.
- For an authorized Claude approval, choose a decision, check the project, session and full command, then confirm. Cancel returns the request to pending.

Counts cover synced, unarchived sessions in this project matching the current search, agent and branch. Each sync includes up to 180 active sessions, fewer with long titles. Update both apps. Each device starts with the Mac’s unread state and then tracks reading independently. Pocket stores up to 1,024 opaque project and conversation tags with read timestamps locally, clearing them on unpairing. If storage is unavailable, markers last only for this run. Older Macs without completion timestamps allow Pocket to infer new replies only from observed status changes.

## Connect to a Mac

Both devices need outbound access to the same [private relay](../../relay/README.md). Production builds require `wss://` with a trusted certificate.

1. Keep the Mac awake. Open **Mobile** or `:mobile` in Vimber. Choose **Set up relay** and enter the URL, relay key and computer name. Keep model and SSH credentials out of these fields.
2. Choose **Pair new device** and check the shared project. Replies are enabled by default. Stopping turns, uploads and session management require replies and their own grants. To allow deletion, enable both session management and card deletion. Adding projects, HTML preview, APK downloads and Claude command approvals have separate grants. Enable only what you need.
3. Scan the QR code in Pocket or paste the pairing code. Within two minutes compare the six digits and device type on both sides. Confirm on the Mac only if they match. Keep the code and relay key private.
4. Return to the canvas with `⌘;`. Open an existing thread on the phone, check its last response and reply. A new turn should appear on the original card with the same session ID. Local drafts, an active Mac terminal or an ambiguous prompt can temporarily prevent sending.
5. Revoke access from **Mobile** on the Mac. Online devices clear the pairing. Offline devices lose the ability to reconnect and can remove the stale Mac locally. Removing a Mac on the phone alone leaves the Mac grant intact.

## Answer agent questions on your phone

Open **Pending**, choose a session marked **View question**, then tap **Answer** above the message box. To try this offline, open **Try demo → Design a trip card** and try single choice, multiple choice or **Write my own answer**.

- **Codex** can show `1 question / ⇧← to answer` on the Mac. In Pocket, submit these follow-ups one at a time. For a grouped questionnaire, check the counter and tap **Submit all answers** when every question is complete.
- **Claude Code and Grok Build** support verified single-choice, multiple-choice and written answers. Writing an answer replaces the choices for that question. Submit before any Claude countdown ends. If an existing Claude session misses questions, reconnect it in the updated Vimber after the current turn.
- **Update both apps**, enable replies for this device under **Mobile** on the Mac, then press `⌘;` to return to the canvas. Answering requires neither interrupt nor command approval permission. No option is preselected. You can reopen the same question in the thread without losing your choices. Submitting leaves your message draft alone.
- **Continue on the Mac** for Pi or Droid prompts, sign-in, sensitive inputs, plan approvals, expired requests or when Vimber cannot verify the choices or an empty editor. If delivery is uncertain, check the original session before retrying. Pocket never resends automatically.

## While an agent is running

For live input, use Vimber 0.2.5 or later on the Mac and Pocket 0.2.9 or later. Open a running Codex, Claude Code, Pi, Droid or Grok Build session. Return to the canvas with `⌘;` on the Mac to release the terminal. Handle pending approvals and CLI questions separately.

**Try it offline.** Choose **Try demo → Load homepage images faster**. Type “Also check slow networks.” and tap **Queue**. Before the sample reply finishes, tap **1 queued**, choose **Move text to draft**, then tap **Send now**. The message goes straight to the running Codex task.

- **Queue** needs reply permission. While the agent works, `⌘ Enter` or `Ctrl Enter` also queues. Your Mac sends one follow-up after each reply.
- **Stop → Stop reply** interrupts this turn and keeps your session and draft. Completed actions stay in effect. Send your next instruction when ready. Queued messages wait until you choose **Resume queue**.
- **Send now** adds input to the running task when supported. Check the hint above the editor. When an interruption is needed, review the message and choose **Stop and send**. Cancel to keep your draft. The Mac checks the original session before sending. An active queue follows the reply. A paused queue stays paused.

How each CLI handles **Send now**

- **Codex** accepts input during the turn. **Pi** can act on it at its next step.
- **Droid** accepts live input when the empty editor shows `Enter to steer · Ctrl+Enter to queue`. If you see **Stop & send**, tap it to review and confirm.
- **Claude Code and Grok Build** normally queue on Enter. Pocket asks before interrupting and sending. Older pairs starting with Vimber 0.2.3 and Pocket 0.2.7 also require confirmation for every CLI.

If the Mac cannot verify the editor or delivery, check the original terminal before retrying. Terminal-only CLIs without a verified session and turn history stay on the Mac.

**Stop** and **Send now** also need **Mobile → Permissions → Stop replies and send immediately** on the Mac. This permission is off by default. Save it for the device you already paired.

One device can queue up to five messages per session. Once the Mac confirms them, the phone may disconnect. Keep Vimber open. Each message expires after six hours. If delivery is uncertain, check the conversation before retrying.

Tap the queue to **Remove** an item or **Move text to draft**. Both discard its attachments. Recover or remove failed and expired items before resuming. Check the conversation if another turn started on the Mac.

Quitting Vimber on the Mac, restarting the Mac, revoking replies or changing the authorized root clears unsent messages. Revoking uploads also clears a queue that contains attachments.

## Add a project

In Pocket, **Add project** registers an **existing** Mac folder. To create a missing folder, use `:add` on the Mac. Adding a project from the phone uploads no phone data and starts no agent. In the demo, try **Add project → Trip Photos → Add “Trip Photos”**.

<img src="../../docs/media/pocket-confirm-en.webp" width="260" alt="Check the folder on the final button. The example uses Trip Photos and affects only the demo.">

1. On the Mac open **Mobile → Permissions** for the device. Enable **Allow adding projects**, choose a parent such as `~/Projects` and save. Existing pairings default to off. You can change this without pairing again.
2. In Pocket tap **Add project** beside **Projects**. Tap a folder to descend, use the back arrow to go up, filter child folders by name or refresh the directory. Verify the folder shown on the bottom button before adding. You can reopen an existing project.
3. Pocket switches to the chosen project. The Mac retains its current focus. Tap the project to return, even when the new list is empty. **Create session** needs an additional management grant.

Each device gets one allowed root. Choose only a directory whose existing and future projects and sessions you intend to share within the device grants. The browser omits files, hidden subfolders and symlinks. Revoking project access returns the device to its paired project and leaves added projects on the Mac.

Projects persist with the canvas. Reconnecting to a running Mac restores the current selection. Restarting the Mac app starts from the paired project. Unsent drafts and selected files remain separate for each accessible project in this run. Revoking access or quitting clears affected drafts.

## Sessions and attachments

Change grants under the device's **Permissions** on the Mac. Older pairings never acquire new permissions automatically. Disabling replies also disables uploads and management. Deletion requires management. APK downloads can be granted independently.

- Choose **Create session** and an available Mac agent. The first text or attachment creates the card. Install and sign in to its CLI and accept any initial project prompts on the Mac. To enable shared context hooks on a new Codex card, link the document and use `:restart` on the Mac.
- Attach up to 20 nonempty files totaling 256 MiB with **+**. Older Mac builds may allow only six files totaling 24 MiB. Text is optional. Tap the attachment summary to check or remove files when vertical space is limited. Cancel during transfer to keep the draft and selection. Expand sent summaries for more than four files.
- The Mac prioritizes open sessions and drafts. If a session falls outside the list, Pocket keeps unsent work in memory for this run and checks the project, grants and conversation before restoring it. Revoking uploads clears selected files. Revoking replies also clears unsent text.
- After a disconnect, Pocket asks the Mac for a receipt without resending. Confirmation clears the original draft. **Restore draft** briefly lets you restore the input. It cannot recall the message. If the Mac restarted or the receipt is missing, check the conversation, queue or session list before choosing **Delivered · clear original** or **Not sent · keep editing**. Neither choice sends a message.
- Uploads go to the Mac profile's `uploads/` directory, normally `~/.vim-canvas/uploads/`. Removing a card leaves uploads in place. Check historical references before cleaning up. New Codex sessions can receive PNG and JPEG directly. Other cases use local paths and reading instructions subject to CLI, model and Mac access.
- Archive from the thread menu. Confirm unlinking any shared context. Restore from **Archived** without automatically reattaching documents.
- Before deleting a card, review its project, title and drafts. Confirmation expires after 60 seconds, a relevant change or a lost connection. Deletion ends the terminal, removes the canvas card, drafts and local fork snapshots, and preserves CLI history. Handle running sessions, local interactions and pending approvals on the Mac first.

## Check pictures and follow links

- **Before sending**, use **+ → Image** for photos or **+ → File** for a mixed selection. If a file is empty or over the limit, Pocket keeps valid files and shows how many it skipped and the first reason. Use **Review all** or the compact attachment count to inspect the selection. Tap a picture to enlarge it. Close the preview to keep editing. Some devices rename photos in the system picker.
- **After sending**, update both apps. On your Mac, open **Mobile → your phone → Permissions**, turn on **Preview conversation images** and save. Each phone starts with this permission off. It works with read-only access and is separate from uploading, APK downloads and HTML previews. You do not need to pair again.
- Tap a sent picture or an image link in a final reply. Pinch or double-tap to zoom, drag to pan, and tap the percentage to fit. The Mac checks each request. Removing access closes a conversation picture on the connected device. A draft preview uses only the local file.
- Pocket can show PNG, JPEG, WebP and GIF files up to 48 MiB and 50 megapixels, with neither edge over 16,384 pixels. Large pictures may open at reduced resolution. Tap **Load original** to see the full detail. You can still zoom, pan or go back during transfer. Upload limits are separate.
- Pocket can reopen mobile uploads still stored on the Mac and supported inline photos saved in recent, visible user messages. A clipboard path alone cannot restore a picture. If the image is missing, ask for a new link to an image inside the project. Remote images load only when you choose to open a web address.
- Tap a `codex://threads/…` link and check the title before opening the matching shared Codex session. If there is no unique match in this project, copy the link for your Mac. For other local documents such as PDFs, copy the path. An APK link points to the matching download card in that reply when available. Downloading still requires a separate tap.

## Play videos and open pictures outside the project

1. Use Vimber 0.2.9 or later on your Mac and Pocket 0.2.11 or later on your phone. Open **Mobile → your phone → Permissions** on the Mac. Enable **Preview conversation images** or **Preview conversation videos** as needed. Both start off and work with read-only access.
2. Inside the project, use relative links, including files under the project’s `.report/` folder. For other locations, turn on **Allow media links outside the project**. Choose a specific folder, use **Add another folder** if needed and save. Your existing pairing still works.
3. Ask the agent for a Markdown link in its final reply, such as `[Play clip](~/Movies/Review/clip.mp4)`. Tap it on your phone and press play. MP4, M4V, MOV and WebM depend on your device’s codecs. If playback fails, try exporting an MP4 with H.264 video and AAC audio on the computer.

Keep the Mac awake and Vimber running. Pocket streams video in chunks and lets you seek before the whole file arrives. High bitrates can cause buffering. If the file changes, the connection drops or playback has been idle for a long time, reopen the link from the conversation.

Choose folders carefully. The grant includes their subfolders and applies across all sessions shared with this device. It only permits linked pictures and videos. It does not allow browsing directories or opening HTML there. Hidden paths other than the project’s `.report/` folder, symlinks and hard links are excluded. Save changes after removing a folder or revoking access.

## Download an APK from a reply

Enable **Download APKs from agent replies** on the Mac for that device. Downloads work with read-only access. Requesting a build requires replies. Use **+** for the APK request template or ask the agent for a link to a package inside the project.

Review the filename and size, then download. Pocket verifies SHA-256 before offering the system save dialog. If you cancel the destination picker, stay in the session to save again or discard. Each file can be up to 256 MiB. Only ordinary APK files in the shared project are eligible. Links can use relative paths, project-local absolute paths or Markdown. Hidden directories, symlinks, web URLs, user messages, terminal previews and tool output are excluded.

Keep the Mac awake and Pocket in the foreground. After replacement refresh the session. After interruption start again. The checksum confirms transfer integrity. Verify the publisher separately. Pocket saves files without launching an installer.

## Preview HTML from your Mac

Update both apps to builds that support HTML preview. On the Mac open **Mobile → Permissions** for a paired phone, enable **Preview HTML from agent replies** and save. This starts off and works independently of replies and downloads. Tap a link in an agent’s final answer or **Preview** below a plain path. To try it offline, open **Try demo → Prepare release notes** and preview `release-notes.html`.

- **Project files** can be relative paths or absolute paths to `.html` or `.htm` files inside the shared project, including `.report/task/index.html`. Keep stylesheets and pictures beside the report or in subfolders. Other projects, other hidden directories, symlinks and hard links are excluded.
- **Local static sites** require a dedicated port you trust (1024 to 65535) in that device’s Mac permissions. Examples include `http://localhost:8080/`, `http://127.0.0.1:8080/doc/` and `http://[::1]:8080/page.html`. This grant spans projects visible to this phone. Avoid admin and API ports. Credentials, query strings and redirects are unsupported. Clear the port to disable site access.
- **Reading** starts with a tap. The encrypted pairing carries the document first and pictures next. Jump to sections, enlarge pictures, reload from the Mac or go back to your draft. Pocket disables page scripts, form submission and external resources. Open dynamic apps on the Mac.
- **Limits.** UTF-8 HTML source can be up to 32 MiB. A page can link to 16 stylesheets totaling 1 MiB and 64 pictures totaling 64 MiB. PNG, JPEG, GIF and WebP use the same per-file limits as conversation images. Each SVG can be up to 2 MiB. If pictures are missing, check their relative paths and retry. Revoking permission stops the transfer and closes the viewer.

## What travels

- Pair one Mac per mobile device and up to 12 devices per Mac. The active project's root-level sessions include up to 180 recent cards and, with management, 120 archived cards. Long titles can reduce these limits. Plans, Work Station jobs, custom agents, subdirectory cards and notes are excluded.
- Codex, Claude Code, Pi, Droid and Grok Build require verifiable history and a recognized input state. Keep interactive login, account changes and restarts on the Mac. Watch for live text while a CLI runs. Unrecognized layouts or tool calls may show only progress. Grok uses visible messages already in the record. Check the network or proxy on the Mac after a final connection failure.
- Open the original Codex conversation to see confirmed progress updates alongside replies. Reopening the conversation or reconnecting reloads recent updates. Unconfirmed sends and tool results stay off the phone. These updates appear in the conversation and do not trigger system notifications.
- A read includes up to 80 recent visible messages within a serialized 180 KiB budget. A reply can be up to 8 KiB. The app rejects unsafe prefixes, control characters and stale sessions. It never automatically resends an uncertain delivery.
- An explicitly authorized online device can decide a matching Claude Code Bash `PermissionRequest` once. The session must have started with the appropriate hooks. After 35 seconds or an identity mismatch, use the local CLI. Handle other approvals on the Mac.
- Markdown links open in a separate Android web view or in-app Safari on iOS. Code stays literal. Remote images are not loaded automatically. The OS may restrict plain HTTP. The offline demo opens no websites.
- Offline sending is unavailable. Returning to the foreground reconnects and checks draft identities. There is no APNs or FCM push. Messages and unsent drafts are memory-only. Pairing uses Mac Keychain, device-only unlocked iOS Keychain or Android Keystore-protected private storage. See [relay visibility and revocation](../../relay/README.md#visibility-and-revocation).

## Build

Use Node.js 22.14 or a newer 22.x with npm for the web build and offline demo. Native builds also need stable Rust with Cargo (the locked dependencies require Rust 1.97+) and the [Tauri mobile prerequisites](https://v2.tauri.app/start/prerequisites/). Run the following from the repository root.

```sh
(cd app && npm ci --ignore-scripts)
cd app/pocket
npm run build
npm run demo
```

Open `gen/demo/preview.html` locally for the network-disabled demo. Mobile uses its own `src-tauri` project. Regenerate the untracked native projects and assets after changing templates.

### iPhone and iPad

Use macOS, Xcode, iOS SDK, CocoaPods and a signing team. The minimum is iOS or iPadOS 16. Both device families and both iPad orientations are supported.

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm run init:ios
npm run tauri -- ios build --target aarch64
```

`scripts/ios.mjs` prepares device families, icons and launch resources. See `src-tauri/Info.plist` for the camera purpose. Device installation requires signing.

### Android

Use JDK 17, Android SDK, Build Tools, NDK and Rust. This example targets Android 8.0+ on ARM64. Use your own signing configuration and keep the key outside Git. An upgrade needs the same signing identity.

```sh
rustup target add aarch64-linux-android
npm run init:android
npm run tauri -- android build --ci --apk --target aarch64
```

`scripts/android.mjs` copies activities and the pairing store from `native/` and configures offline scanning, permissions and R8. Check scanning, camera denial and paste fallback, insets, IME, rotation, back gestures and cold-start pairing in release builds. Android uses `FLAG_SECURE` to protect content.

## Local regression

Use a Mac GUI with tmux. Fixtures isolate HOME, projects and tmux sockets. The E2E desktop binary supports loopback and an in-memory credential store. Keep it out of distribution and store pairing evidence outside Git.

```sh
(cd relay && npm ci --ignore-scripts && npm test)
cd app
npm test
npm run build
(cd src-tauri && cargo test --release --locked --lib --features e2e,tauri/custom-protocol)
(cd src-tauri && cargo build --release --locked --features e2e,tauri/custom-protocol)
bin=src-tauri/target/release/vim-canvas
artifacts="$(mktemp -d)"
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/fixture"
# Optional. The Droid fixture requires Bun.
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/droid" --features --droid-fixture
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/cli" --features --installed codex pi claude
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/turns" --turns --installed codex pi claude
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/turns-grok" --turns --installed grok
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/turns-droid" --turns --droid-fixture
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/apk" --features --installed codex --apk /path/to/test.apk
python3 -B test/mobile/run.py "$bin" --artifacts "$artifacts/approval" --installed-approval
```

To check the queue, HTML transfer and view logic, run `node --test test/mobile-turns.test.js test/mobile-pages.test.js test/pocket-media.test.js test/pocket-view.test.js` in `app/`. Check both languages, narrow and tablet widths, dark mode, keyboard, empty search recovery, draft isolation, code scrolling and cancelled approvals.
