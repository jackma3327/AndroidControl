# AndroidControl 开发文档

面向 PC 的 Android 设备管理与群控工作台。基于 Electron + ADB + scrcpy。
本文是开发主文档:讲清**架构、环境、工作流、以及每个模块的具体开发步骤**。

---

## 1. 当前状态总览

| 模块 | 里程碑 | 状态 | 关键代码 |
|---|---|---|---|
| 设备发现与监控 | M0/M1 | ✅ 已建成 | `src/main/device/DeviceManager.ts` |
| 设备信息采集 | M1 | ✅ 已建成 | `src/main/device/deviceInfo.ts` |
| 文件浏览/传输 | M1 | ✅ 已建成 | `src/main/services/files.ts` |
| 应用管理 | M1 | ✅ 已建成 | `src/main/services/apps.ts` |
| 屏幕镜像与操控(单机) | M2 | ✅ 已建成,待真机联调 | `src/main/scrcpy/*`, `src/renderer/scrcpy/player.ts` |
| payload.bin manifest 解析 | Root 前置 | ✅ 已建成 | `src/main/services/payload/*` |
| boot 镜像流水线(引擎+插件) | Root 前置 | ✅ 引擎/插件/下载器已建成 | `src/main/boot/*` |
| 群控网格 + 操作广播 | M3 | ✅ 已建成,待真机联调 | `src/renderer/tabs/GroupTab.tsx`, `src/renderer/scrcpy/{coords,pool}.ts` |
| 批量任务队列 | M3 | ✅ 已建成 | `src/main/services/{TaskQueue,batch}.ts`, `src/renderer/tabs/BatchTasksPanel.tsx` |
| 自动化(录制/回放) | M4 | ✅ 已建成,待真机联调 | `src/shared/macro.ts`, `src/main/services/automation.ts`, `src/renderer/automation/recorder.ts` |
| 自动化(声明式脚本) | M4 | ✅ 已建成,待真机联调 | `src/shared/script.ts`, `src/renderer/tabs/MirrorTab.tsx` |
| 自动化(Termux 一键部署) | M4 | ✅ 框架已建成,待真机联调 | `src/main/services/termux.ts`, `src/renderer/tabs/AdvancedTab.tsx` |
| 自动化(找图找色) | M4 | ✅ 引擎+UI已建成(纯像素,非 OpenCV) | `src/main/vision/*` |
| Root 向导(评估 + 状态机 + 执行) | L4 | ◐ 执行链已接入,待真机 + Magisk/固件源 | `src/main/root/*`, `src/renderer/tabs/AdvancedTab.tsx` |
| 打包/签名/自动更新 | M6 | ◐ 配置/二进制解析/更新骨架已建成,待证书+随包二进制 | `electron-builder.yml`, `src/main/{bin,updater}.ts` |
| 设备农场任务调度台(设备池/模板/手动+定时下发/看板) | M7.1-M7.3 | ✅ 已建成,已真机联调(shell + termuxScript 两条派发路径) | `src/shared/farm.ts`, `src/main/services/farm/*`, `src/renderer/tabs/FarmTab.tsx` |
| Portal 无障碍树读取(读接口,不含动作通道) | M8.1 | ✅ 已建成,已真机联调(`content query`,无需端口转发) | `src/main/services/portal/*` |
| AI agent 接入 UI 树(`tapElement`,树驱动定位) | M8.2 | ◐ 代码+单测已完成,待用户用 DeepSeek 真机实测 | `src/main/services/aiAgent.ts`, `src/renderer/automation/aiAgent.ts`, `src/shared/portal.ts` |
| 设置面板重构(依赖检测/AI 设置/关于 子 Tab)+ AI provider 多选(DeepSeek 默认/OpenAI/自定义)+ 连接测试与模型下拉 | — | ✅ 已建成 | `src/renderer/SettingsModal.tsx`, `src/main/services/aiConfig.ts` |

