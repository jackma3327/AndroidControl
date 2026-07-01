# Remote Agent APK 端到端测试手册

本文给出从代码提交到手机联网远程控制的完整测试流程。推荐顺序是:

```text
本地验证 -> 提交推送到 GitHub -> GitHub Actions 生成 APK -> 启动 Node Relay
-> 配置 Cloudflare Tunnel -> 安装 APK -> 手机端授权 -> 验证上线 -> 下发控制命令
```

更新时间:2026-07-01

---

## 1. 测试目标

本轮测试验证 Remote Agent 第一阶段能力:

1. GitHub Actions 能构建 `android-agent` debug APK。
2. Node Relay 能在本机或服务器启动。
3. Cloudflare Tunnel 能把 Relay 暴露成公网 HTTPS Relay URL。
4. 手机安装 APK 后能主动注册上线。
5. 手机能周期性上报电量、网络、权限状态。
6. 控制端能通过 Relay 下发 `tap`、`swipe`、`back` 命令。
7. APK 通过无障碍服务在自有手机上执行基础控制。

暂不验证:

1. 实时屏幕共享。
2. MediaProjection 授权和视频流。
3. AndroidControl UI 内远程设备页面。
4. 多用户/多租户生产 Relay。

---

## 2. 准备清单

### 2.1 账号与服务

1. GitHub 仓库可推送代码。
2. GitHub Actions 已启用。
3. Cloudflare 账号可用。
4. 域名已接入 Cloudflare DNS,例如:

```text
example.com
```

### 2.2 本地工具

1. Node.js 可用。
2. `git` 可用。
3. `adb` 可用,用于安装 APK。
4. 可运行 `cloudflared`,或可在 Cloudflare Dashboard 按提示安装。

### 2.3 手机条件

1. 自有 Android 手机。
2. 能联网访问 Cloudflare 域名。
3. 允许安装 debug APK。
4. 可手动开启无障碍服务。
5. 可手动忽略电池优化。

---

## 3. 第一步: 本地验证代码

在仓库根目录运行:

```bash
npm test
npm run typecheck
npm run build
node --check tools/remote-relay/server.mjs
```

预期:

1. `npm test` 全部通过。
2. `npm run typecheck` 无 TypeScript 错误。
3. `npm run build` 能完成 Electron 构建。
4. `node --check` 无语法错误。

说明:

- 本机如果没有 JDK/Android SDK,不能本地打 APK。这不影响 GitHub Actions 构建。
- Android APK 真构建由 GitHub Actions 的 Ubuntu runner 完成。

---

## 4. 第二步: 提交并推送到 GitHub

查看状态:

```bash
git status --short --branch
```

确认改动范围后提交:

```bash
git add .github/workflows/android-agent-apk.yml \
  android-agent \
  tools/remote-relay \
  docs/REMOTE_AGENT_APK.md \
  docs/CLOUDFLARE_REMOTE_RELAY.md \
  docs/REMOTE_AGENT_TEST_RUNBOOK.md \
  src/shared/remoteAgent.ts \
  src/shared/remoteAgent.test.ts \
  src/main/services/remoteAgent \
  src/main/ci/githubActions.test.ts

git commit -m "feat: add Android remote agent apk workflow"
git push origin main
```

如果同一批还有设备池调度相关改动,也可以一起提交,但提交前要确认它们也已经通过测试。

---

## 5. 第三步: 在 GitHub Actions 生成 APK

打开 GitHub 仓库页面:

```text
Actions -> Build Android Agent APK
```

触发方式:

1. 推送到 `main` 后自动触发。
2. 或手动点击 `Run workflow`。

等待 workflow 完成。成功后进入该运行记录,在 `Artifacts` 区域下载:

```text
androidcontrol-agent-debug-apk
```

解压后应得到:

```text
app-debug.apk
```

如果 workflow 失败,优先查看:

1. `Set up JDK 17`
2. `Set up Android SDK`
3. `Set up Gradle`
4. `Build debug APK`

详细构建配置见:

```text
.github/workflows/android-agent-apk.yml
```

---

## 6. 第四步: 启动 Node Relay

在一台能稳定联网的机器上运行。可以是:

1. 当前 Mac。
2. 办公室电脑。
3. VPS。

