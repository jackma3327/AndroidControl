/**
 * Renderer-side driver for the autonomous AI agent loop. Each iteration grabs
 * a screenshot, asks the model (in main) for the next action, performs it on
 * the device, and feeds a compact history back. The loop is goal-driven and
 * bounded by `maxSteps`; it stops on a `done` action, an abort, or an error.
 *
 * Device IO is injected via callbacks so this stays decoupled from MirrorTab's
 * scrcpy plumbing and is easy to reason about.
 */

import type { AiAction, AiHistoryEntry, PortalTree } from "../../shared/types.js";
import { resolveElementTap } from "../../shared/portal.js";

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
  /** Perform one action on the device. Never receives "tapElement" — the loop resolves it to a plain tap first. */
  execute: (action: AiAction) => Promise<void>;
  /** Emit a log line for the UI. */
  log: (entry: AiLogEntry) => void;
  /** Cooperative cancellation — checked between steps. */
  isAborted: () => boolean;
  /** Fetch the current Portal tree (+ keyboard state); empty nodes falls back to vision-only prompting for this step. */
  uiTree: () => Promise<PortalTree>;
  /** Whether the configured model accepts image input (see AiConfig.visionCapable). */
  visionCapable: boolean;
}

/** Keep history bounded so prompt size stays roughly constant. */
const MAX_HISTORY = 12;
/** Let the UI settle after an action before the next screenshot. */
const SETTLE_MS = 700;
/** Abort if the resolved action repeats this many times in a row with no apparent progress. */
const MAX_REPEATED_ACTION = 3;

const EMPTY_TREE: PortalTree = { nodes: [], capturedAt: 0 };

export async function runAiAgent(opts: AgentOptions): Promise<void> {
  const history: AiHistoryEntry[] = [];
  let lastResolvedJson: string | null = null;
  let repeatCount = 0;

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

    // A tree-fetch failure (Portal not installed, accessibility off, ...) degrades
    // to vision-only for this step rather than aborting the whole run.
    const tree = await opts.uiTree().catch(() => EMPTY_TREE);

    // A text-only model with no tree on this screen has nothing to act on at
    // all — fail loudly here instead of sending a request the model can't use.
    if (!opts.visionCapable && tree.nodes.length === 0) {
      opts.log({
        kind: "error",
        text: "当前模型不支持图片,且这一页读取不到无障碍树,agent 无法判断屏幕内容(见「设置」AI 面板)。",
      });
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
        uiTree: tree.nodes.length > 0 ? tree.nodes : undefined,
        keyboardVisible: tree.keyboardVisible,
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

    // Element indices are only meaningful against the tree they were chosen from —
    // resolve to a plain tap now, both for execute() and for what we tell the model next turn.
    let resolved = decision.action;
    if (resolved.type === "tapElement") {
      const index = resolved.index;
      const node = tree.nodes.find((n) => n.index === index);
      if (!node) {
        opts.log({ kind: "error", text: `控件编号 #${index} 在当前树里找不到,可能页面已变化。` });
        return;
      }
      // Portal reports bounds in the device's native panel resolution, which
      // can differ from the mirror stream's negotiated resolution (maxSize
      // cap) — scale into stream coordinates or the tap lands off-target.
      resolved = { type: "tap", ...resolveElementTap(node, tree.nodes, opts.width, opts.height) };
    }

    // The model repeating the exact same resolved action over and over means
    // it isn't making progress (a text-only model especially can't always
    // tell a tap didn't land) — stop burning steps instead of looping to maxSteps.
    const resolvedJson = JSON.stringify(resolved);
    repeatCount = resolvedJson === lastResolvedJson ? repeatCount + 1 : 1;
    lastResolvedJson = resolvedJson;
    if (repeatCount > MAX_REPEATED_ACTION) {
      opts.log({
        kind: "error",
        text: `已连续 ${MAX_REPEATED_ACTION} 次执行同一个动作但没有效果,可能卡住了,已自动停止(试试换个更明确的目标描述)。`,
      });
      return;
    }

    try {
      await opts.execute(resolved);
    } catch (e) {
      opts.log({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return;
    }

    history.push({ thought: decision.thought, action: resolved });
    await sleep(SETTLE_MS);
  }

  opts.log({ kind: "info", text: `已达到最大步数(${opts.maxSteps}),自动停止。` });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