测试:`vitest` 254 个用例全过;`tsc --noEmit` 全绿;`electron-vite build` 三端打包通过。

文档:开发主文档(本文)+ [自动化使用手册](AUTOMATION.md) + [打包发布手册](PACKAGING.md)。

---

## 2. 技术栈

- **Electron 33** + **electron-vite 2**(构建/HMR) + **electron-builder**(打包,后续接入)
- **React 18 + TypeScript 5**(渲染层,strict 全开)
- **ADB**:直接 spawn `adb` 二进制(无 JS adb 依赖)
- **scrcpy**:复刻客户端协议,**应用内 WebCodecs 解码**(非另起 scrcpy 窗口)
- **Vitest**:纯逻辑单测(解析器/编码器)

---

## 3. 仓库结构

```
src/
├─ shared/                  进程间共享(类型 + IPC 契约,唯一真相源)
│  ├─ types.ts              领域类型 DeviceInfo/ScrcpyControl/Macro/...
│  ├─ macro.ts             宏序列化/校验/回放调度(纯函数,已测)
│  ├─ script.ts            声明式脚本编译为定时事件(纯函数,已测)
│  ├─ farm.ts              设备农场:模板安全审查/参数替换/健康评分/触发计时(纯函数,已测)
│  └─ ipc.ts               IpcChannel 常量 + ControlApi 接口
├─ main/                    主进程(Node 能力)
│  ├─ index.ts             应用生命周期 + 窗口 + 服务装配
│  ├─ ipc.ts               所有 ipcMain.handle 注册
│  ├─ bin.ts               外部二进制解析:env→随包→PATH(纯,已测)
│  ├─ updater.ts           electron-updater 自动更新(打包态 + 守卫)
│  ├─ adb/AdbClient.ts     adb 封装:exec/shell/spawn/listDevices
│  ├─ device/
│  │  ├─ DeviceManager.ts  轮询 adb、热插拔事件、info 缓存
│  │  └─ deviceInfo.ts     单次批量 shell + 分段解析
│  ├─ scrcpy/
│  │  ├─ protocol.ts       纯协议:demuxer + 控制消息字节编码(已测)
│  │  ├─ ScrcpySession.ts  单会话编排:推jar/隧道/spawn/握手/清理
│  │  └─ ScrcpyManager.ts  多会话管理 + 转发渲染进程
│  ├─ services/
│     ├─ files.ts          push/pull/ls
│     ├─ apps.ts           pm list/install/uninstall
│     ├─ TaskQueue.ts      批量任务通用调度器(并发上限/失败隔离,已测)
│     ├─ batch.ts          BatchTaskSpec → 每设备任务的工厂 + 标签(已测)
│     ├─ automation.ts     宏持久化 MacroStore + 文件名净化(已测)
│     ├─ termux.ts         Termux 一键部署编排 + 纯计划/键入编码(已测)
│     ├─ farm/             设备农场调度台(M7):pool/templates/jobs/runs 持久化 + FarmScheduler(复用 TaskQueue/termux,已测)
│     ├─ portal/           Portal 无障碍树读取(M8):content query 剥壳/拍平/线性化(纯函数,已测)+ PortalClient
│     └─ payload/          payload.bin manifest 解析(+ CLI)
│  └─ root/                Root 向导(L4)
│     ├─ profile.ts        DeviceProfiler:锁/分区/A-B(纯 buildRootProfile,已测)
│     ├─ recipes.ts        配方匹配评分 Pixel+小米(纯,已测)
│     ├─ orchestrator.ts   可恢复状态机 + 注入能力原语(mock 全测)
│     ├─ vault.ts          SafetyVault 路径/断点/日志(纯 paths,已测)
│     ├─ plan.ts           只读评估计划 + 风险警告(纯,已测)
│     ├─ fastboot.ts       FastbootService(thin IO)
│     ├─ capabilities.ts   RealRootCapabilities:acquire/verifyRoot/Magisk 装配
│     └─ runner.ts         执行桥:confirm 往返(PendingConfirms 已测)+ 进度
│  ├─ boot/                boot 镜像流水线(10.5)
│  │  ├─ probe.ts          容器魔数探测(纯,已测)
│  │  ├─ verify.ts         SHA-256 + boot 魔数校验(纯,已测)
│  │  ├─ extract.ts        递归 Extractor + 深度护栏(注入插件,已测)
│  │  ├─ plugins.ts        真实插件 zip/gzip(zlib,已测)+ payload(thin IO)
│  │  ├─ unzip.ts          纯 ZIP 读取(zlib inflateRaw,已测)
│  │  ├─ download.ts       断点续传下载器(range 逻辑纯,已测)
│  │  ├─ firmwareIndex.ts  固件源匹配/排序(纯,已测)
│  │  ├─ cache.ts          内容寻址缓存 blobs/<sha>(纯 paths,已测)
│  │  └─ inspect.ts        本地文件检查(boot.inspect IPC)
│  ├─ vision/              找图找色(M4)
│  │  ├─ match.ts          findColor / findTemplate SAD(纯,已测)
│  │  ├─ screencap.ts      raw screencap 解析 + 采集(parse 纯,已测)
│  │  ├─ png.ts            最小 PNG 解码(zlib,已测)
│  │  └─ index.ts          vision.findColor/findImage 服务
│  ├─ bin.ts               外部二进制解析 env→随包→PATH(纯,已测)
│  └─ updater.ts           electron-updater 守卫接线(仅打包态)
├─ preload/index.ts        contextBridge,把 ControlApi 暴露到 window.api
└─ renderer/               渲染层(React,无 Node 权限)
   ├─ App.tsx, main.tsx, styles.css
   ├─ scrcpy/
   │  ├─ player.ts         WebCodecs 解码 → canvas
   │  ├─ coords.ts         群控坐标换算(纯函数,已测)
   │  └─ pool.ts           并发上限批量启动器
   ├─ automation/recorder.ts  Recorder(录制)+ MacroPlayer(定时回放/广播)
   └─ tabs/                Info/Mirror/Files/Apps/Advanced/Group(群控网格)/Farm(设备农场)
```

