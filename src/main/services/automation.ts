/**
 * Persistence for recorded macros (M4). A flat directory of `<name>.json`
 * files; the format logic lives in shared/macro (pure, tested), so this layer
 * only does fs IO + filename safety. Unparsable files are skipped on listing
 * rather than failing the whole call, so one bad file can't hide the rest.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { Macro, MacroSummary } from "../../shared/types.js";
import { assertMacro, parseMacro, serializeMacro, summarize } from "../../shared/macro.js";

export class MacroStore {
  constructor(private readonly dir: string) {}

  /** List saved macros, newest first; silently drops files that won't parse. */
  async list(): Promise<MacroSummary[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return []; // dir not created yet → no macros
    }
    const summaries: MacroSummary[] = [];
    for (const file of names) {
      if (!file.endsWith(".json")) continue;
      try {
        const text = await fs.readFile(path.join(this.dir, file), "utf8");
        summaries.push(summarize(parseMacro(text)));
      } catch {
        // Skip corrupt/foreign files; a single bad one shouldn't blind the UI.
      }
    }
    return summaries.sort((a, b) => b.recordedAt - a.recordedAt);
  }

  async load(name: string): Promise<Macro> {
    const text = await fs.readFile(this.pathFor(name), "utf8");
    return parseMacro(text);
  }

  /** Validate, then atomically-ish write. Returns the stored summary. */
  async save(macro: Macro): Promise<MacroSummary> {
    const valid = assertMacro(macro); // reject bad shapes before touching disk
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.pathFor(valid.name), serializeMacro(valid), "utf8");
    return summarize(valid);
  }

  async remove(name: string): Promise<void> {
    await fs.rm(this.pathFor(name), { force: true });
  }

  private pathFor(name: string): string {
    return path.join(this.dir, `${macroFileName(name)}.json`);
  }
}

/**
 * Map a user-facing macro name to a safe base filename. Strips path separators
 * and other filesystem-hostile characters so a name can never escape the macro
 * dir or collide with metadata; rejects names that reduce to nothing. Pure.
 */
export function macroFileName(name: string): string {
  // Dots and separators are replaced too, so `.`/`..`/path traversal can't survive.
  const safe = name.trim().replace(/[^\p{L}\p{N}_\- ]/gu, "_").replace(/\s+/g, " ").trim();
  if (safe === "") throw new Error(`invalid macro name: ${JSON.stringify(name)}`);
  return safe;
}
