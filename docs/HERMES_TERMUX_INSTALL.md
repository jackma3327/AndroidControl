# Hermes Agent on Termux 安装记录与自动化流程

本文整理 2026-06-30 至 2026-07-01 在已连接 Android 设备上安装 Hermes Agent 的实际过程,并说明 AndroidControl 里「Termux」页的自动化安装脚本如何复用这些经验。后续又在小米 `M2011K2C` / MIUI 13 / Android 12 上补充验证了 `libc++`、GitHub 断流、`cryptography` 构建卡住等恢复路径。

目标设备环境:

| 项 | 值 |
|---|---|
| 设备 | `CMA_AN00` |
| Android | 11 / SDK 30 |
| ABI | `arm64-v8a` |
| Termux 包名 | `com.termux` |
| Hermes 结果 | `Hermes Agent v0.17.0 (2026.6.19)` |

---

## 1. 前置条件

1. 手机已安装 F-Droid/GitHub 版 Termux,不要使用 Play 商店旧版。
2. Termux 已首启并完成 bootstrap,屏幕停在空白 shell 提示符。
3. ADB 连接状态为 `device`,手机解锁且尽量接入 USB 供电。
4. 网络能访问 Termux 镜像、GitHub 源码包、PyPI。VPN 可能明显改善 GitHub/PyPI 下载,但 Termux 镜像仍建议优先切国内/Cloudflare 源。

---

## 2. AndroidControl 注入机制

「Termux」页不直接读取 Termux 内部输出,也不会等待长安装结束。普通脚本执行的是免 root 注入流水线:

```text
push -> chmod -> launch -> wait -> inject
```

Hermes 安装按钮会额外在 `launch` 前预置源码包:

```text
push -> chmod -> artifacts -> launch -> wait -> inject
```

具体行为:

1. 把脚本写到 `/data/local/tmp/androidcontrol-termux.sh`。
2. `chmod 644`,让 Termux uid 可读。
3. 如调用方带有 `artifacts`,先由电脑下载文件并 `adb push` 到指定设备路径。
4. `monkey -p com.termux -c android.intent.category.LAUNCHER 1` 拉起 Termux。
5. 等待 UI 就绪。
6. 通过 `input text bash%s/data/local/tmp/androidcontrol-termux.sh` 和回车启动脚本。

因此 UI 的“执行完成”只表示脚本已注入,真正安装进度要看手机 Termux 输出。

---

## 3. 实际安装中遇到的问题

### 3.1 Termux 镜像慢或不可达

首次使用 `mirror.twds.com.tw` 时,21 MB 基础包升级耗时较久。后续 `pkg` 自动选到 `mirror.sunred.org`,但该源对设备不可达:

```text
Cannot initiate the connection to mirror.sunred.org:443
Network is unreachable
Unable to fetch some archives
```

处理方式:

1. 脚本内写入多个候选源。
2. 对每个源执行 `apt update -o Acquire::Retries=1`。
3. 选第一个可用源继续安装。

候选源:

```text
https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main
https://mirrors.ustc.edu.cn/termux/termux-main
https://mirrors.bfsu.edu.cn/termux/apt/termux-main
https://mirrors.aliyun.com/termux/termux-main
https://packages-cf.termux.dev/apt/termux-main
```

### 3.2 手机端 `git clone` GitHub 太慢

直接在手机上 clone `https://github.com/NousResearch/hermes-agent.git` 时速度只有十几 KiB/s,不适合自动化流程。

处理方式:

```bash
curl -L --fail --retry 5 --retry-all-errors --retry-delay 2 \
  --connect-timeout 20 --speed-time 30 --speed-limit 1024 \
  -o hermes-agent-main.tar.gz \
  https://github.com/NousResearch/hermes-agent/archive/refs/heads/main.tar.gz
tar -xzf hermes-agent-main.tar.gz
mv hermes-agent-main hermes-agent
```

源码包约 60 MB,比完整 git clone 更稳定。若手机 GitHub 链路仍慢,AndroidControl 的 Hermes 安装按钮会由电脑端先下载该 tarball,再推送到 `/data/local/tmp/hermes-agent-main.tar.gz`;脚本检测到这个文件后会优先复制使用,只有不存在或校验失败时才回退到手机端 `curl`。

### 3.3 Termux bootstrap 运行库过旧

在小米 `M2011K2C` / MIUI 13 / Android 12 上,Termux 刚安装后的 `libc++` 仍是 `27c`,而镜像源里的 `ffmpeg`/`libplacebo` 已经依赖更新的 C++ 运行库。旧脚本直接安装 `ffmpeg`,会在 post-install 阶段报:

```text
CANNOT LINK EXECUTABLE "ffmpeg": cannot locate symbol ... referenced by "libplacebo.so"
dpkg: error processing package ffmpeg (--configure)
E: Sub-process .../dpkg returned an error code (1)
```

处理方式:

1. 选源成功后先运行 `pkg upgrade -y -o Acquire::Retries=3`,把 Termux bootstrap 包升级到当前源版本。
2. 系统依赖里显式包含 `libc++`。
3. Hermes 的 `.[termux]` 安装路径不需要系统 `ffmpeg`,自动脚本不再安装它,避免无关的多媒体包把安装卡住。

### 3.4 `psutil==7.2.2` 不支持 Android 默认构建

普通 `pip install -e '.[termux]'` 会在 `psutil` 处失败:

```text
platform android is not supported
ERROR: Failed to build 'psutil' when getting requirements to build wheel
```

Hermes 源码中已经带有临时补丁脚本,需要在安装 Hermes extras 前先运行:

```bash
python scripts/install_psutil_android.py --pip "python -m pip"
```

该脚本会下载 pinned `psutil-7.2.2` sdist,把平台判断从 Linux 扩展到 Android,再安装 patched wheel。

### 3.5 Rust/C 扩展与 `cryptography` 构建卡住

`jiter`、`pydantic-core`、`rpds-py` 等包会在 Android 上本地构建。需要提前安装:

```bash
pkg install -y clang rust make pkg-config libffi openssl
```

并设置:

```bash
export ANDROID_API_LEVEL="$(getprop ro.build.version.sdk)"
```

小米实测中,上游 `cryptography==46.0.7` 会卡在 `maturin` / `cargo metadata` 构建依赖阶段。自动脚本现在改为:

1. 通过 `pkg install python-cryptography python-pillow` 使用 Termux 预编译包。
2. 用 `python -m venv --system-site-packages venv` 让 venv 可见这些 Termux 包。
3. pip 依赖列表中使用 `PyJWT==2.13.0` 而不是 `PyJWT[crypto]`,并跳过 `cryptography==46.0.7` 源码构建。
4. `uvicorn` 使用非 `standard` extra,避免额外拉入 Android 上不必要的源码构建包。

`jiter`、`pydantic-core` 等仍可能出现数分钟无新输出,但 `cargo`、`rustc`、`make` 进程仍在运行时属于正常。

---

## 4. 最终可复用脚本骨架

AndroidControl 的「Hermes Agent 自动安装」按钮生成的脚本做了这些事:

1. `termux-wake-lock` 防止安装中休眠。
2. 设置 `ANDROID_API_LEVEL`、PyPI 镜像和 pip 超时/重试。
3. 在多个 Termux 源之间自动选择可用源。
4. 先升级 Termux bootstrap 包,避免新镜像包链接到旧 `libc++`。
5. 安装系统依赖: `libc++ curl git python clang rust make pkg-config libffi openssl nodejs ripgrep python-cryptography python-pillow`。
6. 优先使用电脑端预推送的 `/data/local/tmp/hermes-agent-main.tar.gz`;没有时在手机端用带重试/断流保护的 `curl` 下载。
7. 创建带 `--system-site-packages` 的 `venv`,升级 `pip setuptools wheel`。
8. 先执行 `scripts/install_psutil_android.py`。
9. 安装 Termux-safe 的 Hermes core + termux extras 依赖,跳过 `cryptography==46.0.7` 源码构建。
10. 执行 `python -m pip install --no-deps -e .`。
11. 链接 `hermes` 到 `$PREFIX/bin/hermes`。
12. 用干净的 `PATH=$HOME/hermes-agent/venv/bin:$PREFIX/bin` 运行 `hermes version` 和 `hermes doctor`。

安装成功后可验证:

```bash
hermes version
```

本次输出:

```text
Hermes Agent v0.17.0 (2026.6.19)
Project: /data/data/com.termux/files/home/hermes-agent
Python: 3.13.13
OpenAI SDK: 2.24.0
```

`hermes doctor` 可能提示:

```text
Run 'hermes setup' to create .env
Run 'hermes setup' to configure missing API keys
```

这是后续模型/API key 配置,不是安装失败。

---

## 5. 在 AndroidControl 中使用