**分层铁律**:渲染层无任何 Node/adb 直接访问,一切经 `window.api`(preload)→ IPC → 主进程。

---

## 4. 架构与数据流

```
渲染进程(React)
   │  window.api.devices.list()        ← 类型来自 shared/ipc.ts:ControlApi
   ▼  contextBridge
preload(ipcRenderer.invoke / on)
   │  IpcChannel.* 常量
   ▼
主进程 ipc.ts(ipcMain.handle) ──► AdbClient / DeviceManager / ScrcpyManager / services
   │                                        │ spawn / execFile
   ▼  webContents.send(事件)                ▼
渲染进程订阅(onChanged / onPacket)      adb / scrcpy-server / 设备
```

两类通道:
- **请求-响应**:`ipcMain.handle` ↔ `ipcRenderer.invoke`(列设备、取信息、装应用…)
- **事件推送**:主进程 `webContents.send` → 渲染 `ipcRenderer.on`(设备变化、视频包、会话关闭)

---

## 5. 开发环境准备

### 必备
1. **Node ≥ 18**、npm
2. **Android platform-tools**(提供 `adb`),确保 `adb` 在 PATH;或设 `ANDROIDCONTROL_ADB=/abs/path/adb`
3. 一台开了 **USB 调试** 的安卓机(或模拟器)用于真机功能

### 镜像功能额外需要 scrcpy-server
镜像复刻了 scrcpy 协议,需提供与版本**严格匹配**的 server 二进制:
```bash
export SCRCPY_SERVER_JAR=/path/to/scrcpy-server      # scrcpy release 里的 scrcpy-server 文件
export SCRCPY_SERVER_VERSION=2.4                      # 必须与该文件版本一致
```

### 安装与启动
```bash
npm install
npm run dev          # 启动 Electron + HMR
```

---

