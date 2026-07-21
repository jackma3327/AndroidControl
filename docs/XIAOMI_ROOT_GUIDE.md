# 小米手机 Windows / Mac 解锁与 Magisk Root 操作手册

更新时间:2026-07-01

本文记录小米手机刷 root 的完整流程,覆盖 Windows 与 macOS 两种电脑环境。当前实测目标设备:

| 项 | 值 |
|---|---|
| 设备 serial | `350b1969` |
| 型号 | `M2011K2C` |
| 设备代号 | `venus` |
| 系统 | Android 12 / SDK 31 |
| MIUI | `V13.0.9.0.SKBCNXM` |
| CPU ABI | `arm64-v8a` |
| 当前槽位 | `_a` |
| Bootloader | `locked` |
| Verified Boot | `green` |
| 当前 root | 无 `su` |
| Root 分区 | `boot_a` / `boot_b`,未发现 `init_boot` |

重要结论:

1. 这台 `venus` 理论上可以 root,但必须先解锁 bootloader。
2. 解锁 bootloader 会清空手机数据。
3. 这台 Android 12 设备没有 `init_boot` 分区,Magisk 修补目标是 `boot.img`。
4. Mac 可以完成 `adb` / `fastboot` / Magisk patched boot 刷入,但小米官方 Mi Unlock 解锁工具通常需要 Windows。
5. 必须使用与当前系统版本严格匹配的 `boot.img`,不要随便刷其他版本镜像。

官方风险说明:

- 小米 Bootloader FAQ: https://www.mi.com/global/support/faq/details/KA-07238/
- 小米 Bootloader 解锁风险说明: https://www.mi.com/global/support/faq/details/KA-533394/

---

## 1. 风险与前置条件

### 1.1 风险

Root / 解锁 bootloader 前必须接受以下风险:

1. 手机数据会被清空,先备份照片、文件、账号、聊天记录、验证码恢复方式。
2. 解锁后设备安全性降低,恶意软件更容易获取敏感权限。
3. 部分银行、支付、游戏、企业管控 App 可能检测 root 或 unlocked bootloader 后拒绝运行。
4. 刷错 `boot.img` 可能 bootloop,需要 fastboot 刷回原始 boot 恢复。
5. 官方保修、系统 OTA、设备安全状态可能受影响。

### 1.2 手机侧准备

1. 电量建议 60% 以上。
2. 备份全部数据。
3. 登录小米账号。
4. 插入 SIM 卡并尽量使用移动数据完成绑定。
5. 打开开发者选项:

```text
设置 -> 我的设备 -> 全部参数 -> 连点 MIUI 版本
```

6. 在开发者选项中开启:

```text
OEM 解锁
USB 调试
```

7. 进入:

```text
开发者选项 -> 设备解锁状态 / Mi Unlock status
```

点击绑定账号和设备。

说明:

- 小米官方 FAQ 提到需要在开发者选项中绑定账号和设备,并进入 fastboot 用 Xiaomi unlock tool 解锁。
- 官方 FAQ 同时提到有效 SIM 卡、等待期、账号限制、解锁次数限制等条件。实际以 Mi Unlock 工具和手机端提示为准。

---

## 2. 当前设备状态检查

在仓库或任意终端运行:

```bash
adb devices -l
adb -s 350b1969 shell getprop ro.product.model
adb -s 350b1969 shell getprop ro.product.device
adb -s 350b1969 shell getprop ro.build.version.release
adb -s 350b1969 shell getprop ro.miui.ui.version.name
adb -s 350b1969 shell getprop ro.build.version.incremental
```

检查 bootloader/root 状态:

```bash
adb -s 350b1969 shell getprop ro.boot.flash.locked
adb -s 350b1969 shell getprop ro.boot.vbmeta.device_state
adb -s 350b1969 shell getprop ro.boot.verifiedbootstate
adb -s 350b1969 shell su -c id
```

当前设备预期输出类似:

```text
ro.boot.flash.locked = 1
ro.boot.vbmeta.device_state = locked
ro.boot.verifiedbootstate = green
su: inaccessible or not found
```

检查是否使用 `boot` 或 `init_boot`:

```bash
adb -s 350b1969 shell 'ls -l /dev/block/by-name/boot* /dev/block/by-name/init_boot* 2>/dev/null'
```

当前设备只看到:

```text
/dev/block/by-name/boot_a
/dev/block/by-name/boot_b
```

因此后续修补 `boot.img`,不是 `init_boot.img`。

---

## 3. Windows 解锁 Bootloader

小米官方 Mi Unlock 工具通常是 Windows 路线。Windows 是最稳的解锁环境。

### 3.1 Windows 准备

