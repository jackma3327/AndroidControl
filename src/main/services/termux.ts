/**
 * One-tap Termux deployment (automation).
 *
 * Drives a fixed pipeline on a single device: install the Termux APK, push the
 * user's script to a shell-readable path, optionally stage host-downloaded
 * artifacts, launch Termux, wait out the first-run bootstrap, then inject a
 * single `bash <script>` line via simulated keystrokes.
 *
 * Why this shape (no root assumed):
 *  - The script body is pushed as a file and run by name, so the only thing we
 *    type into the terminal is one fixed, space-light line — sidestepping the
 *    `input text` quoting/charset minefield.
 *  - `/data/local/tmp` is traversable by other uids (0771), so Termux can read
 *    a world-readable (chmod 644) file there without storage permissions.
 *
 * Fragile by nature: the bootstrap wait is a timed guess — adb can't reliably
 * observe "terminal ready". On rooted devices a future path can write
 * termux.properties + use the RUN_COMMAND intent for a deterministic flow.
 *
 * The plan/labels and the keystroke encoding are pure and unit-tested; the
 * executor owns the adb/fs side effects.
 */

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AdbClient } from "../adb/AdbClient.js";
import type {
  TermuxArtifactSpec,
  TermuxDeploySpec,
  TermuxRunSpec,
  TermuxStep,
} from "../../shared/types.js";
import { install } from "./apps.js";
import { push } from "./files.js";

export const DEFAULT_PACKAGE = "com.termux";
export const DEFAULT_LAUNCH_WAIT_SEC = 40;
/** Run pipeline default wait — Termux is usually already up, so short. */
export const DEFAULT_RUN_WAIT_SEC = 5;
/** Shell-readable drop path; basename is fixed so the remote path is known. */
export const REMOTE_SCRIPT = "/data/local/tmp/androidcontrol-termux.sh";

export function termuxPackage(spec: TermuxDeploySpec): string {
  return spec.packageName?.trim() || DEFAULT_PACKAGE;
}

/** Launch the app's launcher activity without knowing its class name. */
export function launchCommand(pkg: string): string {
  return `monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`;
}

/**
 * Encode a line for `adb shell input text`. The on-device `input` splits on
 * spaces unless they're written as `%s`; we keep the payload to that one case
 * (callers pass a deliberately simple `bash <path>` line). Pure.
 */
export function toInputText(line: string): string {
  return line.replace(/ /g, "%s");
}

/** The single command we type into the freshly-opened Termux session. */
export function injectLine(remoteScript = REMOTE_SCRIPT): string {
  return `bash ${remoteScript}`;
}

/** The ordered, all-pending step list — pure, also used to seed the UI. */
export function buildPlan(spec: TermuxDeploySpec): TermuxStep[] {
  const waitSec = spec.launchWaitSec ?? DEFAULT_LAUNCH_WAIT_SEC;
  const step = (id: string, label: string): TermuxStep => ({ id, label, status: "pending" });
  return [
    step("install", "安装 Termux APK"),
    step("push", "推送脚本到设备"),
    step("chmod", "赋予脚本可读权限"),
    step("launch", "启动 Termux"),
    step("wait", `等待首启 bootstrap(${waitSec}s)`),
    step("inject", "键入命令并回车"),
  ];
}

/**
 * Run the deploy pipeline, reporting the whole step list on every transition.
 * Stops at the first failed step (later steps are marked "skipped"). The script
 * is written to a temp file named so its pushed basename matches REMOTE_SCRIPT.
 */