## 6. 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发模式启动(主/预载/渲染 HMR) |
| `npm run build` | 三端生产打包到 `out/` |
| `npm test` | 跑 vitest 全部用例 |
| `npm run test:watch` | 监听模式测试 |
| `npm run typecheck` | `tsc --noEmit` 全量类型检查 |
| `npm run inspect-payload -- <payload.bin>` | CLI 检查 payload 全量/增量与分区 |

---

## 7. 开发工作流(每个改动都走这条线)

1. **从 main 切分支**:`git checkout -b feat/<模块>-<简述>`
2. **写代码**:遵循第 8、9 节规范与"端到端配方"
3. **本地三连验证**(提交前必过):
   ```bash
   npm run typecheck && npm test && npm run build
   ```
4. **提交**:语义化提交信息,作用域用模块名
   - `feat(scrcpy): 增加 H.265 解码支持`
   - `fix(device): 修正小米 df 列偏移`
5. **PR**:描述动机 + 验证方式(贴 test/typecheck 结果);涉及真机的功能注明已在哪些机型验证
6. **合并后删分支**

> 提交/推送只在被明确要求时进行;默认先在本地分支完成并自测。

---

## 8. 编码规范

- **TypeScript strict 全开**,且 `noUnusedLocals/Params`、`noUncheckedIndexedAccess`、`verbatimModuleSyntax` 均开启:
  - 仅类型的导入必须用 `import type { X }`
  - 相对导入带 `.js` 后缀(Bundler 解析约定)
  - 数组下标访问结果是 `T | undefined`,需判空(见解析器里的 `?.`)
- **"纯解析/编码"与"IO 编排"分离**:
  - 协议/解析逻辑(`protocol.ts`、`deviceInfo.ts` 的 parse*、`payload/manifest.ts`)写成**纯函数并单测**
  - socket/进程/文件等副作用放在 Session/Manager/Service,不混进纯逻辑
- **IPC 契约是唯一真相源**:任何跨进程数据先在 `shared/types.ts` 定义,再在 `shared/ipc.ts` 的 `ControlApi` 暴露;main 与 preload 都 import 同一接口,编译期保证两端一致
- **错误处理**:adb 非零退出返回结构化 `{stdout,stderr,code}` 而非抛错;只有"找不到 adb"等致命情况抛专用错误类
- **注释写"为什么"**,不复述代码;中文/英文跟随所在文件既有风格

---

## 9. 端到端加一个功能(标准配方)

以"新增一个对设备的操作"为例,**按顺序改 5-6 处**:

1. `src/shared/types.ts`：定义入参/返回类型
2. `src/shared/ipc.ts`：
   - `IpcChannel` 加通道常量
   - `ControlApi` 加方法签名
3. `src/main/services/<x>.ts`：实现纯逻辑(parse* 单独导出测) + adb 调用
4. `src/main/ipc.ts`：`ipcMain.handle(IpcChannel.X, ...)` 注册
5. `src/preload/index.ts`：在 `api` 对象里桥接 `ipcRenderer.invoke`
6. `src/renderer/tabs/<X>Tab.tsx`：调用 `window.api.x.y()` 渲染

事件型(主动推送)额外:`webContents.send` + preload 里 `onXxx` 订阅返回 unsubscribe。

> 参考已落地的完整范例:scrcpy 控制链路贯穿了上述全部 6 处。

---

## 10. 各模块开发步骤

### 10.1 屏幕镜像 真机联调(M2 收尾)
镜像协议层已字节级测过,联调聚焦时序与解码:
1. 配好 `SCRCPY_SERVER_JAR/VERSION`,真机插上 `adb devices` 确认 `device`
2. `npm run dev` → 选设备 → 「镜像」→「开始镜像」
3. 排查点:
   - 握手卡住 → 看主进程日志 `[scrcpy-server ...]`;多为版本不匹配
   - 黑屏但有包 → `player.ts` 的 codec 串/Annex-B 处理;打印 config 包首字节
   - 触摸错位 → `MirrorTab` 坐标换算用的是 `meta.width/height` 与 canvas rect