1. 安装 Android platform-tools,或使用 Mi Unlock 自带驱动。
2. 下载官方 Mi Unlock 工具:

```text
https://en.miui.com/unlock/
```

如果页面跳转或不可用,从小米社区/小米官方支持页面进入最新入口。

3. Windows 登录与手机相同的小米账号。
4. 使用质量稳定的数据线,不要只支持充电的线。

### 3.2 手机进入 fastboot

方式一:ADB 进入:

```bash
adb -s 350b1969 reboot bootloader
```

方式二:手动进入:

```text
关机 -> 按住 音量下 + 电源键
```

Windows 侧确认设备:

```bash
fastboot devices
```

### 3.3 使用 Mi Unlock 解锁

1. 打开 Mi Unlock。
2. 登录与手机一致的小米账号。
3. 确认 fastboot 设备被识别。
4. 点击 Unlock。
5. 如果提示等待时间,按提示等待。等待期间:
   - 不要退出手机小米账号。
   - 不要恢复出厂。
   - 不要重新绑定其他账号。
   - 尽量保持 SIM 卡和网络正常使用。
6. 等待期结束后再次进入 fastboot,重新运行 Mi Unlock。

成功后手机会清空并重启。

### 3.4 解锁后确认状态

解锁完成并重新设置手机后,连接电脑:

```bash
adb devices -l
adb -s 350b1969 shell getprop ro.boot.vbmeta.device_state
adb -s 350b1969 shell getprop ro.boot.verifiedbootstate
```

或者进入 fastboot:

```bash
adb -s 350b1969 reboot bootloader
fastboot getvar unlocked
fastboot getvar current-slot
fastboot reboot
```

预期 `unlocked` 为 `yes` 或设备状态显示 unlocked。

---

## 4. Mac 解锁与刷 Root 的实际路线

### 4.1 Mac 能做什么

当前 Mac 已确认有:

```bash
/opt/homebrew/bin/adb
/opt/homebrew/bin/fastboot
```

Mac 可以执行:

1. ADB 设备检查。
2. 进入 fastboot。
3. `fastboot getvar current-slot`。
4. 刷入 Magisk 修补后的 `boot.img`。
5. 刷回原始 `boot.img` 恢复。

### 4.2 Mac 不能稳定做什么

Mi Unlock 官方工具通常没有原生 macOS 版本。因此 bootloader 解锁建议:

1. 借一台 Windows 电脑完成 Mi Unlock。
2. 或在 Mac 上使用 Windows 虚拟机:
   - Parallels
   - VMware Fusion
   - UTM

虚拟机注意事项:

1. 必须把手机 USB 直通给 Windows 虚拟机。
2. Apple Silicon Mac + Windows ARM 虚拟机可能遇到驱动或 USB 枚举不稳定。
3. 如果 Mi Unlock 报无法获取设备信息,优先换 Windows 真机、换线、换 USB 口。

推荐实际组合:

```text
Windows 真机完成 bootloader 解锁
Mac 完成 boot.img 提取、Magisk patch、fastboot flash
```

---

## 5. 获取匹配的 boot.img

Root 成功率最高的关键是使用当前系统版本匹配的 `boot.img`。

当前设备:

```text
venus / V13.0.9.0.SKBCNXM
```

### 5.1 下载匹配 ROM

优先下载与当前版本完全一致的官方 fastboot ROM:

```text
V13.0.9.0.SKBCNXM
```

注意:

1. 不要使用 recovery OTA 包里的不完整镜像,除非明确知道如何从 payload 提取。
2. 不要使用其他区域、其他版本、其他设备代号的 boot。
3. 不要降级系统版本,避免 anti-rollback / AVB 风险。

### 5.2 解压 fastboot ROM

fastboot ROM 常见格式:

```text
venus_images_V13.0.9.0.SKBCNXM_*.tgz
```

在 Mac / Linux:

```bash
tar -xzf venus_images_V13.0.9.0.SKBCNXM_*.tgz
find . -name boot.img
```

在 Windows:

1. 用 7-Zip 解压 `.tgz`。
2. 再解压得到的 `.tar`。
3. 在解压目录里找到 `images/boot.img`。

保留原始 `boot.img`,后面恢复会用。

---

## 6. 用 Magisk 修补 boot.img

### 6.1 安装 Magisk

1. 下载 Magisk APK。
2. 安装到已经解锁 bootloader 的手机。
3. 打开 Magisk。

### 6.2 推送 boot.img 到手机

Mac / Windows 都可以:

```bash
adb -s 350b1969 push boot.img /sdcard/Download/boot.img
```

### 6.3 在 Magisk 里修补

手机上操作:

```text
Magisk -> 安装 -> 选择并修补一个文件 -> 选择 /sdcard/Download/boot.img
```

