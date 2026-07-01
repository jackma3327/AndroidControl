/**
 * Translates a FarmJob into device dispatches at run time. Reuses the
 * existing execution paths wholesale — TaskQueue for shell/install/push,
 * runTermuxScript for termux scripts — so this file only decides *which*
 * devices participate and records the outcome; it owns no new IO primitive.
 */

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

import type { AdbClient } from "../../adb/AdbClient.js";
import type { DeviceManager } from "../../device/DeviceManager.js";
import type { BatchTask, BatchTaskSpec, FarmRun, FarmTemplateKind } from "../../../shared/types.js";
import { computeNextRunAt, healthScore, renderTemplate, summarizeRunStatus } from "../../../shared/farm.js";
import { buildBatch } from "../batch.js";
import { runTermuxScript } from "../termux.js";
import type { TaskQueue } from "../TaskQueue.js";
import type { FarmDeviceStore } from "./pool.js";
import type { FarmTemplateStore } from "./templates.js";
import type { FarmJobStore } from "./jobs.js";
import type { FarmRunStore } from "./runs.js";

const DEFAULT_TICK_MS = 30_000;

export declare interface FarmScheduler {
  on(event: "run-changed", listener: (run: FarmRun) => void): this;
  emit(event: "run-changed", run: FarmRun): boolean;
}

export class FarmScheduler extends EventEmitter {
  constructor(
    private readonly adb: AdbClient,
    private readonly manager: DeviceManager,
    private readonly tasks: TaskQueue,
    private readonly devices: FarmDeviceStore,
    private readonly templates: FarmTemplateStore,
    private readonly jobStore: FarmJobStore,
    private readonly runStore: FarmRunStore,
  ) {
    super();
  }

  /** Dispatch one job now, regardless of its trigger. Resolves with the finished run. */
  async runJob(jobId: string): Promise<FarmRun> {
    const job = await this.jobStore.get(jobId);
    const template = await this.templates.get(job.templateId);
    const { targets, skipped } = await this.selectTargets(job.deviceTags);

    const run: FarmRun = {
      id: randomUUID(),
      jobId: job.id,
      jobName: job.name,
      status: "running",
      startedAt: Date.now(),
      tasks: [],
      skipped,
    };
    this.emit("run-changed", run);

    const body = renderTemplate(template.body, job.params);
    run.tasks =
      targets.length === 0
        ? []
        : template.kind === "termuxScript"
          ? await this.dispatchTermux(targets, body, job.concurrency)
          : await this.dispatchBatch(template.kind, targets, body, template.remoteDir);

    run.finishedAt = Date.now();
    run.status = summarizeRunStatus(run.tasks, run.skipped);
    await this.runStore.save(run);

    job.lastRunAt = run.startedAt;
    job.nextRunAt = job.enabled ? computeNextRunAt(job.trigger, run.startedAt) : undefined;
    await this.jobStore.touch(job);

    this.emit("run-changed", run);
    return run;
  }

  /** Check every enabled interval job and fire the ones that are due. Call on a timer. */
  tick(now = Date.now()): void {
    void this.checkDue(now);
  }

  private async checkDue(now: number): Promise<void> {
    const jobs = await this.jobStore.list();
    for (const job of jobs) {
      if (job.enabled && job.trigger.kind === "interval" && job.nextRunAt !== undefined && job.nextRunAt <= now) {
        void this.runJob(job.id);
      }
    }
  }

  /** Resolve tag-matched pool devices to online, healthy targets; explain the rest. */
  private async selectTargets(
    deviceTags: string[],
  ): Promise<{ targets: string[]; skipped: { serial: string; reason: string }[] }> {
    const pool = await this.devices.list();
    const matched = pool.filter((d) => deviceTags.length === 0 || d.tags.some((t) => deviceTags.includes(t)));
    const online = new Set(this.manager.list().filter((d) => d.state === "device").map((d) => d.serial));

    const targets: string[] = [];
    const skipped: { serial: string; reason: string }[] = [];
    for (const device of matched) {
      if (!online.has(device.serial)) {
        skipped.push({ serial: device.serial, reason: "离线或未授权" });
        continue;
      }
      const info = await this.manager.getInfo(device.serial).catch(() => undefined);
      if (info && healthScore(info) === "bad") {
        skipped.push({ serial: device.serial, reason: "设备状态异常(电池过热)" });
        continue;
      }
      targets.push(device.serial);
    }
    return { targets, skipped };
  }

  private async dispatchBatch(
    kind: Exclude<FarmTemplateKind, "termuxScript">,
    serials: string[],
    body: string,
    remoteDir: string | undefined,
  ): Promise<BatchTask[]> {
    const spec = toBatchSpec(kind, serials, body, remoteDir);
    const items = buildBatch(this.adb, spec);
    const ids = new Set(items.map((it) => it.task.id));
    this.tasks.enqueue(items);
    return waitForBatch(this.tasks, ids);
  }

  private async dispatchTermux(serials: string[], script: string, concurrency: number): Promise<BatchTask[]> {
    const batchId = randomUUID();
    return mapPool(serials, concurrency, async (serial) => {
      const task: BatchTask = {
        id: randomUUID(),
        batchId,
        serial,
        kind: "shell",
        label: "Termux 脚本",
        status: "running",
        startedAt: Date.now(),
      };
      try {
        const steps = await runTermuxScript(this.adb, { serial, script }, () => {});
        const failed = steps.find((s) => s.status === "error");
        task.status = failed ? "error" : "success";
        task.message = failed ? (failed.detail ?? failed.label) : "ok";
      } catch (e) {
        task.status = "error";
        task.message = e instanceof Error ? e.message : String(e);
      }
      task.finishedAt = Date.now();
      return task;
    });
  }
}

function toBatchSpec(
  kind: Exclude<FarmTemplateKind, "termuxScript">,
  serials: string[],
  body: string,
  remoteDir: string | undefined,
): BatchTaskSpec {
  switch (kind) {
    case "shell":
      return { kind: "shell", serials, command: body };
    case "batchInstall":
      return { kind: "install", serials, apkPath: body };
    case "batchPush":
      return { kind: "push", serials, localPath: body, remoteDir: remoteDir ?? "/sdcard/Download" };
  }
}

/** Resolve once every id in `ids` has left the pending/running state. */
function waitForBatch(queue: TaskQueue, ids: Set<string>): Promise<BatchTask[]> {
  return new Promise((resolve) => {
    const settled = (): BatchTask[] | null => {
      const snapshot = queue.list().filter((t) => ids.has(t.id));
      const done = snapshot.length === ids.size && snapshot.every((t) => t.status !== "pending" && t.status !== "running");
      return done ? snapshot : null;
    };
    const already = settled();
    if (already) {
      resolve(already);
      return;
    }
    const onChanged = (): void => {
      const result = settled();
      if (result) {
        queue.off("changed", onChanged);
        resolve(result);
      }
    };
    queue.on("changed", onChanged);
  });
}

/** Run `fn` over `items` with at most `limit` in flight at once. */
async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

export { DEFAULT_TICK_MS };
