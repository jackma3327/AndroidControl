/**
 * Thin wrapper around the `fastboot` binary — the capability primitive the
 * RootOrchestrator's "fastboot" calls bind to. Like AdbClient, we shell out to
 * the reference binary (resolved via the bundled-binary precedence) rather than
 * reimplementing the protocol. Kept minimal and IO-only; the orchestration
 * logic that uses it is what's unit-tested (against a mock of this surface).
 *
 * Not yet wired to a UI button: executing root needs the boot-image pipeline
 * (DEVELOPMENT.md 10.5) and Magisk integration, which land in later milestones.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { resolveFastbootPath } from "../bin.js";

const execFileAsync = promisify(execFile);

export class FastbootService {
  constructor(private readonly fastbootPath: string = resolveFastbootPath()) {}

  /** Read a bootloader variable, e.g. `unlocked` or `current-slot`. */
  async getvar(serial: string, name: string): Promise<string> {
    // fastboot prints getvar results on stderr as "name: value".
    const { stderr } = await this.run(serial, ["getvar", name]);
    const m = new RegExp(`^${name}:\\s*(.*)$`, "m").exec(stderr);
    return m?.[1]?.trim() ?? "";
  }

  rebootBootloader(serial: string): Promise<void> {
    return this.void(serial, ["reboot", "bootloader"]);
  }

  /** Unlock the bootloader. Wipes user data; never call without confirmation. */
  unlock(serial: string): Promise<void> {
    return this.void(serial, ["flashing", "unlock"]);
  }

  flashBoot(serial: string, partition: string, imagePath: string): Promise<void> {
    return this.void(serial, ["flash", partition, imagePath]);
  }

  reboot(serial: string): Promise<void> {
    return this.void(serial, ["reboot"]);
  }

  private async void(serial: string, args: string[]): Promise<void> {
    await this.run(serial, args);
  }

  private run(serial: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
    return execFileAsync(this.fastbootPath, ["-s", serial, ...args], {
      timeout: 120_000,
      windowsHide: true,
    });
  }
}