1. 选中设备,进入「Termux」标签页。
2. 确保手机 Termux 在空白 shell 提示符。
3. 点击「Hermes Agent 自动安装」里的「安装 Hermes Agent」。
4. AndroidControl 会先预下载 Hermes 源码包并推到手机,再把安装脚本推到手机并启动;之后观察手机 Termux 输出。
5. 安装结束后在 Termux 里运行:

```bash
hermes setup
```

或只配置模型:

```bash
hermes model
```

如果想先审阅脚本,点击「填入安装脚本」,脚本会进入下方编辑器,可修改后再点「在 Termux 运行」。

---

## 6. 配置 DeepSeek key 与默认模型

Hermes 的 DeepSeek 配置分两处保存:

| 项 | 写入位置 | 说明 |
|---|---|---|
| `DEEPSEEK_API_KEY` | `~/.hermes/.env` | DeepSeek 直连 API key |
| `DEEPSEEK_BASE_URL` | `~/.hermes/.env` | 默认可用 `https://api.deepseek.com/v1` |
| `model.provider` | `~/.hermes/config.yaml` | 固定为 `deepseek` |
| `model.default` | `~/.hermes/config.yaml` | 常用为 `deepseek-chat`;推理模型可用 `deepseek-reasoner` |

在 AndroidControl 中:

1. 进入「Termux」标签页。
2. 在「Hermes DeepSeek 配置」里填入 API key。
3. 模型默认 `deepseek-chat`,Base URL 默认 `https://api.deepseek.com/v1`。
4. 点击「配置 DeepSeek」。
5. 观察 Termux 输出,确认 `hermes doctor` 里的 `DeepSeek` API Connectivity 为通过。

等价的 Termux 命令如下,其中不要把真实 key 写入文档或保存到普通脚本库:

```bash
hermes config set DEEPSEEK_API_KEY "<your-deepseek-key>"
hermes config set model.provider deepseek
hermes config set model.default deepseek-chat
hermes config set DEEPSEEK_BASE_URL https://api.deepseek.com/v1
hermes doctor
```

配置成功后,`hermes doctor` 的关键输出应类似:

```text
API Connectivity
  ✓ DeepSeek
```

安全注意:

- 「配置 DeepSeek」按钮会直接执行短脚本,不会把 key 填入下方大文本框。
- 由于当前 Termux 执行管道是免 root 的 `push -> chmod -> inject`,脚本会短暂经过 `/data/local/tmp/androidcontrol-termux.sh`。不要把含真实 key 的配置脚本保存到脚本库。
- 配置完成后,key 的长期存储位置是 Termux 内的 `~/.hermes/.env`,由 Hermes 读取。

---

## 7. 常见恢复动作

### ADB 断线

本次安装中 ADB 曾短暂掉线,Termux 内的编译进程没有中断。电脑侧恢复:

```bash
adb kill-server
adb start-server
adb devices -l
```

### 源不可达

重新运行自动安装脚本即可。脚本会重新选择可用源,并重建 `~/hermes-agent`。

### `ffmpeg` / `libplacebo` 链接失败

这是旧脚本安装无关系统 `ffmpeg` 时触发的 Termux 运行库版本不一致问题。更新后的自动脚本会先 `pkg upgrade`,并且不再安装 `ffmpeg`。若设备已经停在半安装状态,先在 Termux 里运行:

```bash
pkg upgrade -y
dpkg --configure -a
```

然后重新点击「安装 Hermes Agent」。

### pip 失败后重试

如果失败发生在 Python 依赖阶段,重新运行自动安装脚本即可。已编译好的 wheel 通常保存在 Termux 的 pip cache,第二次会更快。

### `cryptography` / `maturin` 长时间不动

如果旧脚本卡在 `cryptography==46.0.7` 的 `maturin` 或 `cargo metadata`,先结束残留编译进程,再使用更新后的「安装 Hermes Agent」。新脚本会安装 Termux 的 `python-cryptography`,并在 venv 中复用它。

### `hermes doctor` 报 `PermissionError: gh`

这是从 adb/run-as 环境继承了 Android 系统目录进 `PATH`,命中了不可执行的系统占位文件。更新后的脚本会用干净的 Termux PATH 执行验证:

```bash
PATH="$HOME/hermes-agent/venv/bin:$PREFIX/bin" hermes doctor
```

### 安装后只剩配置问题

出现 `hermes doctor` 的 API key、Skills Hub、browser、Discord 等告警时,先运行:

```bash
hermes setup
```

Termux 是 Hermes 的 Tier 2 平台,浏览器/WhatsApp/Docker 类能力在手机上仍是实验或不可用状态。