4. 验证:点击/滑动/返回/主屏/多任务

### 10.2 群控网格 + 操作广播(M3)
`ScrcpyManager` 已支持多会话。**已落地**(`GroupTab.tsx` + `scrcpy/{coords,pool}.ts`):
1. ✅ **多路视图**:`GroupTab` 网格组件,每路一个 canvas + player,按 sessionId 路由 `onPacket`;会话掉线自动标红并改选主控
2. ✅ **会话批量启动**:`runPool()` 并发上限(默认 3 路,见 `START_CONCURRENCY`),单设备失败隔离不影响其余
3. ✅ **主控源**:任一在线设备可设为主控,仅主控 canvas 接收指针输入
4. ✅ **广播**:`remapControl(msg, targetMeta)` 按各机 `meta.width/height` 归一化换算后 fan-out 到所有会话(纯函数,见 `coords.test.ts`)
6. ✅ **测试**:坐标换算纯函数单测(中心→中心、越界 clamp、退化尺寸、key/back 透传)

5. ✅ **任务队列**:`TaskQueue`(`services/TaskQueue.ts`)通用调度器 + `buildBatch`(`services/batch.ts`)把 `BatchTaskSpec`(install/uninstall/push/shell)展开成每设备一条任务;固定并发上限、单设备失败隔离、`changed` 事件推送进度。UI 见 `BatchTasksPanel.tsx`(群控空闲页),纯逻辑测试见 `TaskQueue.test.ts`(并发上限/失败隔离/取消/清理/换算标签)。

> M3 已完成。**待真机联调**:多路镜像时序与广播坐标精度、批量任务在多机并发下的稳定性。

### 10.3 自动化(M4)
1. ✅ **录制**:`MirrorTab` 在 `emit()` 处把发往设备的 `ScrcpyControl` 旁路喂给 `Recorder`(`renderer/automation/recorder.ts`),记录为 `{t, ScrcpyControl}` 序列,`t` 为相对录制起点的毫秒偏移
2. ✅ **回放**:`MacroPlayer.play()` 用纯函数 `buildSchedule()`(`shared/macro.ts`)把绝对偏移转成步间延时,按时间轴重发;每步对每个目标会话 `remapControl()` 归一化换算——单机回放在 `MirrorTab`,**群控下对所有在线设备同时回放**在 `GroupTab`(「群体回放」)
3. ✅ **持久化**:`MacroStore`(`main/services/automation.ts`)把宏存为 `userData/macros/<name>.json`,文件名经 `macroFileName()` 净化(防路径穿越);列表/读取/保存/删除经 IPC `automation:*`
4. ✅ **格式与校验**:`serializeMacro`/`parseMacro`/`assertMacro`(纯函数,损坏文件抛错且列表时跳过)
5. ✅ **测试**:序列化/反序列化往返、版本/控制类型/时间戳校验、时间轴调度(步间延时、乱序排序、负值 clamp)、`summarize` 时长统计、`MacroStore` tmpdir 读写与文件名净化(见 `shared/macro.test.ts`、`main/services/automation.test.ts`)

6. ✅ **声明式脚本**:`compileScript()`(`shared/script.ts`,纯函数)把 `tap/swipe/key/back/sleep` 步骤**下降**成同一套定时 `MacroEvent`——swipe 按 ~60Hz 线性插值成 down+move…+up,tap 含按压间隔,sleep 推进虚拟时钟;`scriptToMacro()` 包装成可回放/可保存的宏,复用 `MacroPlayer` 与 `MacroStore`。UI 在 `MirrorTab` 的「脚本」面板:编辑 JSON →「运行」(当前设备)或「编译保存为宏」(进库后可群体回放)。`parseScript`/`assertScript` 校验未知 op/缺字段。测试见 `shared/script.test.ts`(tap 时序、swipe 插值端点/单调时间轴、sleep 推进、key/back 映射、校验)

