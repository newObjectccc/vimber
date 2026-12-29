# Vimber 自用中继

[English](README.md)

中继让处在不同网络的 Mac 与手机都能向外连接。两端各自发起 WebSocket 连接，Mac 不需要向公网开放端口。CLI、项目、模型配置和完整历史都留在 Mac。手机可以读取已授权项目的近期可见消息，普通文本里包含的私密信息也会随消息发到已授权的设备。

## 本机验证

使用 Node 22.14 或更新版本。测试会引用相邻的 `app` 目录。TLS 测试使用 OpenSSL 生成一次性回环证书，仅测试进程信任该证书。

```sh
(cd app && npm ci)
(cd relay && npm ci && npm test)
```

需要单独检查进程时，可在 `relay` 目录中运行下列命令。只在回环地址监听，密钥只在进程里有效。

```sh
RELAY_KEY="$(node -p "require('crypto').randomBytes(32).toString('base64url')")" npm start
# 在另一个终端检查
curl --fail http://127.0.0.1:8787/healthz
```

正式客户端要求 `wss://`。只有本地测试构建支持回环 `ws://`。不要把测试进程直接对外开放。

## 日后启用跨网

单独添加域名解析只能让设备找到主机。用户选定常在线的机器和一个专用子域名，将子域名的 A 记录指向公网 IPv4 地址。有 IPv6 服务时再添加 AAAA。需要路由到这台机器的 TCP 443 端口。如果用 HTTP-01 申请证书，另需 TCP 80。使用 DNS-01 时由有权限的人操作域名验证。云防火墙、证书或 DNS 控制台若只在用户手里，相关操作由用户完成。请不要在聊天里发送私钥或密码。

得到独立部署授权后，再核对已有站点、反向代理和端口。仅在选定机器上运行这一项中继。主机端口默认只绑定 `127.0.0.1:8787`。Compose 文件假设反向代理在同一主机，若代理在容器中，应按现有网络单独适配。

1. 在仓库之外生成 32 个随机字节的 base64url 接入密钥，限制为服务用户可读。可使用以下命令初始化一个新文件，不会覆盖已有文件。
2. 配置 `VC_RELAY_KEY_FILE` 为绝对路径。Compose 默认 UID 和 GID 均为 1000，可通过 `VC_RELAY_UID` 和 `VC_RELAY_GID` 指向专用的非 root 用户。文件只读挂载，镜像不含密钥。
3. 先检查 `docker compose config --quiet`。获准启动时，在本目录运行 `docker compose up -d --build relay`，核对容器健康状态并检查回环地址。切换端口可设置 `VC_RELAY_PORT`。
4. 给专用域名配置可信 HTTPS 证书、续期和 WebSocket 升级，只代理 `/v1`。限制握手频率和并发连接，不记录消息或鉴权信息。健康检查仅供本地和管理员使用。
5. 在 Mac 的「移动端 → 设置中继」中一次性保存 `wss://relay.example.com/v1` 和接入密钥。手机只要扫码，核对六位数字。Mac 用户确认共享项目、回复和审批权限后才会签发设备凭据。
6. 验收应使用不同网络。手机关闭 Wi-Fi 后接上原会话，回到 Mac 核对消息只出现一次。再切换网络、断开中继、撤销在线和离线设备，确认旧设备不再能访问。

```sh
export VC_RELAY_KEY_FILE="$HOME/.config/vim-canvas/relay.key"
umask 077
mkdir -p "$(dirname "$VC_RELAY_KEY_FILE")"
node -e "require('fs').writeFileSync(process.env.VC_RELAY_KEY_FILE, require('crypto').randomBytes(32).toString('base64url') + '\n', {mode:0o600,flag:'wx'})"
```

已配置 TLS 的 Nginx 专用虚拟主机可以使用以下路径配置。启用前按实际地址、代理层级和站点约定核对，保留原站点配置以便回滚。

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

代理要求见 [Nginx 的 WebSocket 文档](https://nginx.org/en/docs/http/websocket.html)。证书验证端口见 [Let's Encrypt 验证方式](https://letsencrypt.org/docs/challenge-types/)。

## 边界与撤销

- 中继在连接建立时能看到设备角色、房间标识和 Mac 的接入密钥。网络服务还能看到来源地址、连接时间、流量和消息长度。配对请求、会话正文与审批内容作为端到端加密的二进制帧转发。服务没有对话数据库、离线消息队列或终端执行接口。
- 配对码约两分钟有效，不能公开分享。设备凭据与中继接入密钥相互独立。Mac 睡眠、退出应用、失去连接时，手机无法继续投递。离线设备在中继中没有可用的 Mac 房间。
- 在 Mac 上撤销设备会删除授权并关闭相应通道。已在线的手机会同时清除本地配对。离线设备无法立即收到撤销通知，再次连接时收不到新的内容，可以手动移除此 Mac。撤销无法收回已阅读或复制过的内容。
- 换中继或轮换接入密钥前先撤销设备，更新 Mac 端配置后重新扫码。对外停用时先撤掉专用代理路径，再用 `docker compose stop relay` 停止服务。保留密钥文件供恢复使用，或经确认后另行作废。无需变更 Mac 上的项目、tmux 或模型登录。
- 服务有连接总量、心跳、单帧大小、发送缓冲和每连接流量限制。公开运营、多租户、账号系统、后台系统推送以及独立安全审计不在本版范围内。
