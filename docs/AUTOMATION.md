# 自动化使用手册(M4)

面向使用者的功能说明:**录制/回放**、**声明式脚本**、**Termux 一键部署**。
讲清每个能力的**原理**(为什么这么设计)与**使用步骤**(怎么用、怎么排错)。

开发视角的架构/契约见 [DEVELOPMENT.md](DEVELOPMENT.md);本文只关注"怎么把活干成"。

---

## 0. 前置条件

| 需求 | 说明 |
|---|---|
| `adb` 可用 | 在 PATH,或设 `ANDROIDCONTROL_ADB=/abs/path/adb`;侧栏「adb 在线」为绿 |
| 设备已授权 | USB 调试打开,手机上点过「始终允许此电脑调试」,状态为 `device` |
| 镜像功能 | 需配 `SCRCPY_SERVER_JAR`(scrcpy-server 文件)+ `SCRCPY_SERVER_VERSION`(版本严格匹配) |

> 录制/回放/脚本依赖**镜像会话**(走 scrcpy 控制通道);Termux 部署**不依赖镜像**,只用 adb。

---

## 1. 录制 / 回放

### 1.1 原理

镜像里你对画布的每一次指针/按键,都会被翻译成一条 `ScrcpyControl`(touch/key/scroll/backOrScreenOn)发往设备。录制就是在**发送的同一处**把这条消息旁路抄送给 `Recorder`,并打上"距录制起点的毫秒偏移 `t`",形成 `{t, control}` 序列(一个 **Macro**)。

回放时:

1. 纯函数 `buildSchedule()` 把绝对偏移 `t` 转成**步间延时**(乱序防御 + 负值 clamp)。
2. `MacroPlayer` 按延时逐步重发;每一步对**每个目标会话**调用 `remapControl()`,按该机 `meta.width/height` 把坐标归一化换算——所以**一台录的宏能忠实地放到分辨率不同的多台机器上**。

宏以 JSON 存到应用数据目录 `userData/macros/<名称>.json`,文件名经净化(防路径穿越),损坏文件在列表时自动跳过。

> 关键文件:`src/renderer/automation/recorder.ts`(Recorder / MacroPlayer)、`src/shared/macro.ts`(序列化/校验/调度,纯函数)、`src/main/services/automation.ts`(MacroStore 持久化)。

### 1.2 使用步骤(单机)

1. 选设备 →「**镜像**」→「开始镜像」,等画面出现。
2. 自动化条点「**● 录制**」,在画面上正常操作(点按/滑动/返回/主屏/多任务都会被记录)。
3. 点「**● 停止并保存**」→ 输入脚本名 → 存入宏库。
4. 在右侧下拉选中某个宏 →「**回放**」即在当前设备复现;回放中可「停止回放」。「删除」移除选中宏。

### 1.3 群控同时回放

1. 侧栏「**🎛 群控网格**」→ 勾选设备 →「开始群控」,等多路画面在线。
2. 顶部工具条选一个宏 →「**群体回放**」→ 宏会按各机分辨率换算后**同时**放到所有在线设备。

> 群体回放的宏可以来自录制,也可以来自下面的"声明式脚本"(脚本→编译保存为宏→进库)。

---

## 2. 声明式脚本

### 2.1 原理

录制适合"照着做一遍",但不易手写/微调。声明式脚本是宏的**编写层**:你写一段高层步骤的 JSON,`compileScript()`(纯函数)把它**下降**成与录制完全相同的定时 `MacroEvent`,因此**自动复用回放链路**(同样的 `buildSchedule` + `MacroPlayer` + 坐标归一化 + 群控广播)。

下降规则:

| 步骤 | 展开为 | 时序 |
|---|---|---|
| `tap` | touch down → touch up | 中间留按压间隔(默认 60ms) |
| `swipe` | down → 多个 move → up | 按 ~60Hz 线性插值,总时长 = `durationMs`(默认 300ms) |
| `key` | key down → key up | 同一时刻 |
| `back` | backOrScreenOn down/up | 同一时刻 |
| `sleep` | (不发指令) | 推进虚拟时钟 `ms` |

`scriptToMacro()` 再把编译结果包装成可保存/可群体回放的宏。`parseScript()` 会校验未知 `op`、缺字段并报错。

> 关键文件:`src/shared/script.ts`(编译/校验,纯函数)。坐标是**编写设备的像素**;回放到别的机器时由 `remapControl` 自动换算。

### 2.2 脚本格式

```jsonc
{
  "name": "示例",
  "version": 1,
  "width": 1080,      // 编写时参照的分辨率(设备像素)
  "height": 2400,
  "steps": [
    { "op": "tap", "x": 540, "y": 1200 },
    { "op": "tap", "x": 540, "y": 1200, "holdMs": 200 },     // 长按
    { "op": "sleep", "ms": 500 },
    { "op": "swipe", "x1": 540, "y1": 1900, "x2": 540, "y2": 480, "durationMs": 300 },
    { "op": "key", "keycode": 3 },    // 3=HOME, 187=多任务, 26=电源
    { "op": "back" }
  ]
}
```