生成两个强随机值:

```bash
openssl rand -hex 24
openssl rand -hex 24
```

分别作为:

```text
ANDROIDCONTROL_RELAY_SECRET
ANDROIDCONTROL_CONTROLLER_TOKEN
```

启动:

```bash
export ANDROIDCONTROL_RELAY_SECRET="替换为设备注册密钥"
export ANDROIDCONTROL_CONTROLLER_TOKEN="替换为控制端令牌"
export ANDROIDCONTROL_RELAY_PORT=8787
node tools/remote-relay/server.mjs
```

成功输出:

```text
AndroidControl remote relay listening on http://0.0.0.0:8787
```

本机验证:

```bash
curl "http://127.0.0.1:8787/api/controller/devices?token=$ANDROIDCONTROL_CONTROLLER_TOKEN"
```

预期:

```json
[]
```

如果不是 `[]`,先修 Relay,不要继续配 Cloudflare。

---

## 7. 第五步: 配置 Cloudflare Tunnel

目标是把:

```text
http://localhost:8787
```

暴露为:

```text
https://relay.example.com
```

### 7.1 Dashboard 方式

1. 打开 Cloudflare Dashboard。
2. 进入 `Zero Trust`。
3. 进入 `Networks` -> `Tunnels`。
4. 创建 Tunnel,名称:

```text
androidcontrol-relay
```

5. 按页面提示安装/运行 `cloudflared`。
6. 添加 Public Hostname:

| 字段 | 值 |
|---|---|
| Subdomain | `relay` |
| Domain | `example.com` |
| Type | `HTTP` |
| URL | `localhost:8787` |

### 7.2 CLI 方式

```bash
cloudflared tunnel login
cloudflared tunnel create androidcontrol-relay
cloudflared tunnel route dns androidcontrol-relay relay.example.com
cloudflared tunnel run androidcontrol-relay
```

具体配置文件写法见:

```text
docs/CLOUDFLARE_REMOTE_RELAY.md
```

### 7.3 验证 Cloudflare 到 Relay

在任意外网环境运行:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

预期:

```json
[]
```

如果这里不通,不要安装 APK。先检查:

1. Node Relay 是否还在运行。
2. `cloudflared` 是否在线。
3. Public Hostname 是否指向 `localhost:8787`。
4. Controller Token 是否正确。

---

## 8. 第六步: 安装 APK 到手机

电脑通过 USB 安装:

```bash
adb install -r app-debug.apk
```

也可以把 APK 发到手机,手动点击安装。

安装后打开:

```text
AndroidControl Agent
```

---

## 9. 第七步: 手机端配置

在 APK 内填写:

```text
Relay URL: https://relay.example.com
Pairing Code: AC-001
Enrollment Secret: 第六步启动 Relay 时设置的 ANDROIDCONTROL_RELAY_SECRET
```

点击:

```text
Start agent
```

然后完成两个系统授权:

1. 点击 `Open accessibility settings`,开启:

```text
AndroidControl remote control
```

2. 点击 `Ignore battery optimizations`,允许忽略电池优化。

保持通知栏能看到:

```text
AndroidControl Agent is online
```

---

## 10. 第八步: 验证设备上线

在控制端执行:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

上线成功时应返回类似结构:

```json
[
  {
    "agentId": "android-xxxx",
    "pairingCode": "AC-001",
    "device": {
      "brand": "HUAWEI",
      "model": "CMA-AN00",
      "androidVersion": "11",
      "sdk": 30
    },
    "permissions": {
      "accessibility": true,
      "screenCapture": false,
      "foregroundService": true,
      "batteryOptimizationIgnored": true
    },
    "batteryLevel": 83,
    "networkType": "wifi",
    "online": true
  }
]
```

关键检查:

| 字段 | 期望 |
|---|---|
| `online` | `true` |
| `permissions.accessibility` | `true` |
| `permissions.foregroundService` | `true` |
| `batteryLevel` | 非 `-1` 更好 |
| `networkType` | `wifi` 或移动网络 |

当前第一版还没有屏幕共享,所以:

```json
"screenCapture": false
```

是正常的。

---

## 11. 第九步: 测试远程点击

从上一步返回中复制:

```text
agentId
```

