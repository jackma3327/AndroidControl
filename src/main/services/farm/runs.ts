/**
 * Persistence for farm run records — a flat directory of `<id>.json` files,
 * used as the execution board / audit trail. Capped at MAX_RUNS: oldest
 * files are pruned on save so a long-lived scheduler can't grow this
 * directory without bound.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { FarmRun } from "../../../shared/types.js";

const MAX_RUNS = 200;

export class FarmRunStore {
  constructor(private readonly dir: string) {}

  /** Newest first; `limit` caps how many are read off disk. */
  async list(limit = 50): Promise<FarmRun[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return [];
    }
    const out: FarmRun[] = [];
    for (const file of names) {
      if (!file.endsWith(".json")) continue;
      try {
        out.push(JSON.parse(await fs.readFile(path.join(this.dir, file), "utf8")));
      } catch {
        // Skip corrupt/foreign files.
      }
    }
    return out.sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
  }

  async save(run: FarmRun): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.pathFor(run.id), JSON.stringify(run, null, 2), "utf8");
    await this.prune();
  }

  private async prune(): Promise<void> {
    let names: string[];
    try {
      names = (await fs.readdir(this.dir)).filter((f) => f.endsWith(".json"));
    } catch {
      return;
    }
    if (names.length <= MAX_RUNS) return;
    const withTimes = await Promise.all(
      names.map(async (file) => {
        const stat = await fs.stat(path.join(this.dir, file)).catch(() => undefined);
        return { file, mtime: stat?.mtimeMs ?? 0 };
      }),
    );
    withTimes.sort((a, b) => a.mtime - b.mtime);
    const toDelete = withTimes.slice(0, withTimes.length - MAX_RUNS);
    await Promise.all(toDelete.map((d) => fs.rm(path.join(this.dir, d.file), { force: true })));
  }

  private pathFor(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }
}
