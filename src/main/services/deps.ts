/**
 * External-dependency detection for the settings panel. Probes the binaries the
 * app shells out to (adb, fastboot, scrcpy-server) using the same resolution as
 * the rest of the app (bin.ts), and reports path/version/status plus per-OS
 * install guidance. Probing is best-effort and time-boxed so a hung binary
 * can't stall the UI.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

import { resolveAdbPath, resolveFastbootPath, resolveServerJar } from "../bin.js";
import type { DependencyReport, DependencyStatus, OsKey } from "../../shared/types.js";

function osKey(): OsKey {
  switch (process.platform) {
    case "darwin":
      return "mac";
    case "win32":
      return "win";
    case "linux":
      return "linux";
    default:
      return "other";
  }
}

const INSTALL = {
  adb: {
    mac: "brew install --cask android-platform-tools",
    win: "winget install Google.PlatformTools  (或下载 platform-tools 解压后加入 PATH)",
    linux: "sudo apt install adb  (或发行版对应的 android-tools)",
  },
  fastboot: {
    mac: "brew install --cask android-platform-tools  (含 fastboot)",
    win: "随 Google.PlatformTools 一起安装",
    linux: "sudo apt install fastboot  (或 android-tools)",
  },
  scrcpy: {
    mac: "已随仓库放置 resources/bin/mac/scrcpy-server (v2.4)；如缺失：从 scrcpy v2.4 releases 下载 scrcpy-server-v2.4 放到该路径，或设 SCRCPY_SERVER_JAR",
    win: "下载 scrcpy v2.4 的 scrcpy-server 放到 resources/bin/win/，或设 SCRCPY_SERVER_JAR",
    linux: "下载 scrcpy v2.4 的 scrcpy-server 放到 resources/bin/linux/，或设 SCRCPY_SERVER_JAR",
  },
} as const;

/**
 * Run `bin <args>` and return its first stdout line as a version, time-boxed.
 * Resolves found=false (never rejects) on spawn error / non-zero / timeout.
 */
function probe(
  bin: string,
  args: string[],
  timeoutMs = 5000,
): Promise<{ found: boolean; version?: string; detail?: string }> {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (r: { found: boolean; version?: string; detail?: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      finish({ found: false, detail: e instanceof Error ? e.message : String(e) });
      return;
    }

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ found: false, detail: "探测超时" });
    }, timeoutMs);

    child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
    child.on("error", (e) => finish({ found: false, detail: e.message }));
    child.on("close", (code) => {
      const firstLine = out.split(/\r?\n/).find((l) => l.trim());
      finish(
        code === 0
          ? { found: true, version: firstLine?.trim() }
          : { found: false, detail: `退出码 ${code}` },
      );
    });
  });
}

export async function checkDependencies(): Promise<DependencyReport> {
  const adbPath = resolveAdbPath();
  const fastbootPath = resolveFastbootPath();
  const jar = resolveServerJar();
  const scrcpyVersion = process.env["SCRCPY_SERVER_VERSION"]?.trim() || "2.4";

  const [adb, fastboot] = await Promise.all([
    probe(adbPath, ["version"]),
    probe(fastbootPath, ["--version"]),
  ]);

  const deps: DependencyStatus[] = [
    {
      id: "adb",
      label: "ADB (Android Platform Tools)",
      required: true,
      found: adb.found,
      path: adbPath,
      version: adb.version,
      detail: adb.found ? undefined : adb.detail ?? "未找到，设备发现/文件/应用等核心功能依赖它。",
      install: INSTALL.adb,
    },
    {
      id: "fastboot",
      label: "fastboot (刷机 / Root)",
      required: false,
      found: fastboot.found,
      path: fastbootPath,
      version: fastboot.version,
      detail: fastboot.found ? undefined : fastboot.detail ?? "仅刷机/解锁 Bootloader 时需要。",
      install: INSTALL.fastboot,
    },
    {
      id: "scrcpy-server",
      label: "scrcpy-server (屏幕镜像)",
      required: false,
      found: !!jar && existsSync(jar),
      path: jar,
      version: scrcpyVersion,
      detail:
        jar && existsSync(jar)
          ? `已配置，期望版本 ${scrcpyVersion}（与二进制版本必须一致，否则握手失败）。`
          : "未配置；镜像功能不可用。需 v2.4 的 scrcpy-server 二进制。",
      install: INSTALL.scrcpy,
    },
  ];

  return { os: osKey(), deps };
}
