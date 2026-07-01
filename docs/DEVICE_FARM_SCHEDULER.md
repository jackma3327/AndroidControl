# 设备农场任务调度台 设计方案(M7)

面向**自有/授权登记设备**的批量任务调度中枢:把已建成的「批量任务队列」「Termux 一键部署」「Hermes AI agent」三条能力,组合成「设备池 → 任务模板 → 排期下发 → 执行看板」的统一工作台,支撑测试外包、RPA 自动化外包、合规数据采集、边缘 AI agent 任务分发等正经变现路径。

> **实现状态(2026-07-01)**:M7.1~M7.3 已落地(设备池/模板库/守卫审查/手动+定时下发/执行看板),入口在侧栏「🚜 设备农场」。与本文最初设计的一处取舍:**触发器只做了 `interval`(每 N 分钟),没有实现完整 cron 语法**——评估后 cron 的日历语义(day-of-week/day-of-month 的 OR 关系等)边际收益不值这份复杂度,`interval` 已覆盖"每隔固定时间跑一次"这个最常见的需求;真需要"每天 3 点"这类日历触发时再补。M7.4(外部接单平台 API)按原计划**未做**,等有实际对接目标再评估。代码位置见 [DEVELOPMENT.md](DEVELOPMENT.md) 模块状态表。
>
> **真机联调(2026-07-01,设备 CMA-AN00 / Android 11)已通过**:shell 模板(`FarmScheduler` → `TaskQueue` → `adb shell`)与 termuxScript 模板(`FarmScheduler` → `runTermuxScript` → 推送/chmod/唤起 Termux/键入)均已在真机验证,后者用截图确认了 Termux 内 Hermes agent 收到并执行了下发脚本、输出与预期一致。设备池注册、模板守卫、任务下发、run/job 持久化全链路打通。

---

## 0. 目标与边界

### 0.1 目标

- 把「几十台自购设备」从"一台台点"升级成"按组下发、按计划触发、按看板追踪"。
- 复用而非重造:执行链直接用现有的 `TaskQueue`(install/push/uninstall/shell)、`termux.ts`(脚本执行/Hermes 部署),调度台只新增"选谁、跑什么、什么时候跑、跑得怎么样"这一层。
- 面向的正经场景:
  | 场景 | 说明 |
  |---|---|
  | 设备众测/兼容性测试 | 对外接单跑自动化测试,按设备/时长结算 |
  | RPA / 自动化外包 | 用 Termux + Hermes agent 跑客户委托的批处理任务 |
  | 合规数据采集 | 仅公开、不侵权的数据源,分布式请求节点 |
  | 边缘 AI agent 任务分发 | 给设备群下发 Hermes agent 任务并统一收集结果 |

### 0.2 明确排除(设计层面强制,不只是文档提醒)

- **禁止接入未登记/未取得 adb 授权的设备**:设备池只能添加当前 `adb devices` 状态为 `device` 且经用户手动"添加到农场"的机器,不做扫描/批量拉入。
- **禁止的任务模板类目**:加密货币挖矿类二进制、点击农场/刷量/养号/薅羊毛脚本、IP/带宽代理出租、任何绕过第三方平台 ToS 的自动化。
- 任务模板保存前经 `farm/guard.ts` 做**高风险关键词/特征审查**(见 §5),命中则拒绝保存,而非仅靠用户自觉——这是本设计与"通用任务调度器"的关键差异。

---

## 1. 架构总览

```
渲染进程 FarmTab.tsx
   │  window.api.farm.*
   ▼
主进程 ipc.ts (farm:* 通道)
   │
   ▼
main/services/farm/
   ├─ pool.ts        设备池:分组/标签/健康快照
   ├─ templates.ts   任务模板库(内置 + 自定义)
   ├─ guard.ts        高风险模式审查(纯函数)
   ├─ cron.ts         cron 表达式解析 + nextRun(纯函数)
   ├─ scheduler.ts    FarmScheduler:到点展开任务、提交执行
   └─ jobs.ts         FarmJob/FarmRun 持久化(JSON,风格同 MacroStore)
        │
        ├─► services/TaskQueue.ts + services/batch.ts   (shell/install/push/uninstall)
        └─► services/termux.ts                          (termux 脚本 / Hermes agent 任务)
```

