/**
 * Renderer-side driver for the autonomous AI agent loop. Each iteration grabs
 * a screenshot, asks the model (in main) for the next action, performs it on
 * the device, and feeds a compact history back. The loop is goal-driven and
 * bounded by `maxSteps`; it stops on a `done` action, an abort, or an error.
 *
 * Device IO is injected via callbacks so this stays decoupled from MirrorTab's
 * scrcpy plumbing and is easy to reason about.
 */

import type { AiAction, AiHistoryEntry } from "../../shared/types.js";

/** A line in the run log shown to the user. */
export type AiLogEntry =
  | { kind: "thought"; text: string }
  | { kind: "action"; action: AiAction }
  | { kind: "info"; text: string }
  | { kind: "error"; text: string }
  | { kind: "done"; success: boolean; text: string };

export interface AgentOptions {
  goal: string;
  width: number;
  height: number;
  maxSteps: number;
  /** Capture the current screen as a data URL, or null if unavailable. */
  screenshot: () => string | null;
  /** Perform one action on the device. */
  execute: (action: AiAction) => Promise<void>;
  /** Emit a log line for the UI. */
  log: (entry: AiLogEntry) => void;
  /** Cooperative cancellation — checked between steps. */
  isAborted: () => boolean;
}

/** Keep history bounded so prompt size stays roughly constant. */
const MAX_HISTORY = 12;
/** Let the UI settle after an action before the next screenshot. */
const SETTLE_MS = 700;

export async function runAiAgent(opts: AgentOptions): Promise<void> {
  const history: AiHistoryEntry[] = [];

  for (let step = 0; step < opts.maxSteps; step++) {
    if (opts.isAborted()) {
      opts.log({ kind: "info", text: "已手动停止。" });
      return;
    }

    const screenshot = opts.screenshot();
    if (!screenshot) {
      opts.log({ kind: "error", text: "无法获取屏幕画面(镜像未运行?)。" });
      return;
    }

    let decision;
    try {
      decision = await window.api.ai.step({
        goal: opts.goal,
        width: opts.width,
        height: opts.height,
        history: history.slice(-MAX_HISTORY),
        screenshot,
      });
    } catch (e) {
      opts.log({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return;
    }

    if (opts.isAborted()) return;
    if (decision.thought) opts.log({ kind: "thought", text: decision.thought });
    opts.log({ kind: "action", action: decision.action });

    if (decision.action.type === "done") {
      opts.log({
        kind: "done",
        success: decision.action.success,
        text: decision.action.reason || (decision.action.success ? "目标已完成。" : "已停止。"),
      });
      return;
    }

    try {
      await opts.execute(decision.action);
    } catch (e) {
      opts.log({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return;
    }

    history.push({ thought: decision.thought, action: decision.action });
    await sleep(SETTLE_MS);
  }

  opts.log({ kind: "info", text: `已达到最大步数(${opts.maxSteps}),自动停止。` });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
