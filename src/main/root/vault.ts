/**
 * SafetyVault: per-attempt storage for the original stock boot image, the
 * Magisk-patched image, a checkpoint (for resume), and a log. Keeping the
 * untouched original is what makes recovery/un-bricking possible, so the vault
 * is written before anything destructive happens. Path layout is pure and
 * tested; the fs writes are thin.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { RootPhase } from "../../shared/types.js";

export interface RootCheckpoint {
  serial: string;
  /** Phases already completed, so a resumed run can skip them. */
  completed: RootPhase[];
  updatedAt: number;
}

/** Interface the orchestrator depends on (concrete vault or a test fake). */
export interface RootVault {
  storeOriginalBoot(src: string): Promise<string>;
  storePatchedBoot(src: string): Promise<string>;
  originalBoot(): string | undefined;
  patchedBoot(): string | undefined;
  saveCheckpoint(cp: RootCheckpoint): Promise<void>;
  loadCheckpoint(): Promise<RootCheckpoint | undefined>;
  log(line: string): void;
}

/** Compute the vault directory + artifact paths for a serial/timestamp. Pure. */
export function vaultPaths(baseDir: string, serial: string, ts: number) {
  const dir = path.join(baseDir, safeSegment(serial), String(ts));
  return {
    dir,
    originalBoot: path.join(dir, "boot-original.img"),
    patchedBoot: path.join(dir, "boot-patched.img"),
    checkpoint: path.join(dir, "state.json"),
    log: path.join(dir, "root.log"),
  };
}

/** Replace path-hostile characters so a serial can't escape the vault root. */
export function safeSegment(s: string): string {
  const cleaned = s.replace(/[^A-Za-z0-9_.-]/g, "_");
  return cleaned === "" || cleaned === "." || cleaned === ".." ? "_" : cleaned;
}

export class SafetyVault implements RootVault {
  private readonly paths: ReturnType<typeof vaultPaths>;
  private hasOriginal = false;
  private hasPatched = false;
  private logLines: string[] = [];

  constructor(baseDir: string, serial: string, ts: number = Date.now()) {
    this.paths = vaultPaths(baseDir, serial, ts);
  }

  get dir(): string {
    return this.paths.dir;
  }

  async storeOriginalBoot(src: string): Promise<string> {
    await this.ensureDir();
    await fs.copyFile(src, this.paths.originalBoot);
    this.hasOriginal = true;
    return this.paths.originalBoot;
  }

  async storePatchedBoot(src: string): Promise<string> {
    await this.ensureDir();
    await fs.copyFile(src, this.paths.patchedBoot);
    this.hasPatched = true;
    return this.paths.patchedBoot;
  }

  originalBoot(): string | undefined {
    return this.hasOriginal ? this.paths.originalBoot : undefined;
  }

  patchedBoot(): string | undefined {
    return this.hasPatched ? this.paths.patchedBoot : undefined;
  }

  async saveCheckpoint(cp: RootCheckpoint): Promise<void> {
    await this.ensureDir();
    await fs.writeFile(this.paths.checkpoint, JSON.stringify(cp, null, 2), "utf8");
  }

  async loadCheckpoint(): Promise<RootCheckpoint | undefined> {
    try {
      return JSON.parse(await fs.readFile(this.paths.checkpoint, "utf8")) as RootCheckpoint;
    } catch {
      return undefined;
    }
  }

  log(line: string): void {
    this.logLines.push(`[${new Date().toISOString()}] ${line}`);
    void this.ensureDir().then(() =>
      fs.writeFile(this.paths.log, this.logLines.join("\n") + "\n", "utf8"),
    );
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.paths.dir, { recursive: true });
  }
}