**不新增执行通道**——`FarmScheduler` 只是把 `FarmJob` 在到点时"翻译"成已有的 `BatchTaskSpec` 或 `TermuxRunSpec`,再喂给现有队列/服务。这样批量任务的并发上限、失败隔离、进度推送全部免费复用,新代码只负责"选设备 + 定时 + 记录"。

---

## 2. 数据模型(`shared/types.ts` 新增)

```ts
// --- 设备池 ---------------------------------------------------------------

/** 农场登记的一台设备;仅记录标签/备注,在线状态仍从 DeviceManager 实时读。 */
export interface FarmDevice {
  serial: string;
  tags: string[];        // 如 ["rpa", "test-pool-a"]
  note?: string;
  addedAt: number;
}

// --- 任务模板 ---------------------------------------------------------------

export type FarmTemplateKind =
  | "shell"          // 走 BatchTaskSpec(kind: "shell")
  | "termuxScript"   // 走 TermuxRunSpec
  | "hermesTask"     // termuxScript 的特化:body 是喂给 hermes agent 的任务描述
  | "batchInstall"   // 走 BatchTaskSpec(kind: "install")
  | "batchPush";     // 走 BatchTaskSpec(kind: "push")

/** 任务模板:body 中可含 {{变量}} 占位符,下发时由 FarmJob.params 填充。 */
export interface FarmTemplate {
  id: string;
  name: string;
  kind: FarmTemplateKind;
  body: string;
  /** kind=batchPush 时需要的目标目录等附加字段。 */
  remoteDir?: string;
  createdAt: number;
}

// --- 排期任务 ---------------------------------------------------------------

// 实现只落地了 manual/interval 两种(见文首「实现状态」);cron 语法留空,
// 需要日历触发(如"每天 3 点")时再加 `{ kind: "cron"; expr: string }`。
export type FarmTrigger = { kind: "manual" } | { kind: "interval"; everyMs: number };

export interface FarmJob {
  id: string;
  name: string;
  templateId: string;
  params: Record<string, string>;
  /** 命中任一标签的在线设备参与本次下发。 */
  deviceTags: string[];
  trigger: FarmTrigger;
  concurrency: number;
  enabled: boolean;
  createdAt: number;
  lastRunAt?: number;
  nextRunAt?: number;
}

// --- 执行记录 ---------------------------------------------------------------

export type FarmRunStatus = "pending" | "running" | "success" | "partial" | "error" | "canceled";

export interface FarmRun {
  id: string;
  jobId: string;
  status: FarmRunStatus;
  startedAt: number;
  finishedAt?: number;
  /** 每设备一条,复用 BatchTask 的状态语义,直接来自 TaskQueue/termux 的结果。 */
  tasks: BatchTask[];
}
```

---

## 3. 设备池(`farm/pool.ts`)

- **登记**:用户在「设备池」面板从当前在线设备里勾选「加入农场」,写入 `FarmDevice`(序列号 + 标签 + 备注),持久化到 `userData/farm/devices.json`。
- **在线状态不冗余存储**:健康快照(在线/电量/存储/温度)每次查看时从 `DeviceManager` 现有缓存 + `deviceInfo.ts` 按需拉取,`FarmDevice` 只存"这台机归哪个农场组"这类静态信息,避免和真实设备状态打架。
- **健康评分(纯函数,已测思路同 `coords.ts`)**:

  ```ts
  function healthScore(info: DeviceInfo): "ok" | "warn" | "bad" {
    if ((info.battery?.level ?? 100) < 15) return "warn";
    if ((info.storage?.freeBytes ?? Infinity) < 500 * 1024 * 1024) return "warn";
    if ((info.battery?.temperatureC ?? 0) > 45) return "bad";
    return "ok";
  }
  ```

  调度器下发前会跳过 `bad` 设备并在 `FarmRun` 里记一条 `skipped` 说明,而不是让任务在半死设备上超时。

---

## 4. 任务模板库(`farm/templates.ts`)

- 内置模板直接复用现有生成器,避免重复写脚本:
  | 内置模板 | 复用 | kind |
  |---|---|---|
  | Hermes Agent 安装 | `buildHermesInstallScript()`(`termuxInstallers.ts`) | `termuxScript` |
  | Hermes DeepSeek 配置 | `buildHermesDeepSeekConfigScript()` | `termuxScript` |
  | 批量装包 | 现有 `BatchTaskSpec(kind:"install")` | `batchInstall` |
  | 批量执行 shell | 现有 `BatchTaskSpec(kind:"shell")` | `shell` |
