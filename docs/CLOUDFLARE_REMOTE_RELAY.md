# Cloudflare Remote Relay 配置手册

本文说明如何用 Cloudflare 给 AndroidControl Remote Agent 提供公网 Relay URL。当前 APK 第一阶段使用 HTTP JSON 接口完成设备注册、心跳、命令轮询,因此最推荐先用 **Cloudflare Tunnel 暴露现有 Node Relay**;等设备池跑通后,再迁移到 **Cloudflare Workers + Durable Objects**。

如果你要从 GitHub Actions 生成 APK 开始做一次完整联调,先看 [REMOTE_AGENT_TEST_RUNBOOK.md](REMOTE_AGENT_TEST_RUNBOOK.md)。

更新时间:2026-07-01

---

## 1. 方案选择

| 方案 | 适合阶段 | 说明 |
|---|---|---|
| Cloudflare Tunnel + 现有 Node Relay | 现在立刻跑通 | 本地/VPS 跑 `tools/remote-relay/server.mjs`,Cloudflare Tunnel 提供公网 HTTPS 域名 |
| Cloudflare Workers + Durable Objects | 中期云端化 | 把注册、心跳、命令队列放到 Cloudflare 边缘,无需自管 Node 服务器 |
| Cloudflare Realtime / TURN / SFU | 后续屏幕流 | 控制面仍走 Relay,视频/屏幕共享走 WebRTC/TURN/SFU |

当前建议:

```text
Android Agent APK
  -> https://relay.example.com
  -> Cloudflare Tunnel
  -> Node Relay: tools/remote-relay/server.mjs
```

原因:

1. 不需要公网 IP。
2. 不需要改 APK。
3. Cloudflare 自动提供 HTTPS。
4. 适合先验证自有设备注册、心跳、命令轮询和无障碍点击。

---

## 2. 前置条件

1. 一个 Cloudflare 账号。
2. 一个已接入 Cloudflare DNS 的域名,例如 `example.com`。
3. 一台运行 Relay 的机器:
   - 可以是你的 Mac。
   - 可以是办公室/机房电脑。
   - 可以是 VPS。
4. Node.js 可用。
5. 仓库已包含:

```text
tools/remote-relay/server.mjs
android-agent/
docs/REMOTE_AGENT_APK.md
```

---

## 3. 本地启动 Node Relay

在仓库根目录运行:

```bash
export ANDROIDCONTROL_RELAY_SECRET="换成强随机设备注册密钥"
export ANDROIDCONTROL_CONTROLLER_TOKEN="换成强随机控制端令牌"
export ANDROIDCONTROL_RELAY_PORT=8787
node tools/remote-relay/server.mjs
```

成功后会看到:

```text
AndroidControl remote relay listening on http://0.0.0.0:8787
```

本机测试:

```bash
curl "http://127.0.0.1:8787/api/controller/devices?token=$ANDROIDCONTROL_CONTROLLER_TOKEN"
```

预期返回:

```json
[]
```

安全要求:

1. `ANDROIDCONTROL_RELAY_SECRET` 只给自有手机 Agent 输入。
2. `ANDROIDCONTROL_CONTROLLER_TOKEN` 只给 AndroidControl 或管理员脚本使用。
3. 不要把这两个值写进 Git。
4. 不要在公网明文暴露 `http://server:8787`。

---

## 4. Cloudflare Tunnel 配置方式 A: Dashboard

这是最适合新手的方式。

### 4.1 创建 Tunnel

1. 打开 Cloudflare Dashboard。
2. 进入 `Zero Trust`。
3. 进入 `Networks` -> `Tunnels`。
4. 点击 `Create a tunnel`。
5. 选择 `Cloudflared`。
6. 名称填写:

```text
androidcontrol-relay
```

7. 按页面提示在运行 Relay 的机器上安装并启动 `cloudflared`。

