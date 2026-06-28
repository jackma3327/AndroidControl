# AndroidControl

面向 PC 的 Android 设备管理与群控工作台(Electron + React + TypeScript)。
通过 ADB 监控连接到电脑的安卓设备、查看信息、传文件、管理应用,并为
刷机 / Root 工作流提供工具(payload 检查器、ADB Shell)。

## 快速开始

```bash
npm install            # 安装依赖(会下载 Electron 二进制)
npm run dev            # 启动开发模式(Electron + Vite HMR)
npm run build          # 生产构建到 out/
npm test               # 运行测试
npm run typecheck      # 类型检查
```

> **需要 adb。** 应用会查找 `adb`(PATH 中),或读取环境变量
> `ANDROIDCONTROL_ADB` 指定的路径。手机需开启「USB 调试」并授权本机。

### CLI:检查 payload.bin

```bash
npm run inspect-payload -- /path/to/payload.bin
```
判定全量 / 增量并列出分区(仅读取文件头与 manifest,不读取 GB 级数据块)。

## 项目结构

```
src/
  shared/                共享类型与 IPC 契约(main / preload / renderer 三端共用)
    types.ts
    ipc.ts
  main/                  主进程(Node)
    index.ts             应用生命周期 + 窗口 + 服务装配
    ipc.ts               ipcMain 处理器注册
    adb/AdbClient.ts     adb 二进制封装(spawn,无第三方依赖)
    device/
      DeviceManager.ts   轮询 adb devices,热插拔事件
      deviceInfo.ts      批量 getprop/dumpsys 采集与解析
    services/
      files.ts           文件浏览 / push / pull
      apps.ts            应用列出 / 安装 / 卸载
      payload/           payload.bin manifest 解析器(零依赖)
  preload/index.ts       contextBridge,暴露 window.api(信任边界)
  renderer/              UI(React)
    App.tsx              设备侧栏 + Tab 布局
    tabs/                信息 / 文件 / 应用 / 高级(Root)
```

## 已实现(M0 + M1/M2 核心)

- ✅ 设备发现与监控(轮询 + 变更事件)、信息面板(系统/电池/存储/内存/屏幕/指纹/Bootloader 状态)
- ✅ 文件浏览与导出(pull),应用列出 / 卸载
- ✅ payload.bin 检查器(全量/增量判定 + 分区表),ADB Shell
- ✅ 类型安全的 IPC 边界,contextIsolation

## 路线图(架构已预留接口)

- ⏳ scrcpy 屏幕镜像与操控(子进程嵌入)
- ⏳ 群控:多设备网格 + 操作广播 + 批量任务队列
- ⏳ 自动化:录制回放 + 脚本引擎
- ⏳ 完整 Root 向导:解锁引导 → boot 镜像获取(payload 解包/固件库)→ Magisk 打补丁 → 刷写 → 校验/回滚(SafetyVault)
- ⏳ 打包与签名(Win EV / macOS notarization)、自动更新

## 备注

若 `npm install` 后报 *"Electron failed to install correctly"*,通常是 Electron
二进制的 postinstall 被脚本拦截策略阻止。运行 `npm approve-scripts` 放行,或
删除 `node_modules/electron` 后重新安装即可。