- 自定义模板:用户在面板里粘贴脚本正文,保存前统一过 `guard.ts` 审查(见 §5),通过后连同 `{{变量}}` 一起存 `userData/farm/templates/<id>.json`。
- 变量替换是纯字符串替换(`body.replace(/\{\{(\w+)\}\}/g, ...)`),不引入模板引擎依赖,和仓库现有"少依赖"风格一致。

---

## 5. 高风险模式审查(`farm/guard.ts`,纯函数,需单测)

保存模板 / 下发任务前的最后一道拦截,命中即拒绝并给出原因,不静默放行:

```ts
const DENY_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /xmrig|cpuminer|nheqminer|\bminerd\b/i, reason: "疑似加密货币挖矿程序" },
  { pattern: /click ?farm|批量点击|养号|刷单|刷量/i, reason: "疑似点击农场/刷量脚本" },
  { pattern: /honeygain|proxyrack|带宽出租|IP代理出租/i, reason: "疑似带宽/IP 代理出租" },
];

export function guardTemplateBody(body: string): { ok: true } | { ok: false; reason: string } {
  for (const { pattern, reason } of DENY_PATTERNS) {
    if (pattern.test(body)) return { ok: false, reason };
  }
  return { ok: true };
}
```

> 这是**关键词层面的兜底**,不是万能防线——它拦不住精心混淆的脚本。真正的边界是产品定位(农场只面向自有设备的正经外包/自动化场景)与 §0.2 的模板类目限制,`guard.ts` 只是把明显违规的一类"点保存就报错"挡在门口。

---

## 6. 调度器(`farm/scheduler.ts`)

### 6.1 触发方式

- **manual**:面板点「立即执行」,直接调 `scheduler.run(job)`。
- **cron / interval**:主进程一个 `setInterval(tick, 60_000)`,`tick()` 遍历 `enabled` 的 job,用 `cron.ts` 的纯函数 `nextRunAfter(expr, now)` 判断是否到点,到点才 `run()`。60s 粒度足够(农场任务不追求秒级),避免引入外部 cron 依赖。

### 6.2 `run(job)` 步骤

1. 按 `job.deviceTags` 从设备池筛出**标签命中且当前在线**的设备;`healthScore === "bad"` 的记为跳过。
2. 取模板,`params` 替换 `{{变量}}` 得到最终 `body`。
3. 按 `template.kind` 分派:
   - `shell` / `batchInstall` / `batchPush` → 组装成 `BatchTaskSpec`,`TaskQueue.enqueue()`。
   - `termuxScript` / `hermesTask` → 对筛出的每台设备并发上限内调用 `window.api.termux.run({ serial, script: body })`(复用现成的免 root 注入管道)。
4. 新建一条 `FarmRun`(status: `running`),把①②③产生的每设备结果映射成 `BatchTask[]` 挂进去,实时通过 `farm:run-changed` 事件推给渲染层。
5. 全部设备完成后按结果计算最终状态:全成功 → `success`;全失败 → `error`;混合 → `partial`。落盘到 `userData/farm/runs/<id>.json`,更新 `job.lastRunAt` / `nextRunAt`。

### 6.3 与现有 `TaskQueue` 的关系

`TaskQueue` 本身已经是"通用、IO 无关"的调度器(见 [TaskQueue.ts](../src/main/services/TaskQueue.ts) 的设计注释)。`FarmScheduler` 不重写并发/失败隔离逻辑,只在更上层决定"这次该提交哪些 `QueueItem`",两者是组合关系而非替代关系。

---

## 7. IPC 与文件改动清单

按 [DEVELOPMENT.md §9](DEVELOPMENT.md) 的标准配方,新增能力要改这几处:

1. `src/shared/types.ts`:加 §2 的全部类型。
2. `src/shared/ipc.ts`:
   - `IpcChannel` 新增 `FarmDevicesList/Add/Remove`、`FarmTemplatesList/Save/Delete`、`FarmJobsList/Save/Delete/RunNow`、`FarmRunsList` 等通道。
   - `ControlApi.farm` 新增对应方法签名 + `onRunChanged` 事件订阅。