> M4 录制/回放/声明式脚本已完成。**待真机联调**:回放时序精度、群控广播坐标精度。**未实现**:
> - **脚本引擎(沙箱版)**:Worker 内 JS 沙箱,暴露 `tap/swipe/sleep/findImage` 命令式 API(当前为声明式 JSON,无循环/条件)

#### 找图找色(`vision/*`) — ✅ 已建成(纯像素,非 OpenCV)
对设备当前屏幕做纯像素匹配,**不引入 OpenCV**(精确/近似匹配已能满足脚本点按;尺度/旋转不变性留作 OpenCV/wasm 加速):
- **采集**:`screencap`(原始非 `-p`),`parseScreencap`(纯)按尺寸探测 12/16 字节头,得 RGBA 缓冲,**省去 PNG 解码**。
- **找色**:`findColor`(纯)按逐通道容差扫描首个命中像素。
- **找图**:`findTemplate`(纯)SAD 相似度滑窗,返回最佳位置 + 分数,低于阈值返回 null;模板 PNG 由 `decodePng`(纯,zlib + 反过滤,支持 8 位 RGB/RGBA)解码。
- 匹配在主进程完成(帧大,不传渲染层),`vision.findColor/findImage` IPC 仅回传坐标;UI 见 `AdvancedTab` 的「找图找色」面板。
- **测试**:`match.test.ts`(找色容差/缺失、模板精确命中/阈值拒绝/越界)、`screencap.test.ts`(12/16 头)、`png.test.ts`(构造 PNG 往返)。

#### Termux 一键部署(`services/termux.ts`)
把"装 Termux → 在其中跑脚本"做成单设备六步流水线(install → push → chmod → launch → wait → inject),**免 root**:

- **为何这么设计**:复杂命令全写进脚本文件 `push` 到 `/data/local/tmp/`(该目录 `0771`,其他 uid 可遍历;`chmod 644` 后 Termux 可读),终端里只用 `input text` **键入一行** `bash <path>` + `keyevent 66`,绕开 `input text` 的空格/特殊字符地狱(空格→`%s`,见 `toInputText`)。启动用 `monkey ... LAUNCHER`(不依赖 activity 类名)。
- **已知脆弱点**:首启 Termux 会联网装 bootstrap,**就绪时刻 adb 无法可靠探测**,故 `wait` 步为定时估计(默认 40s,UI 可调);命令丢失就加大等待重试。
- **APK 来源**:必须 F-Droid/GitHub 版(Play 版停更且签名不兼容);当前由用户在 UI 填本地 APK 绝对路径。
- **命令是占位**:UI 脚本框默认模板提示填入 openclaw 的确切安装命令——`openclaw` 具体命令需由使用者提供。
- **后续(root 路径)**:可直接写 `~/.termux/termux.properties`(`allow-external-apps=true`)并用 `RUN_COMMAND` intent,做到确定性、无首启竞态的执行。
- **测试**:计划顺序/标签、包名默认与覆盖、`monkey` 启动串、`bash` 注入行、`%s` 空格编码、脚本换行规范化(见 `services/termux.test.ts`);执行器的 adb/fs 副作用待真机冒烟。

### 10.4 Root 向导(L4) — ◐ 评估只读 + 状态机已建成

代码在 `src/main/root/*`,按"配方引擎 + 可恢复状态机 + SafetyVault"落地:

