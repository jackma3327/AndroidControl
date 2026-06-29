/**
 * RootRunner: bridges the orchestrator's async `confirm` gate and `onProgress`
 * stream to the renderer over IPC. Destructive phases pause until the user
 * answers a confirm dialog in the UI, whose response round-trips back here.
 *
 * The request/response matching (PendingConfirms) is pure and unit-tested; the
 * runner wires it to adb/profiling/capabilities/vault and emits events.
 */

import path from "node:path";

import type { AdbClient } from "../adb/AdbClient.js";
import type { RootConfirmRequest, RootPhase, RootPhaseState } from "../../shared/types.js";
import { collectRootProfile } from "./profile.js";
import { matchRecipe } from "./recipes.js";
import { SafetyVault } from "./vault.js";
import { runRoot, type RootRunResult } from "./orchestrator.js";
import { createRootCapabilities } from "./capabilities.js";

/** Re-exported for the runner's callers/tests. */
export type ConfirmRequest = RootConfirmRequest;

/** Tracks outstanding confirm prompts and matches responses back to them. */
export class PendingConfirms {
  private readonly map = new Map<string, (ok: boolean) => void>();
  private seq = 0;

  /** Register a prompt, emit it via `emit(id)`, resolve when answered. */
  request(phase: RootPhase, emit: (req: ConfirmRequest) => void): Promise<boolean> {
    const id = `${phase}-${++this.seq}`;
    return new Promise<boolean>((resolve) => {
      this.map.set(id, resolve);
      emit({ id, phase });
    });
  }

  /** Answer a prompt; returns false if the id is unknown/already answered. */
  resolve(id: string, ok: boolean): boolean {
    const fn = this.map.get(id);
    if (!fn) return false;
    this.map.delete(id);
    fn(ok);
    return true;
  }

  /** Decline every outstanding prompt (e.g. on teardown/abort). */
  cancelAll(): void {
    for (const fn of this.map.values()) fn(false);
    this.map.clear();
  }
}

export interface RootRunnerEvents {
  onProgress(phases: RootPhaseState[]): void;
  onConfirm(req: ConfirmRequest): void;
}

export class RootRunner {
  private readonly pending = new PendingConfirms();

  constructor(
    private readonly adb: AdbClient,
    private readonly vaultBaseDir: string,
    private readonly cacheBaseDir: string,
    private readonly events: RootRunnerEvents,
  ) {}

  /** Renderer's answer to a confirm prompt. */
  respond(id: string, ok: boolean): boolean {
    return this.pending.resolve(id, ok);
  }

  /** Profile the device, then run the gated state machine end to end. */
  async run(serial: string): Promise<RootRunResult> {
    const profile = await collectRootProfile(this.adb, serial);
    const recipe = matchRecipe(profile);
    const vault = new SafetyVault(path.join(this.vaultBaseDir, "root"), serial);
    const caps = createRootCapabilities(this.adb, this.cacheBaseDir);

    return runRoot(profile, recipe, caps, vault, {
      confirm: (phase) => this.pending.request(phase, (req) => this.events.onConfirm(req)),
      onProgress: (phases) => this.events.onProgress(phases),
    });
  }
}
