/**
 * Facade wiring the farm stores + scheduler into one object for main/index.ts
 * and main/ipc.ts to hold, mirroring how TaskQueue/MacroStore are threaded
 * through today. Owns the interval timer that drives scheduled dispatch.
 */

import path from "node:path";
import { EventEmitter } from "node:events";

import type { AdbClient } from "../../adb/AdbClient.js";
import type { DeviceManager } from "../../device/DeviceManager.js";
import type { FarmRun } from "../../../shared/types.js";
import type { TaskQueue } from "../TaskQueue.js";
import { FarmDeviceStore } from "./pool.js";
import { FarmTemplateStore } from "./templates.js";
import { FarmJobStore } from "./jobs.js";
import { FarmRunStore } from "./runs.js";
import { DEFAULT_TICK_MS, FarmScheduler } from "./scheduler.js";

export declare interface FarmService {
  on(event: "run-changed", listener: (run: FarmRun) => void): this;
  emit(event: "run-changed", run: FarmRun): boolean;
}

export class FarmService extends EventEmitter {
  readonly devices: FarmDeviceStore;
  readonly templates: FarmTemplateStore;
  readonly jobs: FarmJobStore;
  readonly runs: FarmRunStore;
  private readonly scheduler: FarmScheduler;
  private timer: NodeJS.Timeout | null = null;

  constructor(adb: AdbClient, manager: DeviceManager, tasks: TaskQueue, dir: string) {
    super();
    this.devices = new FarmDeviceStore(dir);
    this.templates = new FarmTemplateStore(path.join(dir, "templates"));
    this.jobs = new FarmJobStore(path.join(dir, "jobs"));
    this.runs = new FarmRunStore(path.join(dir, "runs"));
    this.scheduler = new FarmScheduler(adb, manager, tasks, this.devices, this.templates, this.jobs, this.runs);
    this.scheduler.on("run-changed", (run) => this.emit("run-changed", run));
  }

  runJob(id: string): Promise<FarmRun> {
    return this.scheduler.runJob(id);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.scheduler.tick(), DEFAULT_TICK_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
