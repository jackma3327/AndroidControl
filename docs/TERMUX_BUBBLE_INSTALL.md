# Termux Bubble(悬浮 AI 助手)安装与使用

「Termux」页新增了 **Termux Bubble** 面板:参照
[ExTV/termux-bubble](https://github.com/ExTV/termux-bubble)(GPL-3.0)实现的
悬浮 AI 助手——一个可拖动的小球悬浮在手机每个 App 上方,点开后有剪贴板快捷动作
(翻译/摘要/解释/纠错/回复)和一个 **agentic 对话**,模型可以在其中执行 shell
命令来真正完成任务。整个方案纯 Termux + Termux:GUI bash 实现,**不需要 root**。

> 上游脚本以 GPL-3.0 发布。AndroidControl 不在本仓库里内置该脚本的源码,而是
> 复用 Hermes tarball 同款的「电脑端预下载 + 推送」流程:在你点「安装 Termux
> Bubble」时,由 AndroidControl 从 GitHub 下载 `deepseek-bubble.sh` 并推送到设备
> 的 `/data/local/tmp/deepseek-bubble.sh`;安装脚本会优先复制这个文件,找不到时
> 才在手机端用 `curl` 兜底下载。

---

## 1. 前置条件(三个 App,缺一不可)

必须使用 **GitHub release 版**,不要用 Play 商店版(已停更/签名不兼容):

| App | 作用 | 下载 |
|---|---|---|
| Termux | 运行脚本的终端 | <https://github.com/termux/termux-app/releases> |
| Termux:GUI | 悬浮窗渲染引擎(`tgui-bash`) | <https://github.com/termux/termux-gui/releases> |
| Termux:API | 剪贴板 / toast / 语音朗读桥接 | <https://github.com/termux/termux-api/releases> |

三个 App 必须**签名一致**(都用同一来源的 release),否则 Termux:API/​Termux:GUI
的插件桥接会失败。若手机上已经装过 Play 商店版 Termux 系列 App,先卸载再装
GitHub 版。

Termux 内还需要 `termux-gui-bash`、`jq`、`curl`、`termux-api` 四个包——「安装
Termux Bubble」按钮会自动 `pkg install` 这些包,不用手动装。

---

## 2. 在 AndroidControl 中安装

1. 手机装好上面三个 App(先不用打开 Termux:GUI/Termux:API,能装上即可)。
2. 选中设备,进入「Termux」标签页,确保 Termux 已启动过一次 bootstrap、停在
   空白命令行提示符。
3. 在「Termux Bubble 悬浮 AI 助手」面板点击「安装 Termux Bubble」。

这会复用免 root 的 `push -> chmod -> artifacts -> launch -> wait -> inject`
注入流水线:

```text
push(安装脚本) -> chmod -> artifacts(预推送 deepseek-bubble.sh) -> launch -> wait -> inject
```

脚本在手机端做的事:

1. 在几个国内/Cloudflare Termux 镜像源之间自动选一个可用的(与 Hermes 安装用的
   是同一份候选列表)。
2. `pkg install termux-gui-bash jq curl termux-api`。
3. 优先使用电脑预推送的 `/data/local/tmp/deepseek-bubble.sh`;没有或损坏时,在
   手机端用带重试的 `curl` 从 GitHub 下载。
4. 把脚本存到 `$HOME/deepseek-bubble.sh` 并 `chmod +x`。

「安装完成」只表示脚本已经就位,**Bubble 还没有启动**——还需要下面两步:授予悬浮窗
权限、配置 API key 并启动。

---

## 3. 授予「显示在其他应用上层」权限

`deepseek-bubble.sh` 首次创建悬浮窗失败时会自动跳到系统设置页,但也可以先用
AndroidControl 一键尝试授权:

点击「Termux Bubble」面板里的「自动授予悬浮窗权限(ADB)」,它执行的等价命令是:

```bash
adb shell appops set com.termux.gui SYSTEM_ALERT_WINDOW allow
```

这条命令走的是**电脑端 adb shell**,不经过 Termux 注入管道,所以不需要 Termux
处于前台,也不占用「就绪等待」时间。

> 注意:必须先把 **Termux:GUI 装好**,`appops set` 才认识 `com.termux.gui`
> 这个包名;如果还没装,先完成第 1 步再点这个按钮。部分 ROM(尤其国产深度定制
> 系统)可能不认 `appops` 这条路径,此时需要手动进入「设置 → 应用 → Termux:GUI
> → 显示在其他应用上层」授权。

---

## 4. 配置 DeepSeek key 并启动

在「Termux Bubble」面板下方:

1. 填写 **DeepSeek API key**(从 <https://platform.deepseek.com/> 获取)。
2. 模型默认 `deepseek-chat`,推理任务可以改成 `deepseek-reasoner`。
3. 点击「配置并启动 Bubble」。

这条按钮会注入一个短脚本,做的事情和 Hermes 的 DeepSeek 配置按钮同一个思路——
**key 不会经过下方的大文本框**,也不会被保存进脚本库:

1. 把 key/model 写入 `~/.config/deepseek-bubble/config`(权限 `600`,与上游脚本
   自己的存储格式一致)。
2. `pkill -f deepseek-bubble.sh` 结束旧实例(如果在跑)。
3. `nohup ./deepseek-bubble.sh > ~/deepseek-bubble.log 2>&1 & disown`,让悬浮球
   进程与这次注入的 shell 会话脱钩,长期在后台运行。

启动后去手机屏幕看,应该会出现一个 `⚡` 小球悬浮在最上层。

「停止 Bubble」按钮执行 `pkill -f deepseek-bubble.sh`,用于重启或临时关闭。

---

## 5. 使用方法(来自上游 README)

- **拖动**小球到任意位置;**点一下**展开面板。
- **剪贴板动作**——先复制一段文字,再点 `Trans`(翻译)/`Sum`(摘要)/`Expl`(解释)/
  `Fix`(纠错)/`Reply`(生成回复)。
- **对话**——在输入框打字后点 `Send`。模型可以在你的手机上跑 bash 命令(读文件、
  抓取内容、跑程序)来真正完成任务。
- `Copy` / `Speak` 复制或朗读最后一条回答,`Reset` 清空对话,`▽` 收起,`✕` 退出。

---

## 6. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 点「安装 Termux Bubble」后 Termux 里没反应 | 首启就绪时序问题,同 Hermes——加大「就绪等待」秒数后重试。 |
| 悬浮球没出现,`Could not create the overlay window` | Termux:GUI 没有「显示在其他应用上层」权限。先试「自动授予悬浮窗权限(ADB)」,不行就去系统设置手动授权。 |
| `Termux:API` 相关命令(剪贴板/朗读)不生效 | 确认 Termux:API 这个 App 已安装,且与 Termux 是同源 release(签名一致)。 |
| Key 校验失败/无响应 | 检查 DeepSeek API key 是否正确、账户是否有余额,以及手机网络能否访问 `api.deepseek.com`。 |
| 想确认 Bubble 是否真的在跑 | 在 Termux 里执行 `pgrep -fa deepseek-bubble.sh`,或看 `~/deepseek-bubble.log`。 |
| 重装/升级脚本 | 重新点「安装 Termux Bubble」会覆盖 `$HOME/deepseek-bubble.sh`;之后需要重新点「配置并启动 Bubble」才会生效(会先杀掉旧进程再拉起新的)。 |

---

## 7. 安全与免责声明

- API key 目前和 Hermes DeepSeek 配置一样,会经由不加密的
  `/data/local/tmp/androidcontrol-termux.sh` 短暂中转(免 root 注入管道的固有
  限制),不要把带真实 key 的脚本保存到脚本库。
- `deepseek-bubble.sh` 的 agentic 对话可以在设备上执行任意 shell 命令
  (`run_bash` 工具),等同于给了模型一个手机终端的操作权限。请只在信任的模型/
  账号下开启,并留意对话记录里模型实际执行了哪些命令。
- 该功能的可用性依赖上游 [ExTV/termux-bubble](https://github.com/ExTV/termux-bubble)
  仓库与 Termux:GUI/Termux:API 生态的更新,行为可能随上游变化而改变。
