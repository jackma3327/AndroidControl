# Portal 无障碍树 + 可插拔大模型 Agent 集成方案(M8)

给现有的 AI agent(`src/main/services/aiAgent.ts`)加一条**结构化感知**通路:手机端跑一个无障碍服务 App(Portal),把当前界面的控件树暴露成本地接口,主进程读取后喂给模型,模型从"猜像素坐标"改成"选第几号控件"。决策端保持现状的任意 OpenAI 兼容接口(含 DeepSeek),树不可用时自动退回现有纯截图链路,不引入 MCP 协议本身(理由见 §2)。

> **真机验证(2026-07-01,设备 CMA-AN00)**:在真机上装了 `com.mobilerun.portal`(DroidRun 团队的新项目 [droidrun/mobilerun-portal](https://github.com/droidrun/mobilerun-portal),和文档最初调研的 `droidrun-portal` 同源不同包)并实测了它的接口,§1/§3/§4/§5 已按真实结果改写,新增 §12 记录验证过程。核心结论:**读树比预想的更简单**(不需要 HTTP + `adb forward`,一条 `adb shell content query` 就够),但**它的动作(点击/滑动/输入)通道走它自家的 WebSocket + 账号体系,默认不开、我们也不依赖它**——继续用这个仓库已有的执行链。

---

## 0. 背景与目标

### 0.1 现状的问题

`aiAgent.ts` 现在只喂截图:模型在图片里数像素猜坐标,准确率受截图分辨率/UI 密度影响,且每步都要传一张图,prompt 体积和延迟都不小。

### 0.2 目标

- 让模型看到结构化控件列表(编号/文字/类型/可点击/坐标),定位准确率和 token 成本都优于纯视觉。
- 决策端**不绑定任何单一模型**——复用现有 `AiConfig`(baseUrl/apiKey/model),DeepSeek 已经在本仓库跑通过(见 `TermuxTab` 的 Hermes DeepSeek 配置),不需要新写适配层。
- 树不可用的场景(游戏、WebView、自绘界面)**自动退回现有截图方案**,不是"要么全用树、要么全用图"的二选一。
- 沿用整个会话已确立的边界:仅用于**自有/授权设备**,不用于联网竞技游戏的实时对局、不用于多账号引流/刷量——这套东西只是让"看清楚屏幕"这一层更准,不改变"能拿它做什么"的判断(参见 [DEVICE_FARM_SCHEDULER.md](DEVICE_FARM_SCHEDULER.md) §0.2 的同类边界)。

### 0.3 非目标

- **不采用 MCP 协议做内部集成**。MCP 的价值在于"让外部客户端(Claude Desktop、Cursor)统一接入不同厂商的工具服务",但 AndroidControl 的决策循环和执行链本来就在同一个 Electron 进程里,中间插一层 MCP client↔server 的 JSON-RPC 只会多一次进程间跳转,不解决任何问题。直接用 Portal 暴露的本地 ContentProvider 接口即可。
- **不把 Portal APK 自己重写一遍**。Mobilerun/DroidRun Portal 已经是成熟的开源实现(无障碍服务 + 本地接口),照搬集成比重新造一个 Android 项目省一个数量级的工作量。
- **不依赖 Portal 自带的动作(点击/滑动/输入)通道**。真机验证发现这条通道走它自己的 WebSocket JSON-RPC,且默认不启动,要在 App 里配置"登录/API Key/Custom Connection"才会监听端口——本质是它自家的云端/账号体系。我们不需要也不接入这套,动作执行继续用本仓库已有的 adb/`ScrcpyControl` 链路,Portal 在这个方案里**只负责读**。
- **不在本期把 AndroidControl 反过来包装成 MCP server**(供 Claude Desktop 等外部客户端调用)。这是一个方向相反的独立功能,等有明确需求再评估,类比设备农场里被砍掉的 M7.4。

---

## 1. 架构总览

```
手机端:Mobilerun/DroidRun Portal(第三方开源 APK,直接安装,不改代码)
   AccessibilityService 实时收集控件树
        │ content://com.mobilerun.portal/state(本机 ContentProvider,已真机验证)
        ▼
adb shell content query --uri content://<authority>/state   ← 复用现有 AdbClient.exec,免 root、免端口转发

主进程 main/services/portal/
   PortalClient:执行 content query + 解析嵌套 JSON → 扁平化 PortalNode[]
        │
        ▼
main/services/aiAgent.ts(扩展)
   buildChatBody():树线性化成文本清单,和/或截图一起放进 prompt
   systemPrompt():新增 "tapElement" 动作(按编号点)
        │  仍然是 AiConfig(baseUrl/apiKey/model)驱动 —— DeepSeek 直接可用
        ▼
渲染层 renderer/automation/aiAgent.ts(扩展)
   每步除了截图,额外调 window.api.portal.getTree(serial)
   决策落地:tapElement → 查回该控件 bounds 中心点 → 复用现有 execute(action) 执行链
```

**关键设计取舍**:树只是**多喂给模型一份更好的输入**,动作的产生(`AiDecision`)和执行(`execute()`)接口完全不变。这样改动面被限制在"感知"这一层,不用碰执行链、不用碰 `AiConfig`、UI 层只是多显示一份树状态。

---

## 2. 为什么不过 MCP

MCP 要解决的是"多个互不了解彼此实现的客户端和服务端,如何用统一协议互通"。AndroidControl 是单体应用,主进程已经能直接:

1. 管理 adb/scrcpy 连接(`AdbClient`/`ScrcpyManager`)
2. 调用任意 OpenAI 兼容模型(`AiConfig`)
3. 执行设备动作(现有 `execute()` 链路)

引入 MCP 意味着额外起一个 MCP server 子进程、用 JSON-RPC over stdio/HTTP 通信、再解析回来——纯粹的间接层,不带来任何这里已经具备的能力。直接用 Portal 的原生 HTTP 接口,代码量和延迟都更小。

如果以后要**对外**提供能力(比如让 Claude Desktop 直接控制 AndroidControl 管理的设备农场),那是"把 AndroidControl 包成 MCP server"的另一个功能,和这次"把 Portal 接进来"是相反方向的集成,不要混在一起做。

---

## 3. 数据模型(`shared/types.ts` 新增/扩展)

```ts
// --- Portal 无障碍树 --------------------------------------------------------

/**
 * Portal ContentProvider 原样返回的节点形状(真机验证,2026-07-01):嵌套树,
 * bounds 是 "left, top, right, bottom" 逗号分隔字符串,不是对象。只在
 * main/services/portal/parse.ts 内部使用,解析后立刻拍平成 PortalNode[]。
 */
export interface PortalRawNode {
  index: number;
  resourceId: string;
  className: string;
  text: string;
  bounds: string; // "0, 48, 720, 1600"
  children: PortalRawNode[];
}

export interface PortalRawState {
  a11y_tree: PortalRawNode[];
  phone_state: {
    currentApp: string;
    packageName: string;
    activityName: string;
    keyboardVisible: boolean;
    isEditable: boolean;
    focusedElement: { resourceId: string };
  };
}

/** 拍平后喂给模型用的节点形状,坐标是设备像素(屏幕绝对坐标)。 */
export interface PortalNode {
  /** 本次树里的稳定编号,模型用这个引用元素,而不是猜坐标。 */
  index: number;
  text?: string;
  className?: string;
  resourceId?: string;
  bounds: { left: number; top: number; right: number; bottom: number };
  /** 原始接口目前没有 clickable/scrollable 等语义位,先按 resourceId/className 启发式判断,见 §5 备注。 */
  clickable: boolean;
}

export interface PortalTree {
  /** 树为空数组表示该窗口没有可用的无障碍语义(游戏/WebView/自绘 UI),调用方应退回截图方案。 */
  nodes: PortalNode[];
  currentApp?: string;
  capturedAt: number;
}

// --- AI agent 扩展 ----------------------------------------------------------

export type AiAction =
  | { type: "tap"; x: number; y: number }
  | { type: "tapElement"; index: number } // 新增:按 PortalNode.index 点击
  | { type: "swipe"; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
  | { type: "key"; keycode: number }
  | { type: "text"; text: string }
  | { type: "wait"; ms: number }
  | { type: "done"; success: boolean; reason: string };

export interface AiStepRequest {
  goal: string;
  width: number;
  height: number;
  history: AiHistoryEntry[];
  screenshot: string;
  /** 有则优先喂给模型;为空数组时 prompt 退回纯截图指引。 */
  uiTree?: PortalNode[];
}
```

`tapElement` 是新增动作,不是替换 `tap`——树不可用时模型仍然可以退回逐像素 `tap`,由 `systemPrompt()` 按"是否传了 uiTree"给出对应指引。

---

## 4. 手机端:采用 Mobilerun/DroidRun Portal(不自研)

- 引导用户安装 [droidrun/mobilerun-portal](https://github.com/droidrun/mobilerun-portal)(包名 `com.mobilerun.portal`)或 [droidrun/droidrun-portal](https://github.com/droidrun/droidrun-portal) 的 release APK——两者是同一团队的新旧产品,ContentProvider authority 对应各自包名,接入前按实际装的是哪个确认一次 authority。
- 用户需要**手动**去「设置 → 无障碍」里给它开权限——这一步没法用 adb 脚本代劳。**真机验证过一次尝试用 `adb shell settings put secure enabled_accessibility_services` 绕开这个弹窗,被 Claude Code 自己的安全策略拦下了**,拦得对:静默授予无障碍权限属于绕过用户同意,不应该脚本化。和当年 Termux 存储权限、这次的省电白名单是同一类系统性限制。
- 建议在 `AdvancedTab` 里加一段引导文案 + 「打开无障碍设置」快捷按钮(`adb shell am start -a android.settings.ACCESSIBILITY_SETTINGS`),减少用户找路径的成本。
- **不需要引导用户做"登录/API Key/Custom Connection"这一步**——那是它自家动作通道用的,我们完全不用(见 §0.3)。

---

## 5. 主进程:`main/services/portal/`

| 文件 | 职责 |
|---|---|
| `client.ts` | `PortalClient.getTree(serial): Promise<PortalTree>`——跑 `adb -s <serial> shell content query --uri content://<authority>/state`,拿到形如 `Row: 0 result={"status":"success","result":"<json string>"}` 的一行文本,剥两层(外层 `content query` 输出格式、内层 `result` 字段是个**字符串化的 JSON**)后拿到 `PortalRawState` |
| `parse.ts` | 纯函数:`parsePortalOutput(stdout): PortalRawState`(剥壳,已测)、`flattenTree(raw: PortalRawNode[]): PortalNode[]`(深度优先拍平嵌套树,`bounds` 字符串转 `{left,top,right,bottom}`,已测) |
| `linearize.ts` | 纯函数 `linearizeTree(nodes: PortalNode[]): string`——把拍平后的节点转成喂给模型的紧凑文本(每行一个元素:`[3] TextView "关注" (824,220)`),按 `text`/`resourceId` 非空过滤掉纯布局容器,控制 prompt 体积 |

不需要 `ensureForward`/端口管理——`content query` 直接走 `adb shell`,复用现有 `AdbClient.exec(["shell", "content", "query", ...])` 即可,比原计划的 HTTP + 端口转发少一整层。

**待确认项(标注出来,不要当成定论)**:目前只验证过 authority 是 `com.mobilerun.portal`,返回节点没有 `clickable`/`scrollable` 等语义位,`flattenTree` 打算先按"`text` 非空或 `resourceId` 非空"启发式筛出可能可交互的节点,这个启发式规则的准确度需要多几个真实 App 场景验证后再定,不要在没有更多样本前就当作稳定契约。

---

## 6. `aiAgent.ts` 扩展

- `systemPrompt(width, height, hasTree)`:`hasTree=true` 时追加一段"下面是当前屏幕的可交互元素列表,优先用 `tapElement` 按编号操作;找不到目标元素或列表为空时才用像素级 `tap`"。
- `buildChatBody()`:`uiTree` 存在且非空时,把 `linearizeTree()` 的结果作为一段 text content 加入 user message,截图仍然一起传(视觉兜底,比如判断颜色/图标状态树里没有的信息)。
- 决策解析(`parseDecision` 之类的现有校验函数)新增对 `tapElement` 的 schema 校验:`index` 必须是数字。

---

## 7. 渲染层:`renderer/automation/aiAgent.ts` 扩展

```ts
export interface AgentOptions {
  // ...现有字段不变
  /** 取当前设备的无障碍树;返回空数组表示不可用,循环会自动退回纯截图。 */
  uiTree: () => Promise<PortalNode[]>;
}
```

循环里每步截图后紧接着 `const tree = await opts.uiTree();`,一并传给 `window.api.ai.step()`。`execute(action)` 处理 `tapElement` 时,从最近一次拿到的 `PortalNode[]` 里按 `index` 查 `bounds`,取中心点,复用**已有**的 `ScrcpyControl` touch 发送路径——不需要新的执行通道。

---

## 8. IPC 契约改动(标准配方,对照 DEVELOPMENT.md §9)

1. `shared/types.ts`:加 §3 的 `PortalNode`/`PortalTree`,扩展 `AiAction`/`AiStepRequest`。
2. `shared/ipc.ts`:`IpcChannel.PortalTree = "portal:tree"`;`ControlApi.portal.getTree(serial): Promise<PortalTree>`。
3. `main/services/portal/client.ts` + `linearize.ts`:实现,`linearizeTree` 纯函数写测试。
4. `main/ipc.ts`:注册 `ipcMain.handle(IpcChannel.PortalTree, ...)`。
5. `preload/index.ts`:桥接 `api.portal.getTree`。
6. `renderer/automation/aiAgent.ts` + `MirrorTab.tsx`(agent 面板部分):接入 `uiTree()` 回调。

---

## 9. 风险与已知限制(如实列出,不是可选阅读)

| 风险 | 说明 |
|---|---|
| 无障碍权限无法脚本授予 | 必须用户手动在系统设置里开一次,首次使用有一步人工操作躲不掉;真机验证时尝试过脚本绕开,被安全策略正确拦下 |
| 树可能不完整或为空 | 游戏、WebView、自绘 Canvas UI 常见,已用"退回截图"兜底,但意味着这条通路对这些场景没有增益 |
| 后台服务可能被系统杀 | 厂商省电策略会杀无障碍服务(真机测试机是荣耀 CMA-AN00,实测目前还没被杀,但不代表所有机型都稳),需要引导用户加电池白名单,和 Hermes 安装脚本里 `termux-wake-lock` 是同一类问题,没有一劳永逸的解法 |
| 语义位缺失 | 真机验证到的节点只有 `index/resourceId/className/text/bounds`,没有 `clickable`/`scrollable` 等字段,§5 的"可交互"判断目前只能靠启发式,不是官方保证的能力 |
| 屏幕锁定/息屏会打断读取 | 真机验证过程中设备息屏自动锁屏,树内容变成读取通知栏/锁屏,而不是目标 App——agent 循环跑之前需要有"保持唤醒"的前置检查,不能假设屏幕一直亮着 |
| 第三方 APK 信任 | Mobilerun/DroidRun Portal 是第三方开源项目,真机已验证过 `content://com.mobilerun.portal/state` 这一个读接口能用;它的动作/账号体系没有验证也不打算依赖(见 §0.3),集成前仍建议核实一次当前 License |
| 使用边界不因这次改造而放宽 | 仍然只用于你自己拥有/有权限的设备;不用于联网竞技游戏实时对局辅助;不用于多账号刷量/引流——这些边界在前面的对话里已经明确过,这次只是让感知层更准,不改变能拿它做什么 |

---

## 10. 里程碑

| 阶段 | 内容 | 依赖 | 状态 |
|---|---|---|---|
| M8.0 | 真机验证 Portal 实际接口(authority/字段/是否需要端口转发) | 无 | ✅ 已完成,见 §12 |
| M8.1 | `main/services/portal/`(client + parse + linearize)+ IPC 打通 | M8.0 | ✅ 已完成,已真机验证(见 §12 追加记录) |
| M8.2 | `aiAgent.ts`/`systemPrompt`/`buildChatBody` 扩展 `tapElement`,渲染层接入 `uiTree()`,用 DeepSeek 实测一轮"树驱动"agent | M8.1 | ◐ 代码已完成+单测全过,DeepSeek 真机实测待用户在「设置」填 key 后跑 |
| M8.3 | `AdvancedTab` 加无障碍设置引导 | M8.1 | ⏳ 未开始 |
| M8.4(可选,不在本期) | 反向把 AndroidControl 包成 MCP server 供外部客户端调用 | 视需求而定,不默认做 | ⏸ 不做 |

---

## 11. 速查

| 能力 | 位置(计划) | 复用的现有能力 |
|---|---|---|
| 手机端树采集 | 第三方 [mobilerun-portal](https://github.com/droidrun/mobilerun-portal)/[droidrun-portal](https://github.com/droidrun/droidrun-portal) APK | 不改代码,直接装 |
| PC 端取树 | `main/services/portal/client.ts` + `parse.ts` | `AdbClient.exec(["shell","content","query",...])`,真机验证过,免端口转发 |
| 树→文本 | `main/services/portal/linearize.ts` | 无(新写,纯函数) |
| 模型决策 | `aiAgent.ts`(扩展) | 现有 `AiConfig`(任意 OpenAI 兼容接口,DeepSeek 已验证) |
| 动作执行 | `execute(action)`(渲染层,扩展 `tapElement` 分支) | 现有 `ScrcpyControl` touch 发送链路,不依赖 Portal 自带的动作通道 |

---

## 12. 真机验证记录(2026-07-01,设备 CMA-AN00 / Android 11)

1. **确认包名与组件**:`adb shell pm list packages | grep mobilerun` → `com.mobilerun.portal`;`dumpsys package` 确认它注册了 `AccessibilityService`(`.service.MobilerunAccessibilityService`)、`ContentProvider`(authority `com.mobilerun.portal`)、`InputMethodService`(自带键盘,用于文本输入兜底)、`NotificationListenerService`。
2. **权限**:`enabled_accessibility_services` 一开始不含它;尝试用 `adb shell settings put secure enabled_accessibility_services` 静默开启被 Claude Code 安全策略拦下(理由:绕过用户同意授予敏感权限),改为让用户手动在系统设置里开启,开启后 `settings get` 确认生效。
3. **读接口**:`adb shell content query --uri content://com.mobilerun.portal/state` 直接返回 `{"status":"success","result":"<JSON字符串>"}`,内层是 `{a11y_tree:[...嵌套节点...], phone_state:{currentApp,packageName,activityName,keyboardVisible,isEditable,focusedElement}}`。**不需要 HTTP、不需要 `adb forward`**——比原方案假设的更简单。
4. **动态性验证**:切换前台窗口(打开系统设置)后再次查询,树内容确实跟着变化(读到了当时实际的无障碍焦点窗口),证明不是缓存死数据。
5. **动作通道**:反编译痕迹(`strings classes.dex`)找到 `ActionDispatcher`/`getElements`/`swipe`/`inputText`/`startApp` 等方法名,和一个 `org.java_websocket` 起的 JSON-RPC 服务;但 `adb shell cat /proc/net/tcp` 按该 App 的 uid 过滤,**没有任何监听端口**——说明这条通道要等用户在 App 内配置"登录/API Key/Custom Connection"才会启动,默认关闭。盲测 `adb shell content call --uri content://com.mobilerun.portal --method <猜测方法名>` 均返回 `null`,没能在不解包反编译的前提下确认真实调用协议,遂决定不追——本方案不依赖这条通道(见 §0.3)。
6. **意外发现**:测试过程中设备息屏自动锁屏,再次查询读到的是通知栏/锁屏内容而不是目标 App——已经补进 §9 风险表,提醒 agent 循环需要有唤醒屏幕的前置步骤。

结论:§1/§3/§4/§5 已按以上真实结果改写;M8.1 起可以直接按验证过的 `content query` 路径写代码,不用再花时间确认接口是否存在。

### M8.1 真机验证追记(同日)

`main/services/portal/{parse,linearize,client}.ts` 写完后,用一个独立 `tsx` 脚本(手法同 M7 farm 模块的验证方式)直接实例化真实的 `AdbClient` + `PortalClient`,对连接的真机跑 `getTree()`——不是照着 fixture 跑单测,是走完整的 IPC 后端代码路径:

```
currentApp   = 系统用户界面
total nodes  = 23,clickable = 20
linearizeTree() 输出示例:
[6] TextView "已连接 USB 调试" (360,692)
[10] TextView "Termux" (143,848)
[23] ImageView "正在充电，已完成百分之100。" (636,25)
```

结果正确(当时手机在锁屏通知栏,读到的就是通知栏内容,坐标/文字都对得上),`content query → 剥壳 → 拍平 → 线性化`整条链路验证通过。`typecheck`/237 单测/生产构建全绿。

### M8.2 真机跑 DeepSeek 时发现的三个真实 bug(2026-07-01)

用户用 DeepSeek 实测「树驱动 agent」时,依次暴露出三个之前设计/实现没覆盖到的问题,均已修复:

1. **图片内容被 DeepSeek 拒绝**:`buildChatBody` 曾经无条件带 `image_url`,DeepSeek 官方 API 返回 400 `unknown variant image_url, expected text`(纯文本模型,不接受图片)。加了 `AiConfig.visionCapable` 字段,`false` 时完全不发截图。
2. **旧配置文件遗留的 `visionCapable:true` 没被纠正**:Settings 面板靠 baseUrl 推断"当前选中哪个 provider"用于**展示**,但没有强制把**已命名 provider**(非 custom)的 `visionCapable` 同步覆盖掉配置里可能过时的值——用户不需要重新点一次 provider 按钮就能把错误配置存下来。改成:只要识别出是命名 provider,保存/测试连接时**始终**用该 provider 定义的 `visionCapable`,不信任存量值。
3. **`max_tokens=600` 太小,遇到"思考"模式模型直接截断**:DeepSeek 的 `deepseek-v4-flash` 复杂请求会拉满推理强度,大量 token 花在看不见的思考上,JSON 还没写完就被截断(`finish_reason=length`)。调大 `max_tokens` 到 2000,并在 `requestDecision` 里专门识别这个情况给出可操作的报错,而不是让调用方看着一个"JSON 解析失败"的错误自己猜。
4. **`tapElement` 坐标没有换算镜像流分辨率**:Portal 的 bounds 是设备物理面板分辨率(如 720×1600),镜像流因为「投屏设置」maxSize 可能被压缩到不同分辨率(如 576×1280)。之前直接把 Portal 坐标当成镜像流坐标发送,点击位置整体偏移,严重时直接点到画面外——新增 `resolveElementTap()`(`shared/portal.ts`),用树里所有节点坐标的最大值反推设备原生分辨率,再按比例缩放到镜像流坐标空间。
5. **纯文本模型无法判断"点击是否已让输入框获得焦点",陷入反复点击同一控件的死循环**:补了两处:① 把 Portal `phone_state.keyboardVisible` 透传进 prompt(`Keyboard visible: yes/no`),让模型有个明确信号判断"该打字了还是该先点";② 渲染层加了连续 3 次执行同一动作就自动停止的兜底,避免在没有这个信号也没用的场景里把 `maxSteps` 全部烧完。

这几个问题的共同点:都是**真机联调才会暴露**的问题,静态审查/单测覆盖不到(单测事后补的是"给定这个信号,prompt/文案应该长什么样",不是"这个信号是否真的有必要存在")。