Magisk 会生成类似:

```text
/sdcard/Download/magisk_patched-xxxxx.img
```

### 6.4 拉回电脑

Mac / Windows:

```bash
adb -s 350b1969 pull /sdcard/Download/magisk_patched-xxxxx.img .
```

建议重命名:

```bash
mv magisk_patched-xxxxx.img magisk_patched_venus_V13.0.9.0.SKBCNXM.img
```

---

## 7. Mac 刷入 Magisk patched boot

确认当前槽位:

```bash
adb -s 350b1969 reboot bootloader
fastboot devices
fastboot getvar current-slot
```

如果返回:

```text
current-slot: a
```

刷入:

```bash
fastboot flash boot_a magisk_patched_venus_V13.0.9.0.SKBCNXM.img
fastboot reboot
```

如果返回:

```text
current-slot: b
```

刷入:

```bash
fastboot flash boot_b magisk_patched_venus_V13.0.9.0.SKBCNXM.img
fastboot reboot
```

也可以在确认镜像匹配时同时刷两个槽:

```bash
fastboot flash boot_a magisk_patched_venus_V13.0.9.0.SKBCNXM.img
fastboot flash boot_b magisk_patched_venus_V13.0.9.0.SKBCNXM.img
fastboot reboot
```

更保守的做法是只刷当前槽位。

---

## 8. Windows 刷入 Magisk patched boot

Windows PowerShell / CMD 中:

```powershell
adb -s 350b1969 reboot bootloader
fastboot devices
fastboot getvar current-slot
```

当前槽是 `a`:

```powershell
fastboot flash boot_a magisk_patched_venus_V13.0.9.0.SKBCNXM.img
fastboot reboot
```

当前槽是 `b`:

```powershell
fastboot flash boot_b magisk_patched_venus_V13.0.9.0.SKBCNXM.img
fastboot reboot
```

---

## 9. 验证 Root

手机开机后打开 Magisk,确认安装状态。

电脑验证:

```bash
adb devices -l
adb -s 350b1969 shell su -c id
```

成功输出类似:

```text
uid=0(root) gid=0(root) groups=0(root) context=u:r:magisk:s0
```

如果第一次执行弹出 Magisk 授权,在手机上允许。

---

## 10. 恢复与排障

### 10.1 bootloop 或无法进入系统

进入 fastboot:

```text
音量下 + 电源键
```

刷回原始 boot。

当前槽是 `a`:

```bash
fastboot flash boot_a boot.img
fastboot reboot
```

当前槽是 `b`:

```bash
fastboot flash boot_b boot.img
fastboot reboot
```

如果不确定当前槽位:

```bash
fastboot getvar current-slot
```

### 10.2 fastboot 看不到设备

1. 换数据线。
2. 换 USB 口。
3. Mac 上确认:

```bash
fastboot devices
```

4. Windows 上安装 Mi Unlock 驱动或 platform-tools USB 驱动。
5. 虚拟机环境确认 USB 已连接到 Windows,不是连接到 macOS。

### 10.3 Mi Unlock 提示等待

按提示等待。等待期间不要:

1. 退出小米账号。
2. 换账号。
3. 恢复出厂。
4. 重新绑定设备。

### 10.4 Mi Unlock 提示账号或设备不一致

检查:

1. 手机和 Mi Unlock 是否登录同一小米账号。
2. 开发者选项中是否完成设备绑定。
3. 手机是否联网。
4. SIM 卡和移动数据是否正常。
5. 是否刚换过账号或恢复过系统。

### 10.5 Magisk 安装后没有 root

检查:

1. 是否刷入了当前正在启动的槽位。
2. `boot.img` 是否匹配当前系统版本。
3. Magisk 是否真的修补成功。
4. 手机端是否弹出了 root 授权但未允许。

重新确认槽位:

```bash
adb reboot bootloader
fastboot getvar current-slot
```

---

## 11. 建议操作顺序

面向当前 `350b1969 / venus` 设备,建议按下面顺序做:

```text
1. 备份数据
2. 手机登录小米账号
3. 开启 OEM 解锁 / USB 调试
4. 设备解锁状态中绑定账号和设备
5. Windows 真机或 Windows 虚拟机运行 Mi Unlock
6. 等待并完成 bootloader 解锁
7. 下载 V13.0.9.0.SKBCNXM 对应 fastboot ROM
8. 提取 boot.img
9. Magisk 修补 boot.img
10. Mac 使用 fastboot flash boot_a 或 boot_b
11. 开机后 adb shell su -c id 验证
```

在没有完成 bootloader 解锁前,不要执行 `fastboot flash`。locked 状态下刷写 boot 分区会失败,强行尝试没有意义。
