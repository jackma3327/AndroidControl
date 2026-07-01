# AndroidControl Remote Agent APK 开发说明

本文记录“自有手机设备池”场景下的 Remote Agent APK 第一阶段设计与使用方式。目标是让安装 APK 的自有 Android 设备在联网后主动连接 Relay,再由 AndroidControl 或控制脚本看到设备在线、读取状态、下发基础控制命令。

更新时间:2026-07-01

---

## 1. 当前阶段目标

第一版先做 B 方案的基础链路:

1. Android Agent APK 手动配置 Relay URL、Pairing Code、Enrollment Secret。
2. APK 启动前台服务,周期性向 Relay 注册和心跳。
3. Relay 保存在线设备、权限状态、电量、网络信息。
4. 控制端可以通过 Relay 查询设备,并下发 `tap`、`swipe`、`key` 这类基础命令。
5. APK 通过 AccessibilityService 执行点击、滑动、返回、主页、多任务。

暂未完成:

1. 真正的视频流/屏幕共享。
2. MediaProjection 授权和编码推流。
3. AndroidControl UI 内的远程设备页。
4. Relay 的持久化、TLS 证书、用户系统、多租户隔离。

这一步的价值是先打通“设备主动上线 + 鉴权 + 心跳 + 命令轮询”,后面再把屏幕流和 AndroidControl UI 接上。

---

## 2. 文件结构

```text
android-agent/
  settings.gradle.kts
  build.gradle.kts
  app/
    build.gradle.kts
    src/main/AndroidManifest.xml
    src/main/java/com/androidcontrol/agent/
      AgentIdentity.java
      MainActivity.java
      RelayClient.java
      RemoteAgentService.java
      RemoteControlAccessibilityService.java
    src/main/res/xml/accessibility_service.xml

src/shared/remoteAgent.ts
src/shared/remoteAgent.test.ts
src/main/services/remoteAgent/registry.ts
src/main/services/remoteAgent/registry.test.ts

tools/remote-relay/server.mjs
```

---

## 3. 架构

```text
Android Agent APK
  ├─ MainActivity: 配置 Relay URL / Pairing Code / Enrollment Secret
  ├─ RemoteAgentService: 前台服务,注册、心跳、轮询命令
  ├─ RelayClient: 原生 HttpURLConnection JSON 请求
  └─ RemoteControlAccessibilityService: 执行 tap/swipe/back/home/recents

Relay Server
  ├─ /api/agent/register
  ├─ /api/agent/heartbeat
  ├─ /api/agent/:agentId/commands
  ├─ /api/controller/devices
  └─ /api/controller/:agentId/commands

AndroidControl Desktop(后续接入)
  ├─ 远程设备列表
  ├─ 设备权限状态
  ├─ 命令下发
  └─ 屏幕共享/远程控制
```

---

## 4. 安全边界

该 APK 只面向自有设备池,不面向未授权第三方设备。

必须保留的安全设计:

1. 设备端必须手动输入 Enrollment Secret。
2. Relay 只接受 Secret 正确的设备注册。
3. 控制端访问 Relay 需要 Controller Token。
4. 手机端远程控制必须手动开启无障碍服务。
5. 手机端运行时必须显示前台服务通知。
6. 不做静默接管、不隐藏通知、不绕过系统权限弹窗。
7. 后续屏幕共享必须使用 MediaProjection 用户授权。

---

## 5. 构建 APK

当前仓库已提供 Android Gradle 工程,但本机环境需要安装:

1. JDK 17+
2. Android Studio 或 Android SDK
3. Gradle 或通过 Android Studio 导入项目

构建命令:

```bash
cd android-agent
gradle :app:assembleDebug
```

产物路径:

```text
android-agent/app/build/outputs/apk/debug/app-debug.apk
```

安装:

```bash
adb install -r android-agent/app/build/outputs/apk/debug/app-debug.apk
```

本次开发机器尚未安装 Java/Gradle/Android SDK,因此当前只能验证 TypeScript 侧协议与注册中心,不能在本机打包 APK。

### 5.1 GitHub Actions 构建

仓库已添加 GitHub Actions workflow:

```text
.github/workflows/android-agent-apk.yml
```

触发方式:

1. 推送或提交 PR 时,只要改动命中 `android-agent/**` 或 workflow 文件,会自动构建。
2. 在 GitHub 仓库的 `Actions` 页面选择 `Build Android Agent APK`,也可以手动 `Run workflow`。

构建完成后,在该 workflow run 的 `Artifacts` 区域下载:

```text
androidcontrol-agent-debug-apk
```

其中包含:

```text
app-debug.apk
```

该 workflow 会在 GitHub Ubuntu runner 上安装 JDK 17、Android SDK、Gradle 8.10.2,然后执行:

```bash
gradle :app:assembleDebug --no-daemon --stacktrace
```

Cloudflare Relay URL 的公网配置见 [CLOUDFLARE_REMOTE_RELAY.md](CLOUDFLARE_REMOTE_RELAY.md)。

从提交代码、GitHub Actions 下载 APK、配置 Cloudflare 到手机端验证的完整步骤见 [REMOTE_AGENT_TEST_RUNBOOK.md](REMOTE_AGENT_TEST_RUNBOOK.md)。

---

## 6. 启动开发 Relay

Relay 是第一阶段的开发用零依赖脚本:

```bash
export ANDROIDCONTROL_RELAY_SECRET="owner-secret"
export ANDROIDCONTROL_CONTROLLER_TOKEN="controller-token"
export ANDROIDCONTROL_RELAY_PORT=8787
node tools/remote-relay/server.mjs
```

设备端 Relay URL 示例:

```text
http://<relay-host>:8787
```

公网使用时必须放在 HTTPS 反代后面,不要明文暴露生产控制通道。

---

## 7. 手机端配置步骤

1. 安装 APK。
2. 打开 AndroidControl Agent。
3. 填写:
   - Relay URL: `http://<relay-host>:8787`
   - Pairing Code: 如 `AC-PAIR-01`
   - Enrollment Secret: 与 Relay 环境变量一致
4. 点击 `Start agent`。
5. 点击 `Open accessibility settings`,启用 `AndroidControl remote control`。
6. 点击 `Ignore battery optimizations`,允许忽略电池优化。
7. 保持前台服务通知可见。

---

## 8. 控制端 API 调试

查看在线设备:

```bash
curl "http://<relay-host>:8787/api/controller/devices?token=controller-token"
```

下发点击命令:

```bash
curl -X POST \
  "http://<relay-host>:8787/api/controller/<agentId>/commands?token=controller-token" \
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

下发滑动命令:

```bash
curl -X POST \
  "http://<relay-host>:8787/api/controller/<agentId>/commands?token=controller-token" \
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

返回键:

```bash
curl -X POST \
  "http://<relay-host>:8787/api/controller/<agentId>/commands?token=controller-token" \
  -H "Content-Type: application/json" \
  -d '{"command":{"kind":"key","keycode":"back"}}'
```

---

## 9. 后续开发顺序

### M1: AndroidControl UI 接入

1. 新增远程 Agent 配置页:Relay URL、Controller Token。
2. `src/main/services/remoteAgent/registry.ts` 接入 IPC。
3. 渲染层展示远程设备在线列表和权限状态。
4. UI 下发 tap/swipe/key 命令。

### M2: 屏幕共享

1. APK 中增加 MediaProjection 授权入口。
2. 使用 H.264 编码或 JPEG 帧推送。
3. Relay 增加屏幕帧通道。
4. AndroidControl 远程设备页显示画面。

### M3: 设备池能力

1. 远程设备加入设备池标签。
2. 支持任务下发到远程 Agent。
3. 收集执行结果、截图、日志。
4. 接入设备健康监控。

### M4: 生产化 Relay

1. HTTPS/TLS 强制。
2. 持久化数据库。
3. 设备证书或 Ed25519 设备签名。
4. Controller 用户鉴权。
5. 审计日志和会话录像。

---

## 10. 已验证内容

TypeScript 侧已覆盖:

1. Relay URL 规范化。
2. Pairing Code 规范化和校验。
3. 远程控制权限就绪状态汇总。
4. 自有设备注册。
5. 心跳状态更新。
6. 命令入队和 Agent 轮询。

验证命令:

```bash
npm test -- src/shared/remoteAgent.test.ts src/main/services/remoteAgent/registry.test.ts
```
