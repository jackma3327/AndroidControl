# 代码与产品优化审查

> 审查日期:2026-07-02。范围:全仓库,重点覆盖当时工作区中未提交的改动
> (AI agent 安全层、Portal client、Termux Hermes 安装器、MirrorTab、读屏导出)。
> 按优先级分层:正确性/安全 → 代码结构 → 产品体验。
> 状态标记:每项前的 `[ ]` 表示待处理,完成后改为 `[x]` 并注明提交。

## 总体评价

代码质量在同类工具里偏高:

- 纯函数与 IO 分离的模式(`runAiAgent`、`runScreenExport`、`deployTermux`)让核心流程可测,且确实都有对应测试。
- 注释解释"为什么"而不是"是什么",如 `resolveElementTap` 对 Portal 原生分辨率与流分辨率差异的处理、`finish_reason === "length"` 对思考型模型截断的诊断提示。
- Termux 注入用 `bash <path>` 一行命令避开 `input text` 的转义/字符集雷区,思路正确。

以下问题按"先修什么"排序。**如果只挑三件先做:①中文输入链路、②风险检测误报收敛、③AI 请求超时** —— 这三个直接决定 AI agent 功能"能不能用",其余属于打磨。

---

## 一、高优先级:正确性与安全

### 1. [x] AI 的 `text` 动作无法输入中文

位置:`src/renderer/tabs/MirrorTab.tsx`(`executeAiAction` 的 `text` 分支,约 475 行)

`adb input text` 只支持 ASCII,非 ASCII 字符会被丢弃或报错。中文场景下 AI 目标经常是"搜索xxx"这类需要打中文的任务,这条链路会**静默失败**:模型只看到"键盘还开着、内容没变",于是反复重试,直到被卡死检测终止。

建议:

- 检测到非 ASCII 时改走剪贴板方案(Portal 或 ADBKeyboard 风格的粘贴注入);
- 最低限度:执行前检测并报明确错误,禁止静默失败。

处理:~~采用稳妥版,在 `validateAiActionForScreen` 中拒绝中文/非 ASCII `text` 动作并给出明确错误。~~
已升级为完整方案(2026-07-02):scrcpy 控制通道新增 `setClipboard`(TYPE_SET_CLIPBOARD=9,`paste: true` 由服务端注入粘贴),`executeAiAction` 检测到非 ASCII 时改走剪贴板粘贴通道,ASCII 仍走 `input text`;安全层放开非 ASCII 限制(保留长度上限)。

### 2. [x] DeepSeek API Key 明文落在设备上且全局可读

位置:`src/renderer/termuxInstallers.ts`(`buildHermesDeepSeekConfigScript`,key 硬编码进脚本体)+ `src/main/services/termux.ts`(push 到 `/data/local/tmp/androidcontrol-termux.sh` 后 `chmod 644`)

配置脚本把 API Key 写进脚本正文,推到全局可读路径,执行完**不删除** —— 设备上任何 app 都能读到这个 key;宿主机 `os.tmpdir()` 的临时文件也一直留着。

建议(成本都很低):

- 脚本开头加 `rm -f "$0"`(bash 持有 fd,unlink 后照常执行完);
- 宿主侧 push 成功后 `fs.unlink` 本地临时文件。

处理:DeepSeek 配置脚本启动后 unlink 自身;Termux run/deploy 的宿主临时脚本 push 后立即删除。

### 3. [x] 风险关键词检测的误报设计会造成"确认疲劳"

位置:`src/shared/aiActionSafety.ts`(`detectRiskyAiAction`)

两个问题叠加:

1. `context.goal` 参与关键词匹配 —— 用户目标写"帮我登录微博",**每一步**都会弹高风险确认;
2. 对 `tap` / `swipe` / `key` / `text` 动作扫描**整棵树**(`nodesForRisk` 对非 tapElement 返回全部节点)—— 屏幕任何角落有"购买""删除"字样(购物 app 几乎每屏都有),连滑动浏览都会弹确认。

用户被弹几次就会永远点"继续",安全机制随之失效。建议:

- goal 命中风险词只在运行开始时警告一次,不进入每步判定;
- 坐标 `tap` 只检查落点所在节点(节点有 bounds,做点包含判断即可);
- 英文关键词加词边界匹配,减少子串误报。

处理:每步判定不再扫描 goal/整棵树;坐标 tap 只看落点节点;英文关键词使用词边界。

### 4. [x] 重复动作检测会误杀正常的长列表滚动

位置:`src/renderer/automation/aiAgent.ts`(`MAX_REPEATED_ACTION = 3` 与振荡检测)

模型用相同 swipe 连续下滑第 4 次就被判"卡住"并终止 —— 但"滚动长列表找某项"是完全正常的任务。`summarizeActionOutcome` 已经在算前后树差异,进度信号是现成的。

建议:只在**动作重复且屏幕无变化**时才累加 repeatCount;有变化说明在推进,重复不是问题。`detectActionOscillation` 同理。

处理:重复/振荡检测移动到执行结果之后,只有无障碍树无变化时才累加。

### 5. [x] AI 请求无超时、进行中不可取消

位置:`src/main/services/aiAgent.ts`(`requestDecision`、`testConnection` 的 `fetch`)

两处 `fetch` 都没有 `AbortSignal`。接口挂起时整个 run 永久卡住;点"停止"只改了 UI 状态,agent 循环仍阻塞在 await 上。

建议:

- 最低成本:`signal: AbortSignal.timeout(60_000)`;
- 更好:把 abort 通过 IPC 传到主进程,取消在途请求。

