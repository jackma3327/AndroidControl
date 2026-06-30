/**
 * Persistence for saved Termux scripts. A flat directory of `<name>.sh` files;
 * the canonical name is the (sanitized) base filename and the timestamp is the
 * file mtime, so there's no sidecar metadata to keep in sync. Unreadable files
 * are skipped on listing rather than failing the whole call.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { TermuxScriptSummary } from "../../shared/types.js";

export class ScriptStore {
  constructor(private readonly dir: string) {}

  /** List saved scripts, most-recently-updated first. */
  async list(): Promise<TermuxScriptSummary[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return []; // dir not created yet → no scripts
    }
    const out: TermuxScriptSummary[] = [];
    for (const file of names) {
      if (!file.endsWith(".sh")) continue;
      try {
        const stat = await fs.stat(path.join(this.dir, file));
        out.push({ name: file.slice(0, -3), updatedAt: stat.mtimeMs });
      } catch {
        // Skip files that vanished/errored between readdir and stat.
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async load(name: string): Promise<string> {
    return fs.readFile(this.pathFor(name), "utf8");
  }

  /** Write the script; returns its stored summary. */
  async save(name: string, content: string): Promise<TermuxScriptSummary> {
    const safe = scriptFileName(name);
    await fs.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, `${safe}.sh`);
    await fs.writeFile(file, content, "utf8");
    const stat = await fs.stat(file);
    return { name: safe, updatedAt: stat.mtimeMs };
  }

  async remove(name: string): Promise<void> {
    await fs.rm(this.pathFor(name), { force: true });
  }

  private pathFor(name: string): string {
    return path.join(this.dir, `${scriptFileName(name)}.sh`);
  }
}

/**
 * Map a user-facing script name to a safe base filename. Strips path separators
 * and filesystem-hostile characters so a name can't escape the dir or traverse;
 * rejects names that reduce to nothing. Pure.
 */
export function scriptFileName(name: string): string {
  const safe = name.trim().replace(/[^\p{L}\p{N}_\- ]/gu, "_").replace(/\s+/g, " ").trim();
  if (safe === "") throw new Error(`invalid script name: ${JSON.stringify(name)}`);
  return safe;
}
