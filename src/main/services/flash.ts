/**
 * Partition flashing / format / extract — the destructive end of the toolbox.
 *
 * fastboot commands run against a device already in bootloader/fastbootd mode;
 * `adb sideload` runs in recovery sideload mode; partition extraction uses a
 * root `dd` + pull. Every function returns the raw ShellResult so the UI can
 * show the device's own output. Guarding/confirmation is the caller's job — by
 * the time we get here the user has confirmed a destructive action.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { AdbClient } from "../adb/AdbClient.js";
import { resolveFastbootPath } from "../bin.js";
import type { ShellResult, TransferResult } from "../../shared/types.js";

const execFileAsync = promisify(execFile);
const REMOTE_TMP = "/data/local/tmp";

/** Reboot targets reachable via fastboot. */
export type FlashRebootTarget = "system" | "bootloader" | "fastbootd";

export class FlashService {
  constructor(
    private readonly adb: AdbClient,
    private readonly fastbootPath: string = resolveFastbootPath(),
  ) {}

  /** Serials currently in fastboot/bootloader mode (`fastboot devices`). */
  async fastbootDevices(): Promise<string[]> {
    const res = await this.fastboot([], ["devices"], 8_000);
    return res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/)[0] ?? "")
      .filter((s) => s.length > 0);
  }

  flash(serial: string, partition: string, imagePath: string): Promise<ShellResult> {
    return this.fastboot(serial, ["flash", safePartition(partition), imagePath], 600_000);
  }

  erase(serial: string, partition: string): Promise<ShellResult> {
    return this.fastboot(serial, ["erase", safePartition(partition)]);
  }

  format(serial: string, partition: string): Promise<ShellResult> {
    return this.fastboot(serial, ["format", safePartition(partition)]);
  }

  fastbootReboot(serial: string, target: FlashRebootTarget): Promise<ShellResult> {
    const args =
      target === "bootloader"
        ? ["reboot", "bootloader"]
        : target === "fastbootd"
          ? ["reboot", "fastboot"]
          : ["reboot"];
    return this.fastboot(serial, args);
  }

  /** Stream an OTA zip to a device in recovery sideload mode. */
  sideload(serial: string, zipPath: string): Promise<ShellResult> {
    return this.adb.exec(["-s", serial, "sideload", zipPath], { timeoutMs: 1_200_000 });
  }

  /**
   * Extract a named partition to a local file: root `dd` to a temp image, pull
   * it, then clean up. Requires root + a by-name block device.
   */
  async extractPartition(
    serial: string,
    partition: string,
    localPath: string,
  ): Promise<TransferResult> {
    const p = safePartition(partition);
    const remote = `${REMOTE_TMP}/${p}.img`;
    const dd = await this.adb.shell(
      serial,
      `su -c 'dd if=/dev/block/by-name/${p} of=${remote}'`,
      600_000,
    );
    if (dd.code !== 0) {
      return { ok: false, message: dd.stderr.trim() || "dd 失败(需要 root 且分区存在)" };
    }
    const pull = await this.adb.exec(["-s", serial, "pull", remote, localPath], {
      timeoutMs: 600_000,
    });
    await this.adb.shell(serial, `su -c 'rm -f ${remote}'`).catch(() => {});
    return pull.code === 0
      ? { ok: true, message: `已提取 ${p} → ${localPath}` }
      : { ok: false, message: pull.stderr.trim() || "拉取失败" };
  }

  private async fastboot(
    serial: string | string[],
    args: string[],
    timeoutMs = 120_000,
  ): Promise<ShellResult> {
    const sel = Array.isArray(serial) ? serial : serial ? ["-s", serial] : [];
    try {
      const { stdout, stderr } = await execFileAsync(this.fastbootPath, [...sel, ...args], {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
      });
      return { stdout, stderr, code: 0 };
    } catch (err) {
      const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string };
      if (e.code === "ENOENT") {
        return { stdout: "", stderr: "未找到 fastboot,请在设置中配置 platform-tools。", code: 1 };
      }
      return { stdout: e.stdout ?? "", stderr: e.stderr ?? e.message, code: typeof e.code === "number" ? e.code : 1 };
    }
  }
}

/** Partition names are device-controlled but must stay shell/argv-safe. */
export function safePartition(name: string): string {
  const n = name.trim();
  if (!/^[A-Za-z0-9._-]+$/.test(n)) throw new Error(`非法分区名:${JSON.stringify(name)}`);
  return n;
}