Cloudflare 官方说明 Tunnel 会由 `cloudflared` 从你的基础设施主动连到 Cloudflare,不需要公网 IP 或开放入站端口。

### 4.2 添加 Public Hostname

在 Tunnel 页面添加一个公开访问入口:

| 字段 | 值 |
|---|---|
| Subdomain | `relay` |
| Domain | `example.com` |
| Type | `HTTP` |
| URL | `localhost:8787` |

保存后,Cloudflare 会把:

```text
https://relay.example.com
```

转发到本机:

```text
http://localhost:8787
```

### 4.3 验证公网 URL

在任意外网机器上执行:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

预期返回 JSON 数组。如果 token 错误或 Relay 没启动,会返回错误。

### 4.4 APK 中填写 Relay URL

Android Agent APK 中填写:

```text
Relay URL: https://relay.example.com
Pairing Code: AC-001
Enrollment Secret: 你的设备注册密钥
```

然后点击 `Start agent`。

---

## 5. Cloudflare Tunnel 配置方式 B: CLI 本地管理

适合想把配置文件纳入服务器运维的人。

### 5.1 安装 cloudflared

在 Cloudflare 文档的 Downloads 页面选择你的系统安装 `cloudflared`。也可以在 Cloudflare Dashboard 创建 Tunnel 时复制安装命令。

安装后检查:

```bash
cloudflared --version
```

### 5.2 登录 Cloudflare

```bash
cloudflared tunnel login
```

浏览器会打开授权页面,选择你的域名。

### 5.3 创建 Tunnel

```bash
cloudflared tunnel create androidcontrol-relay
```

记录输出里的 Tunnel UUID。下面用:

```text
<TUNNEL_UUID>
```

代替。

### 5.4 创建配置文件

macOS/Linux 常见路径:

```bash
mkdir -p ~/.cloudflared
```

创建:

```text
~/.cloudflared/config.yml
```

内容:

```yaml
tunnel: <TUNNEL_UUID>
credentials-file: /Users/<your-user>/.cloudflared/<TUNNEL_UUID>.json

ingress:
  - hostname: relay.example.com
    service: http://localhost:8787
  - service: http_status:404
```

Linux 服务器上 `credentials-file` 可能是:

```yaml
credentials-file: /home/<your-user>/.cloudflared/<TUNNEL_UUID>.json
```

### 5.5 创建 DNS 路由

```bash
cloudflared tunnel route dns androidcontrol-relay relay.example.com
```

Cloudflare 官方路由文档也说明,隧道 DNS 通常是一个指向 `<UUID>.cfargotunnel.com` 的 CNAME。

### 5.6 前台运行验证

确保 Node Relay 已启动,再运行:

```bash
cloudflared tunnel run androidcontrol-relay
```

验证:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

### 5.7 后台运行

Linux 可以安装为服务:

```bash
sudo cloudflared service install
sudo systemctl enable --now cloudflared
sudo systemctl status cloudflared
```

macOS 建议开发期先前台运行。生产环境可用 `launchd` 或把 Relay 放到 VPS/Linux 服务上。

---

## 6. Relay 进程守护

Cloudflare Tunnel 只负责把公网请求转到 `localhost:8787`;Node Relay 自己也要稳定运行。

### 6.1 开发期

```bash
export ANDROIDCONTROL_RELAY_SECRET="换成强随机设备注册密钥"
export ANDROIDCONTROL_CONTROLLER_TOKEN="换成强随机控制端令牌"
export ANDROIDCONTROL_RELAY_PORT=8787
node tools/remote-relay/server.mjs
```

### 6.2 Linux systemd 示例

创建:

```text
/etc/systemd/system/androidcontrol-relay.service
```

内容:

```ini
[Unit]
Description=AndroidControl Remote Relay
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/AndroidControl
Environment=ANDROIDCONTROL_RELAY_SECRET=换成强随机设备注册密钥
Environment=ANDROIDCONTROL_CONTROLLER_TOKEN=换成强随机控制端令牌
Environment=ANDROIDCONTROL_RELAY_PORT=8787
ExecStart=/usr/bin/node tools/remote-relay/server.mjs
Restart=always
RestartSec=3
User=androidcontrol

[Install]
WantedBy=multi-user.target
```

启用:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now androidcontrol-relay
sudo systemctl status androidcontrol-relay
```

安全建议:

1. 生产环境不要把密钥直接写在 world-readable 文件里。
2. 可以改用 systemd `EnvironmentFile` 并限制权限:

```bash
sudo install -m 600 -o root -g root /dev/null /etc/androidcontrol-relay.env
```

---

## 7. Cloudflare 安全配置建议

### 7.1 必须保留应用层 Token

不要只依赖“域名不公开”。Relay 仍然必须校验:

1. 设备注册密钥: `ANDROIDCONTROL_RELAY_SECRET`
2. 控制端令牌: `ANDROIDCONTROL_CONTROLLER_TOKEN`

当前开发 Relay 的控制端 API 使用:

```text
?token=<ANDROIDCONTROL_CONTROLLER_TOKEN>
```

后续生产化建议改为:

```text
Authorization: Bearer <token>
```

### 7.2 不建议直接给 Agent API 套浏览器登录

Cloudflare Access 适合保护管理后台,但 APK 不是浏览器,如果给 Agent 注册/心跳接口套普通网页登录,手机 Agent 会连不上。

可以这样分层:

| 路径 | 建议保护方式 |
|---|---|
| `/api/agent/*` | Relay 自己的 enrollment secret + agent token |
| `/api/controller/*` | Relay controller token;后续可加 Cloudflare Access service token |
| `/admin/*` | Cloudflare Access 登录 |

### 7.3 开启 HTTPS

通过 Cloudflare Tunnel 暴露的 public hostname 默认是 HTTPS。APK Relay URL 应填写:

```text
https://relay.example.com
```

不要在手机上长期使用:

```text
http://公网IP:8787
```

### 7.4 限制来源与频率

可以在 Cloudflare WAF/Rules 中为 Relay 域名增加:

1. 只允许必要国家/地区访问。
2. 对 `/api/controller/*` 增加更严格的规则。
3. 对异常高频请求限速。
4. 禁止缓存 API 响应。

当前 Relay 响应已经设置:

```text
cache-control: no-store
```

---

## 8. Android Agent 配置步骤

手机安装 APK 后:

1. 打开 `AndroidControl Agent`。
2. 填写:

```text
Relay URL: https://relay.example.com
Pairing Code: AC-001
Enrollment Secret: 你的设备注册密钥
```

3. 点击 `Start agent`。
4. 点击 `Open accessibility settings`。
5. 开启 `AndroidControl remote control`。
6. 点击 `Ignore battery optimizations`。
7. 确保通知栏存在 `AndroidControl Agent is online`。

控制端查看:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

如果手机已上线,会看到设备信息、权限状态、电量、网络类型和 `lastSeenAt`。

---

## 9. 命令下发测试

先拿到 `agentId`:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

### 9.1 点击

```bash
curl -X POST \
  "https://relay.example.com/api/controller/<agentId>/commands?token=你的控制端令牌" \
  -H "Content-Type: application/json" \
  -d '{
    "command": {
      "kind": "tap",
      "x": 300,
      "y": 800,
      "displayWidth": 1080,
      "displayHeight": 2400
    }
  }'
```

### 9.2 滑动

```bash
curl -X POST \
  "https://relay.example.com/api/controller/<agentId>/commands?token=你的控制端令牌" \
  -H "Content-Type: application/json" \
  -d '{
    "command": {
      "kind": "swipe",
      "x1": 500,
      "y1": 1800,
      "x2": 500,
      "y2": 600,
      "durationMs": 350,
      "displayWidth": 1080,
      "displayHeight": 2400
    }
  }'
```

### 9.3 返回键

```bash
curl -X POST \
  "https://relay.example.com/api/controller/<agentId>/commands?token=你的控制端令牌" \
  -H "Content-Type: application/json" \
  -d '{"command":{"kind":"key","keycode":"back"}}'
```

---

## 10. 常见问题

### 10.1 `curl https://relay.example.com/...` 返回 502/1033

检查:

1. Node Relay 是否正在运行。
2. `cloudflared tunnel run` 是否正在运行。
3. Tunnel 的 service 是否指向 `http://localhost:8787`。
4. Relay 机器防火墙是否影响本机访问。

本机先测:

```bash
curl "http://127.0.0.1:8787/api/controller/devices?token=你的控制端令牌"
```

### 10.2 APK 显示 Offline

检查:

1. Relay URL 是否是 HTTPS 域名。
2. Enrollment Secret 是否与 Relay 环境变量一致。
3. 手机是否能访问该域名。
4. 手机时间是否明显错误。
5. Relay 日志是否有注册请求。

### 10.3 能看到设备但点击无效

检查:

1. 手机是否开启 `AndroidControl remote control` 无障碍服务。
2. Agent 心跳里的 `permissions.accessibility` 是否为 `true`。
3. 坐标是否落在屏幕范围内。
4. 手机是否锁屏或处于系统限制页面。

### 10.4 Controller Token 泄露怎么办

1. 停止 Relay。
2. 更换 `ANDROIDCONTROL_CONTROLLER_TOKEN`。
3. 重启 Relay。
4. 检查 Cloudflare 日志和 Relay 访问日志。

### 10.5 Enrollment Secret 泄露怎么办

1. 停止 Relay。
2. 更换 `ANDROIDCONTROL_RELAY_SECRET`。
3. 清理未知设备记录。
4. 给自有手机重新输入新 Secret。

---

## 11. Workers + Durable Objects 迁移方向

当设备数量上来后,可以把 Node Relay 迁移到 Cloudflare Workers:

```text
Android Agent APK
  -> Worker /api/agent/register
  -> Worker /api/agent/heartbeat
  -> Durable Object: device registry + command queue
  -> AndroidControl Desktop /api/controller/*
```

适合放到 Durable Objects 的状态:

1. 每台设备的在线状态。
2. 每台设备的命令队列。
3. WebSocket 会话。
4. 控制端与 Agent 的实时信令。

Cloudflare 官方文档说明 Workers 和 Durable Objects 都可以作为 WebSocket endpoint,Durable Objects 适合协调多个长连接客户端。Worker secrets 应通过 `wrangler secret put <KEY>` 配置,不要写进源码或 `wrangler.toml`。

示例密钥:

```bash
npx wrangler secret put ANDROIDCONTROL_RELAY_SECRET
npx wrangler secret put ANDROIDCONTROL_CONTROLLER_TOKEN
```

---

## 12. 屏幕共享阶段的建议

控制面可以继续走:

```text
Cloudflare Tunnel / Workers / Durable Objects
```

但屏幕流不建议长期用 HTTP 轮询传大帧。后续建议:

1. APK 使用 MediaProjection 获取屏幕。
2. AndroidControl Desktop 作为观看端。
3. 信令走 Relay。
4. 实时媒体走 WebRTC。
5. NAT 穿透/中继可评估 Cloudflare Realtime TURN/SFU。

这样可以把“命令与鉴权”和“高带宽视频”拆开,方便扩容和计费。

---

## 13. 官方参考

- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
- [Set up Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/setup/)
- [Tunnel routing](https://developers.cloudflare.com/tunnel/routing/)
- [cloudflared downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/)
- [Durable Objects WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Cloudflare Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Cloudflare Realtime](https://developers.cloudflare.com/realtime/)
- [Cloudflare TURN Service](https://developers.cloudflare.com/realtime/turn/)