下发点击:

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

预期:

1. Relay 返回一条 queued command。
2. 15 秒内手机执行点击。
3. 如果手机没有响应,检查无障碍权限和坐标。

---

## 12. 第十步: 测试滑动与返回

### 12.1 滑动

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

### 12.2 返回键

```bash
curl -X POST \
  "https://relay.example.com/api/controller/<agentId>/commands?token=你的控制端令牌" \
  -H "Content-Type: application/json" \
  -d '{"command":{"kind":"key","keycode":"back"}}'
```

### 12.3 Home 键

```bash
curl -X POST \
  "https://relay.example.com/api/controller/<agentId>/commands?token=你的控制端令牌" \
  -H "Content-Type: application/json" \
  -d '{"command":{"kind":"key","keycode":"home"}}'
```

---

## 13. 成功判定

本轮测试通过的标准:

1. GitHub Actions 成功产出 `app-debug.apk`。
2. `https://relay.example.com/api/controller/devices` 能返回 JSON。
3. APK 能注册上线。
4. 设备 `online=true`。
5. `accessibility=true`。
6. 点击命令能被手机执行。
7. 滑动命令能被手机执行。
8. 返回/Home 命令能被手机执行。

做到这里,说明:

```text
APK -> Cloudflare -> Node Relay -> 控制端命令 -> APK 无障碍执行
```

这条链路已经跑通。

---

## 14. 常见问题

### 14.1 GitHub Actions 没有触发

检查:

1. 是否推送到了 GitHub。
2. `.github/workflows/android-agent-apk.yml` 是否在仓库里。
3. 改动是否命中:

```text
android-agent/**
.github/workflows/android-agent-apk.yml
src/main/ci/githubActions.test.ts
```

也可以手动进入 Actions 页面点击 `Run workflow`。

### 14.2 APK 下载后无法安装

检查:

1. 手机是否允许安装未知来源应用。
2. 是否已安装同包名但签名不同的旧版本。
3. 必要时先卸载旧版本:

```bash
adb uninstall com.androidcontrol.agent
adb install -r app-debug.apk
```

### 14.3 Cloudflare 返回错误

先本地测 Relay:

```bash
curl "http://127.0.0.1:8787/api/controller/devices?token=你的控制端令牌"
```

再测 Cloudflare:

```bash
curl "https://relay.example.com/api/controller/devices?token=你的控制端令牌"
```

如果本地通、Cloudflare 不通,问题在 Tunnel。  
如果本地也不通,问题在 Relay。

### 14.4 手机不上线

检查:

1. APK 里的 Relay URL 是否是完整 HTTPS:

```text
https://relay.example.com
```

2. Enrollment Secret 是否正确。
3. 手机是否能访问该域名。
4. Relay 终端是否有请求日志或错误。
5. 手机是否限制后台联网。

### 14.5 能上线但不能点击

检查:

1. 是否开启无障碍服务。
2. `permissions.accessibility` 是否为 `true`。
3. 手机是否锁屏。
4. 坐标是否在当前屏幕范围内。
5. 某些系统页面可能限制无障碍手势。

---

## 15. 测试后清理

如果只是临时测试:

1. 停止 Node Relay。
2. 停止 `cloudflared tunnel run`。
3. 在 Cloudflare Dashboard 删除临时 Tunnel 或 Public Hostname。
4. 手机端停止 Agent。
5. 可选:卸载 APK。

```bash
adb uninstall com.androidcontrol.agent
```

如果密钥曾经发给别人或贴到群里:

1. 立刻更换 `ANDROIDCONTROL_RELAY_SECRET`。
2. 立刻更换 `ANDROIDCONTROL_CONTROLLER_TOKEN`。
3. 重启 Relay。
4. 重新配置手机端 Enrollment Secret。

---

## 16. 关联文档

- [REMOTE_AGENT_APK.md](REMOTE_AGENT_APK.md): APK 架构、构建和 Relay API。
- [CLOUDFLARE_REMOTE_RELAY.md](CLOUDFLARE_REMOTE_RELAY.md): Cloudflare Tunnel / Workers / Durable Objects 配置。
- [DEVELOPMENT.md](DEVELOPMENT.md): AndroidControl 桌面端开发架构。