3. `src/main/services/farm/{pool,templates,guard,cron,scheduler,jobs}.ts`:实现,纯逻辑部分(`healthScore`、`guardTemplateBody`、`nextRunAfter`)独立导出并写 `*.test.ts`。
4. `src/main/ipc.ts`:注册上述 `ipcMain.handle`,`scheduler` 的 `run-changed` 事件用 `webContents.send` 推送。
5. `src/preload/index.ts`:桥接 `api.farm.*`。
6. `src/renderer/tabs/FarmTab.tsx`:新标签页,UI 见 §8。

---

## 8. UI 设计(`FarmTab.tsx`)

风格延续 `GroupTab.tsx` + `BatchTasksPanel.tsx`(分区 panel、`toolbar`/`seg`/`notice` 既有 class),分四个区块:

```
┌ 设备池 ──────────────────────────────────────────────┐
│ [+ 从在线设备添加]  标签筛选: [rpa] [test-pool-a]      │
│ ☐ Pixel 7 · rpa,test-pool-a · 电量 82% ok  [移除]      │
│ ☐ Mi 11   · rpa            · 电量 12% warn [移除]      │
└──────────────────────────────────────────────────────┘
┌ 任务模板库 ──────────────────────────────────────────┐
│ [Hermes Agent 安装] [Hermes DeepSeek 配置] [+ 新建]    │
│ 名称/kind/变量列表/[编辑][删除]                         │
└──────────────────────────────────────────────────────┘
┌ 排期任务 ────────────────────────────────────────────┐
│ 名称 | 模板 | 设备标签 | 触发方式 | 下次运行 | 状态       │
│ 每日巡检 | shell:df | rpa | cron 0 3 * * * | 03:00 | 开  │
│ [立即执行] [启用/暂停] [编辑] [删除]  [+ 新建任务]        │
└──────────────────────────────────────────────────────┘
┌ 执行看板 ────────────────────────────────────────────┐
│ 时间线:2026-07-01 03:00 每日巡检 · 12/12 成功            │
│ 展开 → 每设备状态/耗时/失败原因(同 BatchTasksPanel 行样式)│
│ [导出 CSV]                                             │
└──────────────────────────────────────────────────────┘
```

- 新建任务/模板时,`guard.ts` 校验失败在表单上方红色 `notice error` 提示拒绝原因(与现有 `TermuxTab`/`MirrorTab` 的错误提示风格一致)。
- 「导出 CSV」用于客户对账/审计留痕,不是产品化重点,先给最简单的按 run 导出。

---

## 9. 里程碑(M7)

| 阶段 | 内容 | 依赖 | 状态 |
|---|---|---|---|
| M7.1 | 设备池 + 模板库 + 手动下发(复用 `TaskQueue`/`termux.ts`) | 无新依赖 | ✅ 已完成 |
| M7.2 | `FarmScheduler` 定时触发(`interval`,非完整 cron)+ 执行看板 | M7.1 | ✅ 已完成(范围收窄,见文首说明) |
| M7.3 | `guard.ts` 高风险审查 + run 记录(执行看板即审计视图) | M7.1 | ✅ 已完成(CSV 导出未做) |
| M7.4(可选) | 面向外部接单平台的只读 API/CLI(供对接测试众包/RPA 外包平台上报设备可用量) | M7.2 | ⏸ 未做,无实际对接目标前不启动 |

M7.1~M7.3 是本方案的核心交付,均为进程内功能,不涉及外部服务;M7.4 属于"业务对接"性质,视是否真的要接第三方接单平台再评估,不在本期强制。

---

## 10. 速查

| 能力 | 位置 | 复用的现有能力 |
|---|---|---|
| 设备池/标签 | `main/services/farm/pool.ts` + `FarmTab` 设备池区块 | `DeviceManager` 在线状态、`deviceInfo.ts` 健康信息 |
| 任务模板 | `main/services/farm/templates.ts` | `BatchTaskSpec`、`termux.run` |
| 高风险审查 | `shared/farm.ts`(`guardTemplateBody`) | 无(新写,纯函数,渲染层/主进程共用) |
| 定时触发 | `shared/farm.ts`(`computeNextRunAt`/`isDue`) + `main/services/farm/scheduler.ts` | `TaskQueue`、`termux.run` |
| 执行看板 | `FarmTab` 执行看板区块 | `BatchTask` 状态展示样式 |
