import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AdbClient } from "../../adb/AdbClient.js";
import type { DeviceManager } from "../../device/DeviceManager.js";
import type { DeviceInfo, DeviceSummary, ShellResult } from "../../../shared/types.js";
import { TaskQueue } from "../TaskQueue.js";
import { FarmDeviceStore } from "./pool.js";
import { FarmTemplateStore } from "./templates.js";
import { FarmJobStore } from "./jobs.js";
import { FarmRunStore } from "./runs.js";
import { FarmScheduler } from "./scheduler.js";

/** Minimal fake: online d1/d3, offline d2; d3 reports an over-temp battery. */
function fakeManager(): DeviceManager {
  const summaries: DeviceSummary[] = [
    { serial: "d1", state: "device", connection: "usb" },
    { serial: "d2", state: "offline", connection: "usb" },
    { serial: "d3", state: "device", connection: "usb" },
  ];
  return {
    list: () => summaries,
    getInfo: async (serial: string): Promise<DeviceInfo> =>
      serial === "d3" ? { serial, battery: { temperatureC: 50 } } : { serial, battery: { level: 80 } },
  } as unknown as DeviceManager;
}

function fakeAdb(): AdbClient {
  return {
    shell: async (serial: string, command: string): Promise<ShellResult> => ({
      stdout: `ran ${command} on ${serial}`,
      stderr: "",
      code: 0,
    }),
  } as unknown as AdbClient;
}

describe("FarmScheduler", () => {
  let dir: string;
  let scheduler: FarmScheduler;
  let devices: FarmDeviceStore;
  let templates: FarmTemplateStore;
  let jobs: FarmJobStore;
  let runs: FarmRunStore;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "farm-test-"));
    devices = new FarmDeviceStore(dir);
    templates = new FarmTemplateStore(path.join(dir, "templates"));
    jobs = new FarmJobStore(path.join(dir, "jobs"));
    runs = new FarmRunStore(path.join(dir, "runs"));
    scheduler = new FarmScheduler(fakeAdb(), fakeManager(), new TaskQueue(3), devices, templates, jobs, runs);

    await devices.add({ serial: "d1", tags: ["a"] });
    await devices.add({ serial: "d2", tags: ["a"] }); // offline
    await devices.add({ serial: "d3", tags: ["a"] }); // online but over-temp
    await devices.add({ serial: "d4", tags: ["b"] }); // different tag, not targeted
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("dispatches only online + healthy tag-matched devices, and records why the rest were skipped", async () => {
    const template = await templates.save({ name: "echo", kind: "shell", body: "echo hi" });
    const job = await jobs.save({
      name: "job1",
      templateId: template.id,
      params: {},
      deviceTags: ["a"],
      trigger: { kind: "manual" },
      concurrency: 2,
      enabled: true,
    });

    const run = await scheduler.runJob(job.id);

    expect(run.tasks.map((t) => t.serial)).toEqual(["d1"]);
    expect(run.tasks[0]!.status).toBe("success");
    expect(run.status).toBe("success"); // status reflects dispatched tasks; skips are reported separately
    expect(run.skipped.map((s) => s.serial).sort()).toEqual(["d2", "d3"]);
    expect(run.skipped.find((s) => s.serial === "d2")!.reason).toMatch(/离线/);
    expect(run.skipped.find((s) => s.serial === "d3")!.reason).toMatch(/异常/);

    const persisted = await jobs.get(job.id);
    expect(persisted.lastRunAt).toBe(run.startedAt);
    expect(persisted.nextRunAt).toBeUndefined(); // manual trigger never reschedules

    const savedRuns = await runs.list();
    expect(savedRuns).toHaveLength(1);
    expect(savedRuns[0]!.id).toBe(run.id);
  });

  it("substitutes job params into the rendered template body", async () => {
    const template = await templates.save({ name: "greet", kind: "shell", body: "echo {{msg}}" });
    const job = await jobs.save({
      name: "job2",
      templateId: template.id,
      params: { msg: "hello-farm" },
      deviceTags: ["a"],
      trigger: { kind: "manual" },
      concurrency: 1,
      enabled: true,
    });

    const run = await scheduler.runJob(job.id);
    expect(run.tasks[0]!.message).toContain("hello-farm");
  });

  it("reschedules interval jobs and tick() fires the ones that are due", async () => {
    const template = await templates.save({ name: "echo", kind: "shell", body: "echo hi" });
    const job = await jobs.save({
      name: "recurring",
      templateId: template.id,
      params: {},
      deviceTags: ["a"],
      trigger: { kind: "interval", everyMs: 1000 },
      concurrency: 1,
      enabled: true,
    });
    expect(job.nextRunAt).toBeDefined();

    scheduler.tick(job.nextRunAt! + 1);
    await waitFor(async () => (await jobs.get(job.id)).lastRunAt !== undefined);

    const after = await jobs.get(job.id);
    expect(after.nextRunAt).toBeGreaterThan(job.nextRunAt!);
  });

  it("rejects a template body that matches a known-bad task category before it reaches disk", async () => {
    await expect(templates.save({ name: "bad", kind: "shell", body: "./xmrig -o pool" })).rejects.toThrow(
      /安全检查/,
    );
  });
});

async function waitFor(pred: () => Promise<boolean>, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (!(await pred())) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}
