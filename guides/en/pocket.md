# Vimber Pocket

Read an agent’s reply on a phone or tablet. The Mac still runs the terminal. Try the offline example before setting up a relay or sharing a real project.

<a id="demo"></a>

## Try it without an account

In Pocket choose **Try the example** (体验示例). Open the travel journal project 漫游日记. Review the calendar request, cancel the confirmation and check that it is still pending. Open the offline map conversation to try code and a reply. The sample never runs the command. Exiting the demo clears its messages.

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

<a id="access"></a>

## Understand access

Recent messages can contain sensitive information. Approvals for Claude commands, file transfers, adding projects, APK downloads, session management and deleting cards have separate permissions. Read the entire command, project and session before approving. Cancel to leave a request pending.

If Pocket is read-only, check reply permission, the Mac connection, the CLI status and unsent drafts. A terminal in use on the Mac can temporarily block replies. Revoke a lost device **on the Mac**. Removing a pairing locally on the phone leaves the Mac authorization in place.

![Pocket shows the list and conversation side by side at tablet width. Offline example.](../../docs/media/tablet.webp)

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
