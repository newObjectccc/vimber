# Vimber Pocket

Read an agent’s reply on a phone or tablet. The Mac still runs the terminal. Try the offline example before setting up a relay or sharing a real project.

<a id="language"></a>

## Choose the phone language

Pocket 0.2.7 starts in English. Choose **English → 简体中文** on the pairing screen, or tap the Mac name in the session list and open **Connection and permissions → Language**. Each device keeps its own preference. Changing the desktop language leaves Pocket and your messages alone.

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

<a id="working"></a>

## While an agent is running

Use Vimber 0.2.3 or later on the Mac and Pocket 0.2.7 or later. Open a running Codex, Claude Code, Pi, Droid or Grok Build session. To try the controls offline, choose **Try demo → Load homepage images faster**.

- **Queue** adds a follow-up with reply permission. `⌘ Enter` or `Ctrl Enter` also queues while the agent is running. The Mac submits one message after each reply. Tap the queue to remove an item or move its text back to your draft. Removing a message also discards its queued attachments.
- **Stop** asks for confirmation, interrupts this turn and keeps the session and your draft. Completed work stays in effect. Any queued messages wait until you choose **Resume queue**. To continue the interrupted task, send a new instruction.
- **Send now** shows your message for confirmation. The Mac stops the turn, verifies the same session is ready, then sends your message ahead of the active queue. If it cannot confirm delivery, check the conversation before retrying.

Enable **Mobile → Permissions → Stop replies and send immediately** on the Mac for this phone and save. This optional permission starts off. Existing pairings work without pairing again. Return to the canvas with `⌘;` to release the terminal. Resolve approvals and CLI questions separately.

The queue holds up to five messages per session for one device. Once the Mac confirms a queued message, the phone can disconnect. Keep Vimber running on the Mac. Unsent items expire after six hours and do not survive quitting Vimber, restarting the Mac or revoking reply access. If another turn intervenes, review the conversation and queue before continuing.

<a id="projects"></a>

## Add an existing Mac project

On the Mac, open `:mobile` and grant **Allow adding projects** for this device. Choose a parent folder that you are comfortable sharing, including existing and future projects under it. In Pocket tap **Add project**, browse to the folder, check its name and confirm. In the demo try **Trip Photos**. [Check the confirmation screen](../../docs/media/pocket-confirm-en.webp).

Only existing folders can be added from Pocket. To create a folder, use [`:add` on the desktop](start.md#session). Removing this permission returns the device to its paired project and keeps projects on the Mac.

<a id="html"></a>

## Read an HTML report from your Mac

To try this offline, choose **Try demo → Prepare release notes** and tap **Preview** beside `release-notes.html`.

1. Update both apps to builds that support HTML preview. Keep the Mac awake with Vimber running. Open **Mobile → Permissions** for your phone, enable **Preview HTML from agent replies** and save. An existing pairing works, even with replies disabled.
2. Tap a report link in an agent reply. For a plain file path, tap **Preview** below the message. Jump to sections or tap a picture to enlarge it. Reload to read an updated copy from the Mac. Going back keeps your draft.
3. For a link like `http://localhost:8080/`, check that port 8080 on the Mac is dedicated to a static site you trust. Enter `8080` under **Local preview port** in the same permissions panel and save. Leave it empty for local files alone.

Pocket uses the existing encrypted connection. The devices can be on different networks and the report can stay private. Ask the agent to put the report in the shared project, for example `.report/trip/index.html` with styles and pictures in an adjacent `assets/` folder. Pocket displays static content. Open pages that depend on JavaScript on the Mac.

<a id="access"></a>

## Understand access

Recent messages can contain sensitive information. Approvals for Claude commands, file transfers, adding projects, HTML previews, APK downloads, session management and deleting cards have separate permissions. Read the entire command, project and session before approving. Cancel to leave a request pending.

If Pocket is read-only, check reply permission, the Mac connection, the CLI status and unsent drafts. A terminal in use on the Mac can temporarily block replies. Revoke a lost device **on the Mac**. Removing a pairing locally on the phone leaves the Mac authorization in place.

![Pocket shows the list and conversation side by side at tablet width. Offline example.](../../docs/media/tablet-en.webp)

<a id="android"></a>

## Build for Android

The following target is ARM64, Android 8.0 or newer. Prepare the desktop dependencies, JDK 17, Android SDK, Build Tools and NDK first. From the repository root, use the mobile toolchain described in the [Pocket build guide](https://github.com/newObjectccc/vimber/blob/main/app/pocket/README.md).

```sh
rustup target add aarch64-linux-android
cd app/pocket
npm run init:android
npm run tauri -- android build --ci --apk --target aarch64
```

Use your own signing configuration for device installation and keep its private key outside Git. Upgrades need a matching signing identity. The release window protects screenshots. The images here come from the offline browser demo.