1. ✅ **DeviceProfiler**(`profile.ts`):`buildRootProfile()`(纯)从 getprop + init_boot 探测得出 `bootloaderLocked`/`slotSuffix`/`hasInitBoot` 与目标 `bootPartition`(init_boot vs boot);`collectRootProfile()` 负责 adb 往返。测见 `profile.test.ts`。
2. ✅ **RecipeEngine**(`recipes.ts`):`scoreRecipe`/`matchRecipe`(纯)按特异性评分(精确 codename > 品牌级),present criterion 不符即判 0;内置 Pixel + 小米配方。测见 `recipes.test.ts`(优先级、不区分大小写、disqualify)。
3. ✅ **状态机**(`orchestrator.ts`):`runRoot()` 走 PREFLIGHT→UNLOCK→ACQUIRE→PATCH→BACKUP→FLASH→VERIFY,破坏性阶段 `confirm` 门控、失败进 RECOVER(刷回原始 boot)、`completed[]` 断点续跑;所有副作用经注入的 `RootCapabilities`/`RootVault`。测见 `orchestrator.test.ts`(成功/跳过解锁/取消门控/无配方失败/刷写失败回滚/断点恢复,全用 mock)。
4. ◐ **能力原语 + 执行链**:`FastbootService`(getvar/flash/unlock/reboot)+ `createRootCapabilities`(`capabilities.ts`)装配真实能力:`acquireStockBoot` 串起 firmwareIndex→`download`→`extract`→`verify`→`cache`;`verifyRoot` 走 `su -c id`;`RootRunner`(`runner.ts`)把状态机的 `confirm`/`onProgress` 桥到 IPC——破坏性阶段在 UI 弹窗逐步确认(`PendingConfirms` 已测),进度实时回传,`AdvancedTab` 提供「执行 Root(高风险)」按钮。**诚实限制**:`BUILTIN_FIRMWARE` 为空、`MagiskService.patchBoot` 未做主机端自动修补(抛出指引用设备 Magisk App),故 stock 机上流程会在「获取镜像/修补」阶段**安全中止,不会刷写**;真机端到端待 Magisk + 固件源接入。
5. ✅ **SafetyVault**(`vault.ts`):`vault/<serial>/<ts>/` 存原始/补丁 boot + `state.json` 断点 + 日志;`safeSegment` 防路径穿越。测见 `vault.test.ts`。
6. ✅ **强约束 + 评估 UI**:`buildRootPlan()`(`plan.ts`,纯)汇总配方/阶段清单/风险警告;`AdvancedTab` 的 Root 向导面板**只读**展示机型/分区/锁状态 + 分阶段计划 + 配方要点。禁止自动 `flashing lock`(状态机里无此动作)。测见 `plan.test.ts`。

> **现状**:评估 + 状态机 + 执行桥已接入并可从 UI 触发(分阶段确认 + 进度 + 回滚)。**剩余**:主机端 Magisk 自动修补(magiskboot)、填充固件源数据、真机端到端验证。

### 10.5 boot 镜像获取流水线(Root 前置) — ◐ 引擎+检查已建成

代码在 `src/main/boot/*`,纯核心全测;真正 IO 的插件/下载器待接。已落地:

1. ✅ **容器探测**(`probe.ts`):`detectContainer()`(纯)按魔数识别 zip/payload(CrAU)/gzip/xz/lz4/tar(偏移 257 `ustar`)/sparse/bootimg(`ANDROID!`)。测见 `probe.test.ts`。
2. ✅ **递归 Extractor + 真实插件**(`extract.ts`/`plugins.ts`/`unzip.ts`):`extractBootImages()` 探测→选插件 `expand`→递归,带**深度护栏**(防 zip 炸弹)、按基名命中 `boot`/`init_boot`;`ExtractNode` 支持文件背书(head + 惰性 `read()`)以免大文件入内存。真实插件:**zip**(纯 `unzip.ts`,node `zlib.inflateRaw`,支持 store/deflate)、**gzip**(`zlib.gunzip`)均已测;**payload**(`payload-dumper-go -p boot,init_boot`)为 thin IO。测见 `extract.test.ts`(内存假插件:zip→payload→boot、深度上限、未知叶忽略)、`plugins.test.ts`(构造真 zip 读取 store/deflate、gzip 往返)。
3. ✅ **校验**(`verify.ts`):`verifyImage()`(纯)SHA-256 + boot 魔数;`sha256Hex`。测见 `verify.test.ts`。
4. ✅ **固件索引**(`firmwareIndex.ts`):`matchFirmware()`(纯)按 codename 过滤、精确 fingerprint 优先、官方源(Google)排前。测见 `firmwareIndex.test.ts`。
5. ✅ **断点续传下载器**(`download.ts`):`rangeHeader()`(纯,已测)按已下字节算 Range;`downloadWithResume` 处理 206/200、追加写。
6. ✅ **内容寻址缓存**(`cache.ts`):`blobPath()`(纯)`cache/blobs/<sha[0:2]>/<sha>`;`ContentCache` 去重存取(JSON 级,sqlite 索引为后续可选)。测见 `cache.test.ts`。
7. ✅ **本地检查 UI**:`boot.inspect` IPC + `AdvancedTab` 的「Boot 镜像检查」面板(类型/是否 boot/大小/SHA-256)。