处理:`requestDecision` 与 `testConnection` 均加入 60s `AbortSignal.timeout`。

### 6. [x] 明文 apiKey 全量下发到渲染进程

位置:`src/renderer/tabs/MirrorTab.tsx`(`runAi` / `refreshAiStatus` 调 `window.api.ai.getConfig()`)

渲染层只需要"key 是否已配置"来显示状态,却拿到了完整 key。建议:

- `getConfig` 给渲染层返回脱敏版本(如 `hasApiKey: boolean`);
- 主进程存储顺手换 Electron `safeStorage` 加密,成本很低。

处理:新增 `ai.getStatus()` 脱敏通道供 MirrorTab 使用,只暴露 `hasApiKey`;设置面板保留完整配置编辑通道。

---

## 二、中优先级:代码结构

### 7. [x] MirrorTab.tsx 过胖(1000+ 行)

一个文件承担镜像、录制回放、脚本编辑器、AI 面板、读屏导出、投屏设置六件事。建议至少把 `AiPanel`、`ExportPanel`、`MirrorSettings` 拆成独立组件(状态通过 props 传),否则每加一个侧栏功能这个文件都要再胖 200 行。

处理:抽出 `AiPanel`、`ExportPanel`、`MirrorSettingsPanel` 到 `src/renderer/tabs/mirrorPanels.tsx`。

### 8. [x] baseUrl 拼接不做规范化

位置:`src/main/services/aiAgent.ts`

用户填 `https://api.deepseek.com/v1/`(带尾斜杠)会拼出 `//chat/completions`,部分网关 404。存配置时 `replace(/\/+$/, "")` 即可。

处理:`AiConfigStore` 已在 normalize 中去尾斜杠,并有单测覆盖。

### 9. [x] 文本模型仍强制截图并通过 IPC 传输

位置:`src/renderer/automation/aiAgent.ts`(loop 开头无条件 `opts.screenshot()`)

`visionCapable=false` 时截图不进 prompt,但每步仍生成 ~100KB 的 dataURL 并经 IPC 发到主进程再被丢弃。按 `visionCapable` 判断后再截。

处理:`runAiAgent` 仅在 `visionCapable=true` 时调用 screenshot;文本模型请求传空 screenshot。

### 10. [x] `EXPORT_STOP_REASON_LABEL` 定义在组件函数体内

位置:`src/renderer/tabs/MirrorTab.tsx`

常量对象每次渲染重建,移到模块顶层。

处理:已移到模块顶层。

### 11. [x] 用 `response_format` 提升 JSON 解析可靠性

位置:`src/main/services/aiAgent.ts`(`buildChatBody`)

大部分 OpenAI 兼容端点支持 `response_format: { type: "json_object" }`,能显著降低解析失败率;不支持的 provider 可按需探测或降级。现有的平衡括号扫描(`extractJsonObject`)留作兜底。

处理:`buildChatBody` 增加 `response_format: { type: "json_object" }`,原解析兜底保留。

---

## 三、产品体验

### 12. [x] 读屏导出取消保存时的提示是错的

位置:`src/renderer/tabs/MirrorTab.tsx`(`runExport` 取消保存分支)

提示说"上面的内容还在,可以手动复制",但日志里只有"第 N 屏新增 X 条"的计数,**采集到的条目根本没显示**。建议:取消保存时提供"复制到剪贴板"按钮,或在面板里展示条目预览。

处理:导出结果现在保留为面板预览,取消保存后可复制到剪贴板。

### 13. [x] 单步/高风险确认用 `window.confirm`,弹窗期间镜像画面冻结

位置:`src/renderer/tabs/MirrorTab.tsx`(`runAi` 的 `beforeExecute`)

`window.confirm` 同步阻塞渲染进程,弹窗期间视频解码停住,用户会以为断流。改成 AI 面板内的确认条(带"继续/停止"按钮 + Promise resolve)。

处理:AI 面板内新增异步确认条,不再使用同步 `window.confirm`。

### 14. [x] 风险词表可配置/分级

"允许/授权"在风险词表里意味着 AI 每次帮点系统权限弹窗都要确认 —— 可能是有意的,但结合第 3 条的误报,建议风险词分级(支付类必确认,授权类可选)或做成可配置。

处理:风险词分为 `critical` 与 `permission`;AI 面板提供“授权确认”开关。

### 15. [x] AI 运行日志不持久、无用量展示

关掉面板/重跑日志就没了。排查"为什么这个目标跑失败"很需要回看上一次的完整日志。建议至少在内存里保留最近 N 次 run 可切换;有余力再加 token 用量/成本显示。

处理:AI 面板内存保留最近 8 次运行日志,可切换查看;运行开始记录 provider/model。

### 16. [x] 工程配套:lint 与 CI

`package.json` 没有 lint 脚本。建议补 ESLint,并加一条 CI 把现成的 `typecheck` + `vitest` 串起来。

处理:新增 ESLint flat config、`npm run lint`/`npm run ci`,并新增 Desktop CI workflow。

---

## 附:修复优先顺序建议

| 顺序 | 条目 | 理由 |
| ---- | ---- | ---- |
| 1 | #1 中文输入链路 | AI agent 中文任务基本不可用,且静默失败 |
| 2 | #3 + #4 误报收敛 | 确认疲劳会让安全机制形同虚设;误杀滚动直接中断正常任务 |
| 3 | #5 请求超时 | 挂起即整个 run 卡死,无法恢复 |
| 4 | #2 设备端明文 key | 安全问题,修复成本极低 |
| 5 | #12、#13 | 用户可感知的明显体验缺陷 |
| 6 | 其余 | 结构与工程打磨 |
