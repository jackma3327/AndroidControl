/**
 * Power menu: reboot the device into a target mode via adb. Pure mapping from
 * our RebootTarget union onto the actual adb invocation, so the set of targets
 * stays honest and testable. "poweroff" is the odd one out — it shells out to
 * `reboot -p` rather than using an `adb reboot <arg>` form.
 */

import type { AdbClient } from "../adb/AdbClient.js";
import type { RebootTarget, ShellResult } from "../../shared/types.js";

/** adb argv (after `-s <serial>`) for each reboot target. */
export function rebootArgs(target: RebootTarget): string[] {
  switch (target) {
    case "system":
      return ["reboot"];
    case "bootloader":
      return ["reboot", "bootloader"];
    case "fastbootd":
      return ["reboot", "fastboot"];
    case "recovery":
      return ["reboot", "recovery"];
    case "sideload":
      return ["reboot", "sideload"];
    case "edl":
      return ["reboot", "edl"];
    case "poweroff":
      return ["shell", "reboot", "-p"];
  }
}

export function reboot(
  adb: AdbClient,
  serial: string,
  target: RebootTarget,
): Promise<ShellResult> {
  return adb.exec(["-s", serial, ...rebootArgs(target)], { timeoutMs: 10_000 });
}
