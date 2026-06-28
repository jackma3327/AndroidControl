/**
 * Translates a {@link BatchTaskSpec} into per-device {@link QueueItem}s for the
 * {@link TaskQueue}. The `run` thunks bind the concrete adb service call; label
 * formatting is a pure helper so it can be unit-tested without a device.
 */

import { randomUUID } from "node:crypto";
import path from "node:path";

import type { AdbClient } from "../adb/AdbClient.js";
import type { BatchTask, BatchTaskSpec, TransferResult } from "../../shared/types.js";
import { install, uninstall } from "./apps.js";
import { push } from "./files.js";
import type { QueueItem } from "./TaskQueue.js";

/** Human-readable one-liner for a batch, shared by every device's task. Pure. */
export function taskLabel(spec: BatchTaskSpec): string {
  switch (spec.kind) {
    case "install":
      return `安装 ${baseName(spec.apkPath)}`;
    case "uninstall":
      return `卸载 ${spec.packageName ?? "?"}`;
    case "push":
      return `推送 ${baseName(spec.localPath)} → ${spec.remoteDir ?? "?"}`;
    case "shell":
      return `执行 ${spec.command ?? "?"}`;
  }
}

/** Expand a batch spec into one pending task per target serial. */
export function buildBatch(adb: AdbClient, spec: BatchTaskSpec): QueueItem[] {
  const batchId = randomUUID();
  const label = taskLabel(spec);
  return spec.serials.map((serial) => {
    const task: BatchTask = {
      id: randomUUID(),
      batchId,
      serial,
      kind: spec.kind,
      label,
      status: "pending",
    };
    return { task, run: () => execTask(adb, spec, serial) };
  });
}

function execTask(adb: AdbClient, spec: BatchTaskSpec, serial: string): Promise<TransferResult> {
  switch (spec.kind) {
    case "install":
      return install(adb, serial, required(spec.apkPath, "apkPath"));
    case "uninstall":
      return uninstall(adb, serial, required(spec.packageName, "packageName"));
    case "push":
      return push(adb, serial, required(spec.localPath, "localPath"), required(spec.remoteDir, "remoteDir"));
    case "shell":
      return runShell(adb, serial, required(spec.command, "command"));
  }
}

/** Run a shell command and fold its exit code into a TransferResult. */
async function runShell(adb: AdbClient, serial: string, command: string): Promise<TransferResult> {
  const res = await adb.shell(serial, command);
  const ok = res.code === 0;
  const out = (res.stdout.trim() || res.stderr.trim() || (ok ? "ok" : "non-zero exit")).slice(0, 500);
  return { ok, message: out };
}

function baseName(p: string | undefined): string {
  return p ? path.basename(p) : "?";
}

function required(value: string | undefined, field: string): string {
  if (value === undefined || value === "") throw new Error(`batch ${field} is required`);
  return value;
}
