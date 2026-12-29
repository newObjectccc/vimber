# Vimber private relay

[简体中文](README.zh-CN.md) · [Pocket client](../app/pocket/README.md)

The Mac and phone make outbound WebSocket connections to the relay. The Mac keeps projects, CLI processes, model settings and full history. A paired device can read recent visible messages in shared projects, including private text those messages contain.

The relay has no language setting. Choose **Settings → Language** on the Mac and use the language menu in Pocket. English is the default on both devices. The two choices can differ.

## Check the relay locally

Use Node.js 22.14 or later. Run these commands at the repository root. Tests import the adjacent app and use OpenSSL to create a disposable loopback certificate trusted only by the test process.

```sh
(cd app && npm ci --ignore-scripts)
(cd relay && npm ci --ignore-scripts && npm test)
```

To check a standalone process, run the following in `relay/`. The generated key lives only for this run. Keep this test endpoint on loopback.

```sh
RELAY_KEY="$(node -p "require('crypto').randomBytes(32).toString('base64url')")" npm start
# In another terminal
curl --fail http://127.0.0.1:8787/healthz
```

Production clients require `wss://`. Loopback `ws://` is available only in local test builds.

## Connect across networks

Choose an authorized host and a dedicated subdomain. Point its A record to the public IPv4 address. Add AAAA only if IPv6 works. Route TCP 443 to the proxy. HTTP-01 validation also needs TCP 80, while DNS-01 requires control of DNS validation. Check existing sites, ports and proxy settings before deploying. Keep credentials and private keys out of chat.

1. Create a 32-byte base64url access key outside the repository. The command below creates a new file exclusively. Give read access only to the service account.
2. Set `VC_RELAY_KEY_FILE` to its absolute path. Compose defaults to UID and GID 1000. Use `VC_RELAY_UID` and `VC_RELAY_GID` for your non-root account. The key mounts read-only and stays outside the image.
3. Run `docker compose config --quiet`. To start the relay, run `docker compose up -d --build relay` in this directory. Check container health and the loopback endpoint. The host binding defaults to `127.0.0.1:8787`. Override the port with `VC_RELAY_PORT`. Compose assumes a same-host proxy. Adapt networking for a containerized proxy.
4. Configure a trusted certificate, renewal and WebSocket upgrades for the dedicated domain. Expose only `/v1`. Limit handshakes and simultaneous connections, keep health checks private, and exclude credentials and message bodies from logs.
5. On the Mac open **Mobile → Set up relay** and save `wss://relay.example.com/v1` with the access key. Pair by scanning the code and matching six digits. The Mac user confirms projects, reply and approval access before issuing the device credential.
6. Check on two networks. Turn off Wi-Fi on the phone, send one message and verify it appears once on the Mac. Test network changes, relay loss and revocation while online and offline.

```sh
export VC_RELAY_KEY_FILE="$HOME/.config/vim-canvas/relay.key"
umask 077
mkdir -p "$(dirname "$VC_RELAY_KEY_FILE")"
node -e "require('fs').writeFileSync(process.env.VC_RELAY_KEY_FILE, require('crypto').randomBytes(32).toString('base64url') + '\n', {mode:0o600,flag:'wx'})"
```

Example location for a dedicated Nginx virtual host with TLS already configured. Verify addresses and keep the old configuration available for rollback.

```nginx
location = /v1 {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 90s;
    proxy_send_timeout 90s;
    proxy_buffering off;
}
```

See [Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html) and [Let's Encrypt challenge types](https://letsencrypt.org/docs/challenge-types/).

## Visibility and revocation

- The relay receives roles, room identifiers and the Mac access key during connection. The network service sees addresses, timestamps, traffic and sizes. Pairing, message and approval payloads are forwarded as end-to-end encrypted binary frames. The relay has no conversation database, offline queue or terminal interface.
- Pairing codes expire in about two minutes. Keep them private. The device credential and relay access key are separate. Delivery requires the Mac to remain awake, online and running Vimber.
- Revoking a device on the Mac removes authorization and closes its channel. An online phone clears the pairing. An offline phone may still display the Mac, but cannot receive new content on reconnect. Remove it there manually if needed. Revocation cannot recall anything already read or copied.
- Before changing the relay or rotating its key, revoke devices. Update the Mac configuration and pair again. To stop serving, remove the proxy route and run `docker compose stop relay`. Preserve the key for recovery or retire it separately.
- The service limits connections, heartbeats, frames, send buffers and per-connection traffic. It is intended for private use. Multi-tenancy, public accounts, system push and an independent security audit are outside this version.
