/**
 * Root module management for Magisk / KernelSU / APatch. Everything goes
 * through `su -c`, so a device without root yields solution "none" and an empty
 * list. Enable/disable and removal use the standard marker files the managers
 * honour (`disable`, `remove`) under /data/adb/modules/<id>. Install delegates
 * to the manager's own CLI so its verification/extraction logic is reused.
 *
 * The text parsers are pure and unit-tested; only the IO functions touch adb.
 */

import type { AdbClient } from "../adb/AdbClient.js";
import type { RootModule, RootModuleList, RootSolution } from "../../shared/types.js";

const MODULES_DIR = "/data/adb/modules";
const MOD_SEP = "===ANDROIDCONTROL_MOD===";
const REMOTE_TMP = "/data/local/tmp";

/** Detect which root solution is present and its version. */
const DETECT_CMD =
  "su -c 'if [ -e /data/adb/magisk ]; then echo magisk $(magisk -V 2>/dev/null); " +
  "elif [ -e /data/adb/ksud ] || [ -e /data/adb/ksu ]; then echo kernelsu $(ksud -V 2>/dev/null); " +
  "elif [ -e /data/adb/ap ] || [ -e /data/adb/apd ]; then echo apatch; else echo none; fi'";

/** Dump each module's prop file plus its state markers, block-separated. */
const LIST_CMD =
  `su -c 'for d in ${MODULES_DIR}/*/; do [ -f "$d/module.prop" ] || continue; ` +
  `echo ${MOD_SEP}; echo "dir=$d"; ` +
  '[ -f "$d/disable" ] && echo "disabled=1"; ' +
  '[ -f "$d/remove" ] && echo "remove=1"; ' +
  '[ -f "$d/webroot/index.html" ] && echo "webui=1"; ' +
  `cat "$d/module.prop"; done'`;

export async function listModules(adb: AdbClient, serial: string): Promise<RootModuleList> {
  const det = await adb.shell(serial, DETECT_CMD, 8_000);
  const { solution, version } = parseDetect(det.stdout, det.stderr);
  if (solution === "none") return { solution, modules: [] };
  const res = await adb.shell(serial, LIST_CMD, 10_000);
  return { solution, version, modules: parseModules(res.stdout) };
}

/** Toggle a module by adding/removing its `disable` marker. */
export async function setModuleEnabled(
  adb: AdbClient,
  serial: string,
  id: string,
  enabled: boolean,
): Promise<void> {
  const dir = `${MODULES_DIR}/${safeId(id)}`;
  const cmd = enabled ? `rm -f ${dir}/disable` : `touch ${dir}/disable`;
  await adb.shell(serial, `su -c '${cmd}'`, 8_000);
}

/** Mark (or unmark) a module for removal on next reboot. */
export async function setModuleRemoval(
  adb: AdbClient,
  serial: string,
  id: string,
  remove: boolean,
): Promise<void> {
  const dir = `${MODULES_DIR}/${safeId(id)}`;
  const cmd = remove ? `touch ${dir}/remove` : `rm -f ${dir}/remove`;
  await adb.shell(serial, `su -c '${cmd}'`, 8_000);
}

/** Push a module zip and install it via the detected manager's CLI. */
export async function installModule(
  adb: AdbClient,
  serial: string,
  solution: RootSolution,
  localZip: string,
): Promise<string> {
  const remote = `${REMOTE_TMP}/ac_module_${Date.now()}.zip`;
  const push = await adb.exec(["-s", serial, "push", localZip, remote], { timeoutMs: 120_000 });
  if (push.code !== 0) throw new Error(`推送模块失败:${push.stderr.trim()}`);
  const cli = installCommand(solution, remote);
  const res = await adb.shell(serial, `su -c '${cli}'`, 120_000);
  await adb.shell(serial, `rm -f ${remote}`).catch(() => {});
  const out = `${res.stdout}\n${res.stderr}`.trim();
  if (res.code !== 0) throw new Error(out || "模块安装失败");
  return out;
}

/** Per-manager install command for a pushed zip. */
export function installCommand(solution: RootSolution, remoteZip: string): string {
  switch (solution) {
    case "magisk":
      return `magisk --install-module ${remoteZip}`;
    case "kernelsu":
      return `ksud module install ${remoteZip}`;
    case "apatch":
      return `apd module install ${remoteZip}`;
    case "none":
      throw new Error("未检测到 root,无法安装模块。");
  }
}

// --- pure parsers ---------------------------------------------------------

/** Parse the detect line, e.g. "magisk 27000" or "none". */
export function parseDetect(stdout: string, stderr = ""): { solution: RootSolution; version?: string } {
  // `su` missing / denied → treat as no root.
  if (/not found|permission denied|inaccessible/i.test(stderr)) return { solution: "none" };
  const line = stdout.trim().split(/\r?\n/).pop()?.trim() ?? "";
  const [word, ...rest] = line.split(/\s+/);
  const version = rest.join(" ").trim() || undefined;
  switch (word) {
    case "magisk":
      return { solution: "magisk", version };
    case "kernelsu":
      return { solution: "kernelsu", version };
    case "apatch":
      return { solution: "apatch", version };
    default:
      return { solution: "none" };
  }
}

/** Parse block-separated module dumps into structured modules, sorted by name. */
export function parseModules(text: string): RootModule[] {
  const mods: RootModule[] = [];
  for (const block of text.split(MOD_SEP)) {
    const b = block.trim();
    if (!b) continue;
    const kv = new Map<string, string>();
    let dirId = "";
    let disabled = false;
    let willRemove = false;
    let hasWebui = false;
    for (const line of b.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith("dir=")) {
        dirId = t.slice(4).replace(/\/+$/, "").split("/").pop() ?? "";
      } else if (t === "disabled=1") disabled = true;
      else if (t === "remove=1") willRemove = true;
      else if (t === "webui=1") hasWebui = true;
      else {
        const eq = t.indexOf("=");
        if (eq > 0) kv.set(t.slice(0, eq).trim(), t.slice(eq + 1).trim());
      }
    }
    const id = kv.get("id") || dirId;
    if (!id) continue;
    mods.push({
      id,
      name: kv.get("name") || id,
      version: kv.get("version"),
      versionCode: kv.get("versionCode"),
      author: kv.get("author"),
      description: kv.get("description"),
      disabled,
      willRemove,
      hasWebui,
    });
  }
  return mods.sort((a, b) => a.name.localeCompare(b.name));
}

/** Allow only filesystem-safe module ids to reach a shell path. */
function safeId(id: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error(`非法模块 id:${JSON.stringify(id)}`);
  return id;
}
