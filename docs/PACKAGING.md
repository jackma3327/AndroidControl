# 打包 / 签名 / 自动更新(M6)

把 AndroidControl 产出为可分发的 Windows / macOS 安装包,随包附带
`adb`/`fastboot`/`scrcpy-server` 等二进制,并通过 electron-updater 自动更新。

> 架构/分层见 [DEVELOPMENT.md](DEVELOPMENT.md);本文只讲打包与发布。

---

## 1. 已就绪

- **electron-builder 配置**:[`electron-builder.yml`](../electron-builder.yml)(Win NSIS + macOS dmg)。
- **打包脚本**(package.json):
  | 命令 | 作用 |
  |---|---|
  | `npm run pack` | 仅产出未压缩目录(冒烟用,不出安装包) |
  | `npm run dist` | 当前系统的安装包 |
  | `npm run dist:win` | Windows NSIS |
  | `npm run dist:mac` | macOS dmg |
  > 每个脚本都先 `electron-vite build` 再 `electron-builder`。
- **随包二进制解析**:`src/main/bin.ts` 的 `resolveBinary()`,优先级
  **环境变量覆盖 → `resources/bin/<platform>` 随包 → PATH**;adb/fastboot/
  scrcpy-server 均走此逻辑(纯函数,见 `bin.test.ts`)。
- **自动更新**:`src/main/updater.ts`,仅打包态运行、动态加载 electron-updater、
  失败静默,不阻塞启动。

## 2. 首次准备(本机)

```bash
npm install                 # 拉取 electron-builder / electron-updater
```

放置随包二进制(不入库,见 `.gitignore` 与 [`resources/bin/README.md`](../resources/bin/README.md)):

```
resources/bin/{mac,win,linux}/{adb,fastboot,scrcpy-server}    # win 为 .exe
```

> scrcpy-server 版本须与 `SCRCPY_SERVER_VERSION` 严格一致。

## 3. 出包

```bash
npm run typecheck && npm test     # 提交前三连的前两项
npm run dist                      # 产物在 release/
```

产物:Windows `AndroidControl-<ver>-setup.exe`、macOS `AndroidControl-<ver>.dmg`。

## 4. 签名 / 公证

未配置证书时仍能出**未签名**安装包(仅供本地测试;用户侧会被 SmartScreen /
Gatekeeper 拦截)。正式发布需:

### Windows 代码签名
electron-builder 读取环境变量(或在 yml 的 `win` 段配置):
```bash
export CSC_LINK=/path/to/cert.pfx
export CSC_KEY_PASSWORD=********
```

### macOS 签名 + 公证
```bash
export CSC_LINK=/path/to/DeveloperID.p12
export CSC_KEY_PASSWORD=********
# 公证(notarytool):
export APPLE_ID=you@example.com
export APPLE_APP_SPECIFIC_PASSWORD=xxxx-xxxx-xxxx-xxxx
export APPLE_TEAM_ID=XXXXXXXXXX
```
- 启用了 hardened runtime,entitlements 见 [`build/entitlements.mac.plist`](../build/entitlements.mac.plist)(为随包 adb/fastboot 子进程开放 JIT/库校验例外)。
- **随包二进制必须一并签名**:electron-builder 会对 app 内的可执行文件签名,
  但请确认 `resources/bin/mac/*` 也被纳入(必要时在 CI 里 `codesign` 预处理)。
- 未公证的 dmg 在新机器上会被 Gatekeeper 拦。

## 5. 自动更新发布

1. 改 `electron-builder.yml` 的 `publish.url` 指向你的发布主机(或换 `provider: github`)。
2. `npm run dist` 会同时产出 `latest.yml`/`latest-mac.yml` 与安装包。
3. 把安装包 + `*.yml` + blockmap 上传到该 `url`。
4. 用户端启动后 `setupAutoUpdate()` 自动检查、后台下载、退出时安装。

> 渠道未配置时自动更新静默跳过,不影响使用。

## 6. 待办 / 注意

- 证书与公证账号属发布前置,提前安排(见 DEVELOPMENT.md §13 风险)。
- `process.resourcesPath` 仅在打包态存在,故 `dev` 下随包查找自动回退到 PATH/环境变量。
- 真机冒烟:至少 1 Pixel + 1 小米,覆盖监控/文件/装机/镜像。
