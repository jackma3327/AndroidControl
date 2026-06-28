/** App (package) management over adb. */

import type { AdbClient } from "../adb/AdbClient.js";
import type { AppPackage, TransferResult } from "../../shared/types.js";

/**
 * List installed packages. When includeSystem is false, only third-party (-3).
 * `pm list packages` prints lines like "package:com.example".
 */
export async function listPackages(
  adb: AdbClient,
  serial: string,
  includeSystem: boolean,
): Promise<AppPackage[]> {
  const flag = includeSystem ? "" : "-3";
  const res = await adb.shell(serial, `pm list packages ${flag}`.trim());
  if (res.code !== 0 && !res.stdout.trim()) {
    throw new Error(res.stderr.trim() || "pm list packages failed");
  }
  const third = new Set(
    parsePackageList(
      (await adb.shell(serial, "pm list packages -3")).stdout,
    ),
  );
  return parsePackageList(res.stdout)
    .map((packageName) => ({
      packageName,
      system: includeSystem ? !third.has(packageName) : false,
    }))
    .sort((a, b) => a.packageName.localeCompare(b.packageName));
}

export function parsePackageList(stdout: string): string[] {
  const out: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^package:(.+)$/.exec(line.trim());
    if (m && m[1]) out.push(m[1].trim());
  }
  return out;
}

/** Install (or reinstall, -r) an APK from the local filesystem. */
export async function install(
  adb: AdbClient,
  serial: string,
  apkPath: string,
): Promise<TransferResult> {
  const res = await adb.exec(["-s", serial, "install", "-r", apkPath], {
    timeoutMs: 0,
  });
  const ok = res.code === 0 && /Success/i.test(res.stdout + res.stderr);
  return {
    ok,
    message: ok
      ? "Installed successfully"
      : res.stderr.trim() || res.stdout.trim() || "install failed",
  };
}

export async function uninstall(
  adb: AdbClient,
  serial: string,
  packageName: string,
): Promise<TransferResult> {
  const res = await adb.exec(["-s", serial, "uninstall", packageName]);
  const ok = res.code === 0 && /Success/i.test(res.stdout + res.stderr);
  return {
    ok,
    message: ok ? "Uninstalled" : res.stderr.trim() || res.stdout.trim() || "uninstall failed",
  };
}
