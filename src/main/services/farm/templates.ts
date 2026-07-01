/**
 * Persistence for farm task templates — a flat directory of `<id>.json`
 * files, id-keyed (not name-keyed) so renaming a template never changes its
 * file or breaks jobs that reference it by id. Every save is gated by
 * guardTemplateBody (shared/farm.ts) so a known-bad task category can't reach
 * disk, let alone a device — see docs/DEVICE_FARM_SCHEDULER.md §0.2/§5.
 */

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import type { FarmTemplate, FarmTemplateInput } from "../../../shared/types.js";
import { guardTemplateBody } from "../../../shared/farm.js";

export class FarmTemplateStore {
  constructor(private readonly dir: string) {}

  async list(): Promise<FarmTemplate[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return [];
    }
    const out: FarmTemplate[] = [];
    for (const file of names) {
      if (!file.endsWith(".json")) continue;
      try {
        out.push(JSON.parse(await fs.readFile(path.join(this.dir, file), "utf8")));
      } catch {
        // Skip corrupt/foreign files; one bad file shouldn't blind the list.
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  async get(id: string): Promise<FarmTemplate> {
    return JSON.parse(await fs.readFile(this.pathFor(id), "utf8"));
  }

  /** Validate against the guardrail, then create or update (id present = update). */
  async save(input: FarmTemplateInput): Promise<FarmTemplate> {
    const guard = guardTemplateBody(input.body);
    if (!guard.ok) throw new Error(`模板未通过安全检查:${guard.reason}`);

    const name = input.name.trim();
    if (!name) throw new Error("farm template name is required");

    const existing = input.id ? await this.tryGet(input.id) : undefined;
    const template: FarmTemplate = {
      id: existing?.id ?? randomUUID(),
      name,
      kind: input.kind,
      body: input.body,
      remoteDir: input.remoteDir?.trim() || undefined,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.pathFor(template.id), JSON.stringify(template, null, 2), "utf8");
    return template;
  }

  async remove(id: string): Promise<void> {
    await fs.rm(this.pathFor(id), { force: true });
  }

  private async tryGet(id: string): Promise<FarmTemplate | undefined> {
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