字段:`tap` 需 `x,y`(可选 `holdMs`);`swipe` 需 `x1,y1,x2,y2`(可选 `durationMs`);`key` 需 `keycode`;`sleep` 需 `ms`;`back` 无参。

### 2.3 使用步骤

1. 「镜像」→「开始镜像」(脚本需要活动会话才能运行)。
2. 自动化条点「**脚本**」,展开编辑器(首次打开按当前设备分辨率预填模板)。
3. 编辑 JSON:
   - 「**运行**」→ 立即在当前设备执行。
   - 「**编译保存为宏**」→ 编译进宏库,之后可在群控里「群体回放」。
4. 解析出错(未知 op/缺字段)会在上方红条提示。

---

## 3. Termux 一键部署 + 执行脚本

> 目标:手机连上后,自动**安装 Termux → 打开它 → 在其中自动执行一段命令**(如安装某工具)。

### 3.1 原理与设计取舍(免 root)

整个流程是单设备**六步流水线**,每步进度实时回传 UI;**首个失败步骤之后的步骤标记为"跳过"**:

```
install → push → chmod → launch → wait → inject
```

1. **install**:`adb install -r <APK>` 安装 Termux。
2. **push**:把你的命令写成脚本文件,`adb push` 到 `/data/local/tmp/androidcontrol-termux.sh`。
3. **chmod**:`chmod 644`,让 Termux(另一个 uid)能读到它。
4. **launch**:`monkey -p com.termux -c android.intent.category.LAUNCHER 1` 把 Termux 拉到前台。
5. **wait**:等待首启 bootstrap(联网装基础包)——**定时估计**,默认 40s,UI 可调。
6. **inject**:`input text` 在终端里**键入一行** `bash /data/local/tmp/androidcontrol-termux.sh`,再 `input keyevent 66`(回车)运行。

**为什么这么设计**:

- **复杂命令进文件、终端只键入一行**:`adb shell input text` 对空格/特殊字符极不友好(空格要转 `%s`)。把所有命令塞进脚本文件,终端里只敲一条空格极少的固定行,绕开字符地狱(空格编码见 `toInputText`)。
- **放 `/data/local/tmp/`**:该目录权限 `0771`,其他 uid 可遍历;配合 `chmod 644`,Termux 无需"存储权限"即可 `bash` 它(避免 `termux-setup-storage` 的运行时授权弹窗)。
- **`monkey ... LAUNCHER` 启动**:不依赖 Termux 的具体 activity 类名,更稳。

> 关键文件:`src/main/services/termux.ts`(编排 + 纯计划/键入编码,已单测);UI 在「高级 / Root」页 `src/renderer/tabs/AdvancedTab.tsx`。

### 3.2 准备 Termux APK(重要)

- **必须用 F-Droid 或 GitHub release 版**,**不能用 Play 商店版**(早已停更、签名不兼容,会导致后续 Termux 插件/行为异常)。
- 下载后把 **APK 的本地绝对路径**填进面板。
- 若机器上已装过别处来源的 Termux,先卸载,避免签名冲突。

### 3.3 使用步骤

1. 选设备 →「**高级 / Root**」→ 找到「**一键部署 Termux + 执行脚本**」。
2. **Termux APK 的本地绝对路径**:填你下载好的 APK。
3. **首启等待**:首次装 Termux 建议 40~90 秒(已装过可调小)。
4. **脚本框**:写要在 Termux 里跑的命令(整段以 `bash` 执行)。例如:
   ```bash
   pkg update -y && pkg upgrade -y
   pkg install -y <你的目标包>      # 例:把 openclaw 换成确切命令
   ```
5. 点「**开始部署**」,看下方步骤列表逐项变 ✓;失败项显示原因,其后步骤标灰跳过。

### 3.4 关于 `openclaw`

脚本框默认模板里 `openclaw` 是**占位**:请替换为你实际要执行的确切命令。
(注:常见的 "OpenClaw" 是 1997 游戏《Captain Claw》的开源重制 C++ 程序,并非现成 Termux 包;以你的真实需求命令为准。)

### 3.5 Hermes Agent 自动安装

「Termux」页内置了 Hermes Agent 自动安装入口:自动选择 Termux 源、预置或下载 Hermes 源码包、处理 Android `psutil` 补丁、复用 Termux 预编译 `python-cryptography` / `python-pillow`,并在最后用干净 PATH 运行 `hermes version` / `hermes doctor`。

点击「安装 Hermes Agent」时,AndroidControl 会先在电脑端下载 Hermes `main.tar.gz` 并推送到手机 `/data/local/tmp/hermes-agent-main.tar.gz`。脚本会优先使用这个文件;如果不存在或损坏,才回退到手机端 `curl`。这能避开部分小米/MIUI 设备上手机直连 GitHub 容易断流的问题。

