# 随包二进制(extraResources)

打包时本目录的内容会被放进安装包的 `resources/bin/`,运行时由
`src/main/bin.ts` 通过 `process.resourcesPath/bin` 优先查找(优先级:
环境变量覆盖 → 此处随包二进制 → PATH)。

electron-builder 按平台取 `resources/bin/${os}`(`mac` / `win` / `linux`),
请把对应平台的二进制放进同名子目录:

```
resources/bin/
├─ mac/
│  ├─ adb
│  ├─ fastboot
│  └─ scrcpy-server          # 与 SCRCPY_SERVER_VERSION 严格匹配的版本
├─ win/
│  ├─ adb.exe
│  ├─ fastboot.exe
│  └─ scrcpy-server
└─ linux/
   ├─ adb
   ├─ fastboot
   └─ scrcpy-server
```

二进制不入库(见 `.gitignore`),由发布流程在打包前放置。macOS 下随包二进制
需与主程序一并签名/公证,详见 `docs/PACKAGING.md`。