export async function deployTermux(
  adb: AdbClient,
  spec: TermuxDeploySpec,
  onProgress: (steps: TermuxStep[]) => void,
): Promise<TermuxStep[]> {
  const steps = buildPlan(spec);
  const pkg = termuxPackage(spec);
  const waitMs = (spec.launchWaitSec ?? DEFAULT_LAUNCH_WAIT_SEC) * 1000;

  const byId = new Map(steps.map((s) => [s.id, s]));
  const emit = (): void => onProgress(steps.map((s) => ({ ...s })));
  const fail = (step: TermuxStep, detail: string): TermuxStep[] => {
    step.status = "error";
    step.detail = detail;
    for (const s of steps) if (s.status === "pending") s.status = "skipped";
    emit();
    return steps;
  };
  const run = async (id: string, fn: () => Promise<string>): Promise<boolean> => {
    const step = byId.get(id)!;
    step.status = "running";
    emit();
    try {
      step.detail = await fn();
      step.status = "success";
      emit();
      return true;
    } catch (e) {
      fail(step, e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  // 1. Install the APK.
  if (
    !(await run("install", async () => {
      const r = await install(adb, spec.serial, spec.apkPath);
      if (!r.ok) throw new Error(r.message);
      return r.message;
    }))
  ) {
    return steps;
  }

  // 2. Stage the script at a deterministic shell-readable path.
  const localScript = path.join(os.tmpdir(), path.basename(REMOTE_SCRIPT));
  if (
    !(await run("push", async () => {
      try {
        await fs.writeFile(localScript, normalizeScript(spec.script), "utf8");
        const r = await push(adb, spec.serial, localScript, path.posix.dirname(REMOTE_SCRIPT));
        if (!r.ok) throw new Error(r.message);
        return r.message;
      } finally {
        await fs.rm(localScript, { force: true }).catch(() => undefined);
      }
    }))
  ) {
    return steps;
  }

  // 3. Make it world-readable so Termux (a different uid) can bash it.
  if (
    !(await run("chmod", async () => {
      const r = await adb.shell(spec.serial, `chmod 644 ${REMOTE_SCRIPT}`);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `chmod exit ${r.code}`);
      return "chmod 644";
    }))
  ) {
    return steps;
  }

  // 4. Bring Termux to the foreground.
  if (
    !(await run("launch", async () => {
      const r = await adb.shell(spec.serial, launchCommand(pkg));
      if (r.code !== 0) throw new Error(r.stderr.trim() || `launch exit ${r.code}`);
      return "launched";
    }))
  ) {
    return steps;
  }

  // 5. Timed wait for the bootstrap install to settle (best-effort).
  if (!(await run("wait", async () => {
    await sleep(waitMs);
    return `waited ${Math.round(waitMs / 1000)}s`;
  }))) {
    return steps;
  }

  // 6. Type the launcher line and press Enter.
  await run("inject", async () => {
    const text = await adb.shell(spec.serial, `input text ${toInputText(injectLine())}`);
    if (text.code !== 0) throw new Error(text.stderr.trim() || `input text exit ${text.code}`);
    const enter = await adb.shell(spec.serial, "input keyevent 66");
    if (enter.code !== 0) throw new Error(enter.stderr.trim() || `keyevent exit ${enter.code}`);
    return "已键入 bash 脚本并回车";
  });

  return steps;
}

/** Ordered step list for the run pipeline (deploy minus install). Pure. */
export function buildRunPlan(spec: TermuxRunSpec): TermuxStep[] {
  const waitSec = spec.launchWaitSec ?? DEFAULT_RUN_WAIT_SEC;
  const artifacts = termuxArtifacts(spec);
  const step = (id: string, label: string): TermuxStep => ({ id, label, status: "pending" });
  return [
    step("push", "推送脚本到设备"),
    step("chmod", "赋予脚本可读权限"),
    ...(artifacts.length > 0 ? [step("artifacts", `预置安装资源(${artifacts.length}个)`)] : []),
    step("launch", "切到 Termux 前台"),
    step("wait", `等待 Termux 就绪(${waitSec}s)`),
    step("inject", "键入命令并回车"),
  ];
}

/**
 * Run a script inside an already-installed Termux: stage it at a shell-readable
 * path, bring Termux to the foreground, wait briefly, then type one `bash
 * <path>` line + Enter. When requested, host-downloaded artifacts are pushed
 * before launch so the script can consume them from /data/local/tmp. Same
 * fragile keystroke trick as the deploy; assumes Termux is installed and the
 * terminal is at a fresh prompt.
 */
export async function runTermuxScript(
  adb: AdbClient,
  spec: TermuxRunSpec,
  onProgress: (steps: TermuxStep[]) => void,
): Promise<TermuxStep[]> {
  const steps = buildRunPlan(spec);
  const pkg = spec.packageName?.trim() || DEFAULT_PACKAGE;
  const waitMs = (spec.launchWaitSec ?? DEFAULT_RUN_WAIT_SEC) * 1000;
  const artifacts = termuxArtifacts(spec);

  const byId = new Map(steps.map((s) => [s.id, s]));
  const emit = (): void => onProgress(steps.map((s) => ({ ...s })));
  const run = async (id: string, fn: () => Promise<string>): Promise<boolean> => {
    const step = byId.get(id)!;
    step.status = "running";
    emit();
    try {
      step.detail = await fn();
      step.status = "success";
      emit();
      return true;
    } catch (e) {
      step.status = "error";
      step.detail = e instanceof Error ? e.message : String(e);
      for (const s of steps) if (s.status === "pending") s.status = "skipped";
      emit();
      return false;
    }
  };

  const localScript = path.join(os.tmpdir(), path.basename(REMOTE_SCRIPT));
  if (
    !(await run("push", async () => {
      try {
        await fs.writeFile(localScript, normalizeScript(spec.script), "utf8");
        const r = await push(adb, spec.serial, localScript, path.posix.dirname(REMOTE_SCRIPT));
        if (!r.ok) throw new Error(r.message);
        return r.message;
      } finally {
        await fs.rm(localScript, { force: true }).catch(() => undefined);
      }
    }))
  ) {
    return steps;
  }

  if (
    !(await run("chmod", async () => {
      const r = await adb.shell(spec.serial, `chmod 644 ${REMOTE_SCRIPT}`);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `chmod exit ${r.code}`);
      return "chmod 644";
    }))
  ) {
    return steps;
  }

  if (
    artifacts.length > 0 &&
    !(await run("artifacts", async () => stageTermuxArtifacts(adb, spec.serial, artifacts)))
  ) {
    return steps;
  }

  if (
    !(await run("launch", async () => {
      const r = await adb.shell(spec.serial, launchCommand(pkg));
      if (r.code !== 0) throw new Error(r.stderr.trim() || `launch exit ${r.code}`);
      return "已切到前台";
    }))
  ) {
    return steps;
  }

  if (
    !(await run("wait", async () => {
      await sleep(waitMs);
      return `waited ${Math.round(waitMs / 1000)}s`;
    }))
  ) {
    return steps;
  }

  await run("inject", async () => {
    const text = await adb.shell(spec.serial, `input text ${toInputText(injectLine())}`);
    if (text.code !== 0) throw new Error(text.stderr.trim() || `input text exit ${text.code}`);
    const enter = await adb.shell(spec.serial, "input keyevent 66");
    if (enter.code !== 0) throw new Error(enter.stderr.trim() || `keyevent exit ${enter.code}`);
    return "已键入 bash 脚本并回车";
  });

  return steps;
}

/** Ensure the script ends with a newline so the bash invocation runs cleanly. */
export function normalizeScript(body: string): string {
  const trimmed = body.replace(/\r\n/g, "\n").trimEnd();
  return trimmed === "" ? "\n" : `${trimmed}\n`;
}

function termuxArtifacts(spec: TermuxRunSpec): TermuxArtifactSpec[] {
  return (spec.artifacts ?? []).filter((artifact) => artifact.url.trim() && artifact.remotePath.trim());
}

async function stageTermuxArtifacts(
  adb: AdbClient,
  serial: string,
  artifacts: TermuxArtifactSpec[],
): Promise<string> {
  const staged: string[] = [];
  const warnings: string[] = [];
  for (const artifact of artifacts) {
    const remotePath = artifact.remotePath.trim();
    const remoteName = path.posix.basename(remotePath);
    let tmpDir: string | null = null;
    try {
      const remoteDir = path.posix.dirname(remotePath);
      if (!remoteName || remoteName === "." || remoteName === "/") {
        throw new Error(`invalid artifact remote path: ${remotePath}`);
      }

      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "androidcontrol-termux-artifact-"));
      const localPath = path.join(tmpDir, remoteName);
      await downloadToFile(artifact.url.trim(), localPath);

      const pushed = await push(adb, serial, localPath, remoteDir);
      if (!pushed.ok) throw new Error(pushed.message);

      const chmod = await adb.shell(serial, `chmod 644 ${shellQuote(remotePath)}`);
      if (chmod.code !== 0) throw new Error(chmod.stderr.trim() || `artifact chmod exit ${chmod.code}`);

      staged.push(remoteName);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      warnings.push(`${remoteName || remotePath}: ${detail}`);
    } finally {
      if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  if (warnings.length === 0) return `已预置 ${staged.join(", ")}`;
  if (staged.length > 0) {
    return `已预置 ${staged.join(", ")}; 部分预置失败,继续执行: ${warnings.join("; ")}`;
  }
  return `预置失败,继续执行: ${warnings.join("; ")}`;
}

async function downloadToFile(url: string, localPath: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10 * 60 * 1000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
    await fs.writeFile(localPath, Buffer.from(await response.arrayBuffer()));
  } finally {
    clearTimeout(timeout);
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