同页还提供「Hermes DeepSeek 配置」:填写 DeepSeek API key 后,会写入 `DEEPSEEK_API_KEY`,设置 `model.provider=deepseek`、`model.default=deepseek-chat`,并运行 `hermes doctor` 验证 DeepSeek 连通性。

实际真机流程、失败恢复与后续配置见 [HERMES_TERMUX_INSTALL.md](HERMES_TERMUX_INSTALL.md)。

### 3.5b Termux Bubble 悬浮 AI 助手

「Termux」页同一套注入流水线还带了一个「Termux Bubble」安装入口:仿照
[ExTV/termux-bubble](https://github.com/ExTV/termux-bubble)(GPL-3.0),在手机
每个 App 上方悬浮一个可拖动小球,点开后是剪贴板快捷动作(翻译/摘要/解释/纠错/
回复)+ 一个能执行 shell 命令的 agentic 对话,纯 Termux + Termux:GUI 实现、不
需要 root。

点击「安装 Termux Bubble」时,AndroidControl 会先在电脑端下载上游的
`deepseek-bubble.sh` 并推送到 `/data/local/tmp/deepseek-bubble.sh`(同 Hermes
tarball 的预置手法),再安装 `termux-gui-bash` / `jq` / `termux-api` 等依赖。
面板里还提供「自动授予悬浮窗权限(ADB)」(执行 `adb shell appops set
com.termux.gui SYSTEM_ALERT_WINDOW allow`,不经过 Termux 注入)和「配置并启动
Bubble」(写入 DeepSeek key 并在后台拉起悬浮球)。

还需要手动安装 Termux:GUI、Termux:API 两个配套 App(GitHub release 版)。详细
步骤、权限排错见 [TERMUX_BUBBLE_INSTALL.md](TERMUX_BUBBLE_INSTALL.md)。

### 3.6 排错

| 现象 | 原因 / 处理 |
|---|---|
| 命令没执行/只跑了一半 | **首启就绪时序**:adb 无法精确探测终端就绪,`wait` 是估计值。**加大"首启等待"秒数后重试**。 |
| install 失败 | APK 路径错;或非 F-Droid/GitHub 版与已装版本签名冲突(先卸载旧 Termux)。 |
| Hermes 安装时报 `ffmpeg` / `libplacebo` / `libc++` 链接错误 | Termux bootstrap 包与当前源里的新包版本不一致。更新后的 Hermes 安装脚本会先 `pkg upgrade` 且不再安装无关的系统 `ffmpeg`;旧脚本失败后可先在 Termux 里运行 `pkg upgrade -y && dpkg --configure -a`,再重试。 |
| Hermes 安装卡在 `cryptography` / `maturin` | 旧的 `pip install -e '.[termux]'` 会触发 Android 源码构建。更新后的脚本改用 Termux `python-cryptography` 并跳过该源码构建;结束残留编译进程后重试。 |
| Hermes 源码包下载失败 | 新流程会先由电脑端下载并推送 tarball。如果 artifact 步骤失败,检查电脑网络或 GitHub 访问;脚本仍会尝试手机端 `curl` 兜底。 |
| 键入乱码/缺字符 | 尽量把内容都放进脚本文件,不要依赖在终端里键入复杂字符(注入行刻意保持简单)。 |
| chmod/launch 失败 | 看步骤详情里的 stderr;确认包名(默认 `com.termux`)与实际一致。 |

### 3.7 已知限制与后续(root 路径)

- 当前是**免 root**方案,`wait` 的定时本质上是"尽力而为",非确定性。
- 若设备**已 root**,后续可加一条确定性路径:直接写 `~/.termux/termux.properties`(`allow-external-apps=true`),改用 Termux 的 `RUN_COMMAND` intent 触发执行——无首启竞态、无需模拟键入。
- 命令式脚本沙箱(循环/条件/`findImage`)与找图找色(OpenCV + `screencap`)尚未实现,见 DEVELOPMENT.md 10.3。

---

## 4. 速查

| 能力 | 位置 | 依赖镜像 | 产物/存储 |
|---|---|---|---|
| 录制/回放(单机) | 镜像页 · 自动化条 | 是 | 宏 `userData/macros/*.json` |
| 群体回放 | 群控网格 · 工具条 | 是(多路) | 复用宏库 |
| 声明式脚本 | 镜像页 · 「脚本」 | 是 | 可编译保存为宏 |
| Termux 一键部署 | 高级 / Root 页 | 否 | 设备上 `/data/local/tmp/androidcontrol-termux.sh` |
| Termux Bubble 悬浮助手 | Termux 页 | 否 | 设备上 `$HOME/deepseek-bubble.sh` + `~/.config/deepseek-bubble/config` |

**常用 keycode**:`3`=HOME、`187`=多任务、`26`=电源、`66`=回车、`4`=返回(本应用返回走 `backOrScreenOn`)。
