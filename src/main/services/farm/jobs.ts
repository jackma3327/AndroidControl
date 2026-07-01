/**
 * Persistence for farm jobs — a flat directory of `<id>.json` files. Saving
 * recomputes `nextRunAt` from the trigger (shared/farm.ts) so the scheduler
 * never has to reconcile a stale schedule left over from an edit.
 */

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import type { FarmJob, FarmJobInput } from "../../../shared/types.js";
import { computeNextRunAt } from "../../../shared/farm.js";

const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 10;

export class FarmJobStore {
  constructor(private readonly dir: string) {}

  async list(): Promise<FarmJob[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return [];
    }
    const out: FarmJob[] = [];
    for (const file of names) {
      if (!file.endsWith(".json")) continue;
      try {
        out.push(JSON.parse(await fs.readFile(path.join(this.dir, file), "utf8")));
      } catch {
        // Skip corrupt/foreign files.
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  async get(id: string): Promise<FarmJob> {
    return JSON.parse(await fs.readFile(this.pathFor(id), "utf8"));
  }

  async save(input: FarmJobInput): Promise<FarmJob> {
    const name = input.name.trim();
    if (!name) throw new Error("farm job name is required");

    const existing = input.id ? await this.tryGet(input.id) : undefined;
    const createdAt = existing?.createdAt ?? Date.now();
    const job: FarmJob = {
      id: existing?.id ?? randomUUID(),
      name,
      templateId: input.templateId,
      params: input.params,
      deviceTags: input.deviceTags.map((t) => t.trim()).filter(Boolean),
      trigger: input.trigger,
      concurrency: clampConcurrency(input.concurrency),
      enabled: input.enabled,
      createdAt,
      lastRunAt: existing?.lastRunAt,
      nextRunAt: input.enabled ? computeNextRunAt(input.trigger, Date.now()) : undefined,
    };
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.pathFor(job.id), JSON.stringify(job, null, 2), "utf8");
    return job;
  }

  async remove(id: string): Promise<void> {
    await fs.rm(this.pathFor(id), { force: true });
  }

  /** Write a job record as-is (e.g. after the scheduler updates run bookkeeping). */
  async touch(job: FarmJob): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.pathFor(job.id), JSON.stringify(job, null, 2), "utf8");
  }

  private async tryGet(id: string): Promise<FarmJob | undefined> {
    try {
      return await this.get(id);
    } catch {
      return undefined;
    }
  }

  private pathFor(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }
}

function clampConcurrency(n: number): number {
  if (!Number.isFinite(n)) return 3;
  return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.round(n)));
}
