# Vimber Pocket

Read an agent’s reply on a phone or tablet. The Mac still runs the terminal. Try the offline example before setting up a relay or sharing a real project.

<a id="requirements"></a>

## Device and connection requirements

| Task | What you need |
| --- | --- |
| Install Pocket 0.2.11 on iPhone or iPad | iOS 16.0+ or iPadOS 16.0+ and a signed build for your device. The interface targets Safari 16. |
| Install Pocket 0.2.11 on Android | [Android 8.0 (API 26)](https://developer.android.com/tools/releases/platforms) or later. The build below targets arm64-v8a. Update Android System WebView. The interface targets Chromium 105. |
| Try the offline demo | Open Pocket. No account, Mac, CLI or relay is required. |
| Connect real projects | Keep the [Mac app](start.md#requirements) running and the Mac awake. Both devices need access to a `wss://` relay with a trusted certificate. CLIs and model accounts stay on the Mac. For this version’s queue and live input controls, pair Vimber 0.2.5+ with Pocket 0.2.9+. |
| Host the relay | [Relay 1.0.0](https://github.com/newObjectccc/vimber/blob/main/relay/README.md) needs Node.js 22.14+ and dependencies installed with npm when run directly. The Docker Compose image includes Node.js. Both deployments need a relay key and TLS. |

The OS versions are declared installation minimums. Device testing has not covered every version. Only native builds need the mobile developer tools. For iPhone and iPad, use full Xcode, the iOS SDK, CocoaPods and a signing configuration. See [Android build steps](#android) for the other toolchain.

<a id="install"></a>

## Install Pocket

The public release provides mobile source code. On Android, [build and sign your own APK](#android). Keep the signing key for updates. If Android reports a signature mismatch, keep the installed app and check the origin of the new package.

Open Pocket and [try the offline demo](#demo) before signing in or connecting a Mac.

<a id="language"></a>

## Choose the phone language

Pocket starts in English. Choose **English → 简体中文** on the pairing screen, or tap the Mac name in the session list and open **Connection and permissions → Language**. Each device keeps its own preference. Changing the desktop language leaves Pocket and your messages alone.

<a id="demo"></a>

## Try it without an account

Choose **Try demo**. Open **Travel Journal → Fix calendar dates across time zones**. Tap **Review and allow** to inspect `npm test -- calendar`. Tap **Cancel** and check that the request is still pending. In a live session, the second action, **Allow once**, would approve the request. Open **Offline map cache strategy** to try code and a reply. The sample never runs the command. Exiting the demo clears its messages.

![The Pocket demo checks a calendar command, cancels the confirmation and replies in another sample session.](../../docs/media/pocket.gif)

To open the same network-disabled preview from the repository, run the following commands. The result opens in a browser. Installing on a device requires a separate build.

```sh
(cd app && npm ci --ignore-scripts)
(cd app/pocket && npm run demo)
open app/pocket/gen/demo/preview.html
```

<a id="pair"></a>

## Connect to your Mac

1. Keep the Mac awake and Vimber open. Set up a [private relay](https://github.com/newObjectccc/vimber/blob/main/relay/README.md) reachable by both devices. Release clients require `wss://` and a trusted certificate. Both devices connect outwards.
2. Open `:mobile` on the Mac and configure the relay address, relay access key and computer name. Use a dedicated relay key. Keep model keys and SSH credentials out of this form.
3. Choose Pair New Device and select only the projects needed. Turn off replies for a read-only pairing. Scan the code or paste the pairing code in Pocket.
4. Within two minutes, compare the six digits and device type on both screens. Approve on the Mac only if both match. Keep pairing codes, QR images and relay keys private.
5. Return to the Mac canvas with `⌘;`. Open the original session on the phone. If replies are enabled, check the latest message and send a short follow-up. It should appear on the same card.

In a Codex conversation, recent confirmed progress updates appear between replies, including after you reconnect. They stay in the thread and do not trigger system notifications.

<a id="questions"></a>

## Answer agent questions on your phone

Open **Pending**, choose a session marked **View question**, then tap **Answer** above the message box. To try this offline, open **Try demo → Design a trip card** and try single choice, multiple choice or **Write my own answer**.

- **Codex** can show `1 question / ⇧← to answer` on the Mac. In Pocket, submit these follow-ups one at a time. For a grouped questionnaire, check the counter and tap **Submit all answers** when every question is complete.
- **Claude Code and Grok Build** support verified single-choice, multiple-choice and written answers. Writing an answer replaces the choices for that question. Submit before any Claude countdown ends. If an existing Claude session misses questions, reconnect it in the updated Vimber after the current turn.
- **Update both apps**, enable replies for this device under **Mobile** on the Mac, then press `⌘;` to return to the canvas. Answering requires neither interrupt nor command approval permission. No option is preselected. You can reopen the same question in the thread without losing your choices. Submitting leaves your message draft alone.
- **Continue on the Mac** for Pi or Droid prompts, sign-in, sensitive inputs, plan approvals, expired requests or when Vimber cannot verify the choices or an empty editor. If delivery is uncertain, check the original session before retrying. Pocket never resends automatically.

<a id="working"></a>

## While an agent is running

**Try it offline.** Choose **Try demo → Load homepage images faster**. Type “Also check slow networks.” and tap **Queue**. Before the sample reply finishes, tap **1 queued**, choose **Move text to draft**, then tap **Send now**. The message goes straight to the running Codex task.

For live input, use Vimber 0.2.5 or later on the Mac and Pocket 0.2.9 or later. Open a running Codex, Claude Code, Pi, Droid or Grok Build session. Return to the canvas with `⌘;` on the Mac to release the terminal. Handle pending approvals and CLI questions separately.

- **Queue** needs reply permission. While the agent works, `⌘ Enter` or `Ctrl Enter` also queues. Your Mac sends one follow-up after each reply.
- **Stop → Stop reply** interrupts this turn and keeps your session and draft. Completed actions stay in effect. Send your next instruction when ready. Queued messages wait until you choose **Resume queue**.
- **Send now** adds input to the running task when supported. Check the hint above the editor. When an interruption is needed, review the message and choose **Stop and send**. Cancel to keep your draft. The Mac checks the original session before sending. An active queue follows the reply. A paused queue stays paused.

How each CLI handles **Send now**

- **Codex** accepts input during the turn. **Pi** can act on it at its next step.
- **Droid** accepts live input when the empty editor shows `Enter to steer · Ctrl+Enter to queue`. If you see **Stop & send**, tap it to review and confirm.
- **Claude Code and Grok Build** normally queue on Enter. Pocket asks before interrupting and sending. Older pairs starting with Vimber 0.2.3 and Pocket 0.2.7 also require confirmation for every CLI.

If the Mac cannot verify the editor or delivery, check the original terminal before retrying. Terminal-only CLIs without a verified session and turn history stay on the Mac.

**Stop** and **Send now** also need **Mobile → Permissions → Stop replies and send immediately** on the Mac. This permission is off by default. Save it for the device you already paired.

One device can queue up to five messages per session. Once the Mac confirms them, the phone may disconnect. Keep Vimber open. Each message expires after six hours. If delivery is uncertain, check the conversation before retrying. [Queue recovery and attachments](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.md#while-an-agent-is-running)

<a id="media"></a>

## Mix attachments, preview images and open links

Open **Try demo → Prepare release notes** and use **+ → File** to select a picture and a document. Tap the picture to enlarge it. Close the preview to resume editing. Demo attachments stay on the device.

- **Send to the Mac.** Use Vimber 0.2.8+ with Pocket 0.2.10+. In **Mobile** on the Mac, enable replies and uploads for the device. A message accepts up to 20 nonempty files and 256 MiB total. Mac versions before 0.2.8 limit uploads to 6 files and 24 MiB total. Tap the attachment count to review or remove items.
- **View sent images.** Enable [image previews](#previews) on the Mac. Tap a picture in the conversation, then pinch or double-tap to zoom.
- **Check delivery.** Pocket looks up the receipt after reconnecting. If delivery is uncertain, check the original thread and queue before clearing the draft or editing it again. Unsent drafts last only while Pocket is running. [Image permissions and link handling](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.md#check-pictures-and-follow-links)

<a id="previews"></a>

## Open pictures and videos from your computer

1. On the Mac, open Vimber 0.2.9 or later. Go to **Mobile → your phone → Permissions**. Turn on **Preview conversation images** or **Preview conversation videos** as needed. Both start off and support read-only devices.
2. Project files need no additional folders. For other files, enable **Allow media links outside the project**, choose a folder such as `~/Movies/Review` and save. You can add multiple folders. Each includes its subfolders and applies across all sessions shared with that phone. This permission does not enable directory browsing.
3. Tap a link in the agent’s final reply in Pocket 0.2.11 or later. No need to pair again. Try asking “Please link the clip as `[Play clip](~/Movies/Review/clip.mp4)` so I can open it on my phone.”

| Files | How previews work |
| --- | --- |
| PNG, JPEG, WebP, GIF | Up to 48 MiB, 50 megapixels and 16,384 pixels per edge. If a reduced image appears first, tap **Load original** for more detail. |
| MP4, M4V, MOV, WebM | Stream and seek without downloading the whole file first. High bitrates can cause buffering. If the codec is unsupported, try an MP4 with H.264 video and AAC audio. |

If a link fails, check the path and permissions. For paths with spaces, ask for a link such as `[Picture](<~/Pictures/Trip Photos/sea.jpg>)`. Reopen the link if the file changes. To revoke access, remove the folder or disable the preview permission on the Mac and save.

<a id="projects"></a>

## Add an existing Mac project

On the Mac, open `:mobile` and grant **Allow adding projects** for this device. Choose a parent folder that you are comfortable sharing, including existing and future projects under it. In Pocket tap **Add project**, browse to the folder, check its name and confirm. In the demo try **Trip Photos**. [Check the confirmation screen](../../docs/media/pocket-confirm-en.webp).

Only existing folders can be added from Pocket. To create a folder, use [`:add` on the desktop](start.md#session). Removing this permission returns the device to its paired project and keeps projects on the Mac.

<a id="html"></a>

## Read an HTML report from your Mac

To try this offline, choose **Try demo → Prepare release notes** and tap **Preview** beside `release-notes.html`.

1. Update both apps to builds that support HTML preview. Keep the Mac awake with Vimber running. Open **Mobile → Permissions** for your phone, enable **Preview HTML from agent replies** and save. An existing pairing works, even with replies disabled.
2. Tap a report link in an agent reply. For a plain file path, tap **Preview** below the message. Jump to sections or tap a picture to enlarge it. Reload to read an updated copy from the Mac. Going back keeps your draft.
3. For a link like `http://localhost:8080/`, check that port 8080 on the Mac is dedicated to a static site you trust. Enter `8080` under **Local preview port** in the same permissions panel and save. Leave the port blank for files. A port grant applies across the projects this device can see. Avoid admin and API ports.

The UTF-8 HTML source can be up to 32 MiB, with up to 64 linked pictures totaling 64 MiB. Pocket uses the existing encrypted connection. The devices can be on different networks and the report can stay private. Ask the agent to put the report in the shared project, for example `.report/trip/index.html` with styles and pictures in an adjacent `assets/` folder. Pocket displays static content. Open pages that depend on JavaScript on the Mac.

<a id="access"></a>

## Understand access

Recent messages can contain sensitive information. Approvals for Claude commands, file transfers, adding projects, HTML previews, APK downloads, session management and deleting cards have separate permissions. Read the entire command, project and session before approving. Cancel to leave a request pending.

If Pocket is read-only, check reply permission, the Mac connection, the CLI status and unsent drafts. A terminal in use on the Mac can temporarily block replies. Revoke a lost device **on the Mac**. Removing a pairing locally on the phone leaves the Mac authorization in place.

![Pocket shows the list and conversation side by side at tablet width. Offline example.](../../docs/media/tablet-en.webp)

<a id="android"></a>

## Build for Android

Use Node.js 22.14 or a newer 22.x, npm, stable Rust with Cargo, JDK 17, Android SDK, Build Tools and the NDK. The current generated project compiles against SDK 37 and allows installation from API 26. Follow the [Pocket build guide](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.md) and run these commands from the repository root.

```sh
(cd app && npm ci --ignore-scripts)
rustup target add aarch64-linux-android
cd app/pocket
npm run init:android
npm run tauri -- android build --ci --apk --target aarch64
```

Use your own signing configuration for device installation and keep its private key outside Git. Upgrades need a matching signing identity. The release window protects screenshots. The images here come from the offline browser demo.