**待补**:随包 `payload-dumper-go` 二进制、lz4/tar 插件、固件源数据填充。

### 10.6 打包 / 签名 / 自动更新(M6) — ◐ 骨架已建成

详见 [PACKAGING.md](PACKAGING.md)。已落地:

1. ✅ **electron-builder**:`electron-builder.yml`(Win NSIS + macOS dmg)+ `npm run pack/dist/dist:win/dist:mac` 脚本。
2. ✅ **二进制随包解析**:`src/main/bin.ts` 的 `resolveBinary()`(纯,已测)优先级 **env 覆盖 → `resources/bin/<platform>` → PATH**;`resolveAdbPath`/`resolveFastbootPath`/`resolveServerJar` 统一走此逻辑;`extraResources` 把 `resources/bin/${os}` 装进包内 `bin/`。二进制本身不入库(`.gitignore`),由发布流程放置。
3. ✅ **自动更新**:`src/main/updater.ts` 仅打包态运行、动态加载 electron-updater、失败静默;feed 配在 yml `publish`。
4. ◐ **签名/公证**:hardened runtime + `build/entitlements.mac.plist` 已备;证书/公证账号为环境变量驱动(见 PACKAGING.md §4),**待提供证书**。
5. ⬜ 随包 `payload-dumper-go` 等待 10.5 流水线落地后纳入。

---

## 11. 测试策略

- **纯逻辑必测**(已建立基线):demuxer 分包、控制消息字节级、getprop/df/battery 解析、pm/ls 解析、payload 全量/增量
- **设备相关**:Mock `AdbClient`(注入 stdout/stderr/code)测 Service;真机仅用于端到端冒烟
- **状态机**(Root):Mock 能力原语,覆盖每个 phase 的成功/失败/回滚/断点续跑
- 提交前必跑:`npm run typecheck && npm test && npm run build`

---

## 12. 发布流程(规划)

1. 版本号 bump + CHANGELOG
2. `typecheck + test + build` 全过
3. `electron-builder` 产 Win/macOS 包 → 签名/公证
4. 真机冒烟(至少 1 Pixel + 1 小米):监控/文件/装机/镜像
5. 发布 + 自动更新通道推送

---

## 13. 风险与合规

- **Root/刷机**:可变砖、清数据、失保;向导必须事前风险确认,内置救砖指引,绝不自动锁回 Bootloader
- **群控+自动化**:防黑灰产滥用,商业化需使用条款
- **签名预算**:Win/macOS 证书与公证流程提前安排
- **OEM 差异**:dumpsys/安装弹窗/解锁机制各异,用配方/适配层隔离

---

## 14. 参考

- **自动化使用手册**(录制/回放、声明式脚本、Termux 一键部署的原理与使用步骤):[AUTOMATION.md](AUTOMATION.md)
- 设计细节:Root 向导分阶段、boot 镜像策略链等见对话设计稿(后续可拆为 `docs/ROOT_WIZARD.md`、`docs/BOOT_IMAGE.md`)
- scrcpy 协议:`src/main/scrcpy/protocol.ts` 顶部注释
- payload 格式:`src/main/services/payload/manifest.ts` 顶部注释
```
