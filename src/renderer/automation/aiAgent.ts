/**
 * Renderer-side driver for the autonomous AI agent loop. Each iteration grabs
 * a screenshot, asks the model (in main) for the next action, performs it on
 * the device, and feeds a compact history back. The loop is goal-driven and
 * bounded by `maxSteps`; it stops on a `done` action, an abort, or an error.
 *
 * Device IO is injected via callbacks so this stays decoupled from MirrorTab's
 * scrcpy plumbing and is easy to reason about.
 */

import type { AiAction, AiHistoryEntry, PortalTree, XiangqiBoardGeometry } from "../../shared/types.js";
import { resolveElementTap } from "../../shared/portal.js";
import { xiangqiMovePoints, xiangqiPoint } from "../../shared/xiangqiBoard.js";
import {
  detectActionOscillation,
  detectRiskyAiAction,
  detectRiskyAiGoal,
  validateAiActionForScreen,
  type AiActionRisk,
} from "../../shared/aiActionSafety.js";
import { annotateScreenshot } from "./screenMarks.js";

/** A line in the run log shown to the user. */
export type AiLogEntry =
  | { kind: "thought"; text: string }
  | { kind: "action"; action: AiAction }
  | { kind: "info"; text: string }
  | { kind: "error"; text: string }
  | { kind: "done"; success: boolean; text: string };

export interface ScreenshotFrame {
  dataUrl: string;
  width: number;
  height: number;
  xiangqiBoard?: XiangqiBoardGeometry;
}

export interface AgentOptions {
  goal: string;
  width: number;
  height: number;
  maxSteps: number;
  /** Capture the current screen as a data URL/frame, or null if unavailable. */
  screenshot: () => string | ScreenshotFrame | null;
  /** Perform one action on the device. Never receives "tapElement" — the loop resolves it to a plain tap first. */
  execute: (action: AiAction) => Promise<void>;
  /** Optional UI hook for single-step approval and high-risk confirmations. */
  beforeExecute?: (ctx: AiBeforeExecuteContext) => Promise<AiBeforeExecuteResult>;
  /** Emit a log line for the UI. */
  log: (entry: AiLogEntry) => void;
  /** Cooperative cancellation — checked between steps. */
  isAborted: () => boolean;
  /** Fetch the current Portal tree (+ keyboard state); empty nodes falls back to vision-only prompting for this step. */
  uiTree: () => Promise<PortalTree>;
  /**
   * Whether a screenshot must be captured this step — true when the final
   * decision model is vision-capable (single mode), or always in "twoStage"
   * mode (its vision stage needs one regardless of the decision model's own
   * capability). See AiConfig.mode / AiConfig.visionCapable.
   */
  captureScreenshot: boolean;
}

export interface AiBeforeExecuteContext {
  step: number;
  requestedAction: AiAction;
  action: AiAction;
  tree: PortalTree;
  risk: AiActionRisk | null;
}

export type AiBeforeExecuteResult = "execute" | "stop";

/** Keep history bounded so prompt size stays roughly constant. */
const MAX_HISTORY = 12;
/** Let the UI settle after an action before the next screenshot. */
const SETTLE_MS = 500;
/** Extra wait when the first post-action read shows no change (slow screens). */
const SETTLE_RETRY_MS = 800;
/** Abort if the resolved action repeats this many times in a row with no apparent progress. */
const MAX_REPEATED_ACTION = 3;
/** Abort A/B/A/B style loops, not just exact same-action repeats. */
const OSCILLATION_WINDOW = 6;

const EMPTY_TREE: PortalTree = { nodes: [], capturedAt: 0 };

export async function runAiAgent(opts: AgentOptions): Promise<void> {
  const history: AiHistoryEntry[] = [];
  let lastResolvedJson: string | null = null;
  let repeatCount = 0;
  let oscillationWarned = false;
  const recentStalledActions: AiAction[] = [];
  const goalRisk = detectRiskyAiGoal(opts.goal);
  if (goalRisk) {
    opts.log({
      kind: "info",
      text: `${goalRisk.reason};后续只会在具体高风险动作命中时要求确认。`,
    });
  }

  for (let step = 0; step < opts.maxSteps; step++) {
    if (opts.isAborted()) {
      opts.log({ kind: "info", text: "已手动停止。" });
      return;
    }

    // A tree-fetch failure (Portal not installed, accessibility off, ...) degrades
    // to vision-only for this step rather than aborting the whole run.
    const tree = await opts.uiTree().catch(() => EMPTY_TREE);

    let screenshot = "";
    let screenshotBeforeAction = "";
    let decisionWidth = opts.width;
    let decisionHeight = opts.height;
    let xiangqiBoard: XiangqiBoardGeometry | undefined;
    if (opts.captureScreenshot) {
      const captured = opts.screenshot();
      if (!captured) {
        opts.log({ kind: "error", text: "无法获取屏幕画面(镜像未运行?)。" });
        return;
      }
      const frame = normalizeScreenshotFrame(captured, opts.width, opts.height);
      decisionWidth = frame.width;
      decisionHeight = frame.height;
      xiangqiBoard = frame.xiangqiBoard;
      screenshotBeforeAction = frame.dataUrl;
      // Set-of-Marks: number the interactive elements right on the image so the
      // model can visually match them to the element list indices.
      screenshot = await annotateScreenshot(frame.dataUrl, tree.nodes).catch(() => frame.dataUrl);
    }

    // A run with no screenshot and no tree on this screen has nothing to act on
    // at all — fail loudly here instead of sending a request the model can't use.
    if (!opts.captureScreenshot && tree.nodes.length === 0) {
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
        width: decisionWidth,
        height: decisionHeight,
        history: history.slice(-MAX_HISTORY),
        screenshot,
        uiTree: tree.nodes.length > 0 ? tree.nodes : undefined,
        xiangqiBoard,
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

    if (xiangqiBoard && isUnsafeRawXiangqiUtilityTap(decision.action, xiangqiBoard, opts.goal)) {
      opts.log({
        kind: "error",
        text: "检测到象棋棋盘,AI 准备裸点棋盘下方区域,为避免误点确认/新局/悔棋已停止。请使用 xiangqiMove 或 xiangqiTap。",
      });
      return;
    }

    // Element indices are only meaningful against the tree they were chosen from —
    // resolve to a plain tap now, both for execute() and for what we tell the model next turn.
    let resolved: AiAction = decision.action;
    let resolvedActions: AiAction[] | null = null;
    let historyAction: AiAction = decision.action;
    if (resolved.type === "xiangqiTap") {
      if (!xiangqiBoard) {
        opts.log({ kind: "error", text: "AI 返回了象棋格点动作,但当前截图未检测到棋盘网格,已停止。" });
        return;
      }
      const point = xiangqiPoint(xiangqiBoard, resolved.col, resolved.row);
      opts.log({
        kind: "info",
        text: `象棋格点映射:(${resolved.col},${resolved.row}) -> 模型截图坐标 (${point.x},${point.y})`,
      });
      resolved = scaleActionCoordinates(
        { type: "tap", ...point },
        { width: decisionWidth, height: decisionHeight },
        { width: opts.width, height: opts.height },
      );
    } else if (resolved.type === "xiangqiMove") {
      if (!xiangqiBoard) {
        opts.log({ kind: "error", text: "AI 返回了象棋棋步动作,但当前截图未检测到棋盘网格,已停止。" });
        return;
      }
      const points = xiangqiMovePoints(xiangqiBoard, resolved);
      opts.log({
        kind: "info",
        text:
          `象棋棋步映射:(${resolved.from.col},${resolved.from.row}) -> (${resolved.to.col},${resolved.to.row}),` +
          `模型截图坐标 (${points.from.x},${points.from.y}) -> (${points.to.x},${points.to.y})`,
      });
      resolvedActions = [
        scaleActionCoordinates(
          { type: "tap", ...points.from },
          { width: decisionWidth, height: decisionHeight },
          { width: opts.width, height: opts.height },
        ),
        scaleActionCoordinates(
          { type: "tap", ...points.to },
          { width: decisionWidth, height: decisionHeight },
          { width: opts.width, height: opts.height },
        ),
      ];
      resolved = resolvedActions[resolvedActions.length - 1]!;
    } else if (resolved.type === "tapElement") {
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
      historyAction = scaleActionCoordinates(
        resolved,
        { width: opts.width, height: opts.height },
        { width: decisionWidth, height: decisionHeight },
      );
    } else {
      resolved = scaleActionCoordinates(
        resolved,
        { width: decisionWidth, height: decisionHeight },
        { width: opts.width, height: opts.height },
      );
    }
    const mappingText = coordinateMappingText(decision.action, resolved);
    if (mappingText) opts.log({ kind: "info", text: mappingText });
    resolvedActions ??= [resolved];

    try {
      for (const action of resolvedActions) validateAiActionForScreen(action, opts.width, opts.height);
    } catch (e) {
      opts.log({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return;
    }

    const risk = detectRiskyAiAction(decision.action, { goal: opts.goal, tree });
    if (risk) {
      opts.log({ kind: "info", text: `高风险动作需确认:${risk.reason}` });
    }
    const beforeResult =
      (await opts.beforeExecute?.({
        step: step + 1,
        requestedAction: decision.action,
        action: resolved,
        tree,
        risk,
      })) ?? "execute";
    if (beforeResult === "stop") {
      opts.log({ kind: "info", text: "用户取消了下一步动作,AI 已停止。" });
      return;
    }

    try {
      for (const action of resolvedActions) await opts.execute(action);
    } catch (e) {
      opts.log({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return;
    }

    await sleep(SETTLE_MS);
    let afterTree = await opts.uiTree().catch(() => EMPTY_TREE);
    let treeProgress = treeShowsProgress(tree, afterTree);
    let visualProgress = screenshotShowsProgress(opts, screenshotBeforeAction, decisionWidth, decisionHeight);
    if (!treeProgress && !visualProgress) {
      // Slow screens: give it one more beat before concluding nothing happened.
      await sleep(SETTLE_RETRY_MS);
      afterTree = await opts.uiTree().catch(() => EMPTY_TREE);
      treeProgress = treeShowsProgress(tree, afterTree);
      visualProgress = screenshotShowsProgress(opts, screenshotBeforeAction, decisionWidth, decisionHeight);
    }
    const progressed = treeProgress || visualProgress;
    const outcome = summarizeActionOutcome(tree, afterTree, visualProgress);
    const entry: AiHistoryEntry = { thought: decision.thought, action: historyAction, outcome };
    history.push(entry);
    opts.log({ kind: "info", text: `执行结果:${outcome}` });

    if (progressed) {
      repeatCount = 0;
      lastResolvedJson = null;
      recentStalledActions.length = 0;
      oscillationWarned = false;
      continue;
    }

    // Repetition is only a problem when the screen/tree did not move forward.
    const resolvedJson = JSON.stringify(resolvedActions);
    repeatCount = resolvedJson === lastResolvedJson ? repeatCount + 1 : 1;
    lastResolvedJson = resolvedJson;
    if (repeatCount > MAX_REPEATED_ACTION) {
      opts.log({
        kind: "error",
        text: `已连续 ${MAX_REPEATED_ACTION} 次执行同一个动作但没有效果,可能卡住了,已自动停止(试试换个更明确的目标描述)。`,
      });
      return;
    }
    if (repeatCount >= 2) {
      // Give the model a chance to rescue itself before the hard stop above.
      entry.outcome =
        `${outcome} WARNING: this exact action has now been tried ${repeatCount} times with no visible ` +
        "effect — do NOT repeat it; try a different element, scroll, or go back.";
      opts.log({ kind: "info", text: `同一动作已连续 ${repeatCount} 次无效果,已提醒 AI 换思路。` });
    }

    recentStalledActions.push(resolved);
    if (detectActionOscillation(recentStalledActions, OSCILLATION_WINDOW)) {
      if (!oscillationWarned) {
        oscillationWarned = true;
        recentStalledActions.length = 0;
        entry.outcome =
          `${entry.outcome} WARNING: you are alternating between the same actions with no progress — ` +
          "change strategy entirely (different element, scroll, or go back).";
        opts.log({ kind: "info", text: "检测到反复横跳,已提醒 AI 更换策略;再次出现将自动停止。" });
      } else {
        opts.log({
          kind: "error",
          text: "检测到 AI 在最近几步里反复横跳且屏幕没有变化,可能没有取得进展,已自动停止。",
        });
        return;
      }
    }
  }

  opts.log({ kind: "info", text: `已达到最大步数(${opts.maxSteps}),自动停止。` });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function summarizeActionOutcome(before: PortalTree, after: PortalTree, visualProgress = false): string {
  if (before.nodes.length === 0 && after.nodes.length === 0) {
    if (visualProgress) return "截图已变化;下一步将继续依赖最新截图判断。";
    return "未读取到无障碍树;下一步将继续依赖最新截图判断。";
  }

  const changes: string[] = [];
  if (before.currentApp && after.currentApp && before.currentApp !== after.currentApp) {
    changes.push(`App changed: ${before.currentApp} -> ${after.currentApp}`);
  } else if (!before.currentApp && after.currentApp) {
    changes.push(`Current app: ${after.currentApp}`);
  }

  if (before.keyboardVisible !== after.keyboardVisible && after.keyboardVisible !== undefined) {
    changes.push(`Keyboard visible: ${after.keyboardVisible ? "yes" : "no"}`);
  }

  const nodeDelta = after.nodes.length - before.nodes.length;
  if (nodeDelta !== 0) {
    changes.push(`Element count: ${before.nodes.length} -> ${after.nodes.length}`);
  }

  // Text-level diff tells the model *what* changed, not just that something
  // did — "New on screen: 已发送" is real feedback, a node count isn't.
  const beforeTexts = nodeTexts(before);
  const afterTexts = nodeTexts(after);
  const appeared = [...afterTexts].filter((t) => !beforeTexts.has(t)).slice(0, 3);
  const gone = [...beforeTexts].filter((t) => !afterTexts.has(t)).slice(0, 3);
  if (appeared.length > 0) changes.push(`New on screen: ${appeared.map(quoteShort).join(", ")}`);
  if (gone.length > 0) changes.push(`Disappeared: ${gone.map(quoteShort).join(", ")}`);
  if (visualProgress) changes.push("Screenshot changed");

  if (changes.length > 0) return changes.join("; ");
  return "无障碍树未显示明显变化;下一步将用新截图/新控件列表继续判断。";
}

function screenshotShowsProgress(
  opts: AgentOptions,
  beforeDataUrl: string,
  fallbackWidth: number,
  fallbackHeight: number,
): boolean {
  if (!opts.captureScreenshot || !beforeDataUrl) return false;
  const captured = opts.screenshot();
  if (!captured) return false;
  const after = normalizeScreenshotFrame(captured, fallbackWidth, fallbackHeight);
  return after.dataUrl !== beforeDataUrl;
}

function isUnsafeRawXiangqiUtilityTap(action: AiAction, board: XiangqiBoardGeometry, goal: string): boolean {
  if (action.type !== "tap" && action.type !== "longPress") return false;
  if (allowsXiangqiUtilityTap(goal)) return false;
  return action.y > board.bottom + board.cellHeight * 0.35;
}

function allowsXiangqiUtilityTap(goal: string): boolean {
  return /新局|悔棋|确认|返回|退出|菜单|重新开始/.test(goal);
}

function nodeTexts(tree: PortalTree): Set<string> {
  return new Set(tree.nodes.map((n) => n.text).filter((t): t is string => Boolean(t)));
}

function quoteShort(text: string, max = 40): string {
  return `"${text.length > max ? `${text.slice(0, max)}…` : text}"`;
}

function treeShowsProgress(before: PortalTree, after: PortalTree): boolean {
  if (before.currentApp && after.currentApp && before.currentApp !== after.currentApp) return true;
  if (!before.currentApp && Boolean(after.currentApp)) return true;
  if (before.keyboardVisible !== after.keyboardVisible && after.keyboardVisible !== undefined) return true;
  if (after.nodes.length !== before.nodes.length) return true;
  // Same node count but different visible texts = in-place page update.
  const beforeTexts = nodeTexts(before);
  const afterTexts = nodeTexts(after);
  if (beforeTexts.size !== afterTexts.size) return true;
  for (const t of afterTexts) if (!beforeTexts.has(t)) return true;
  return false;
}

function normalizeScreenshotFrame(
  captured: string | ScreenshotFrame,
  fallbackWidth: number,
  fallbackHeight: number,
): ScreenshotFrame {
  if (typeof captured === "string") {
    return { dataUrl: captured, width: fallbackWidth, height: fallbackHeight };
  }
  return {
    dataUrl: captured.dataUrl,
    width: validDimensionOr(captured.width, fallbackWidth),
    height: validDimensionOr(captured.height, fallbackHeight),
    xiangqiBoard: captured.xiangqiBoard,
  };
}

function scaleActionCoordinates(action: AiAction, from: ScreenSize, to: ScreenSize): AiAction {
  if (from.width === to.width && from.height === to.height) return action;
  switch (action.type) {
    case "tap": {
      const p = scalePoint(action.x, action.y, from, to);
      return { ...action, ...p };
    }
    case "longPress": {
      const p = scalePoint(action.x, action.y, from, to);
      return { ...action, ...p };
    }
    case "swipe": {
      const p1 = scalePoint(action.x1, action.y1, from, to);
      const p2 = scalePoint(action.x2, action.y2, from, to);
      return { ...action, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    }
    default:
      return action;
  }
}

function coordinateMappingText(requested: AiAction, resolved: AiAction): string | null {
  if (requested.type === "tap" && resolved.type === "tap" && (requested.x !== resolved.x || requested.y !== resolved.y)) {
    return `坐标映射:模型截图坐标 (${requested.x},${requested.y}) -> 执行坐标 (${resolved.x},${resolved.y})`;
  }
  if (
    requested.type === "longPress" &&
    resolved.type === "longPress" &&
    (requested.x !== resolved.x || requested.y !== resolved.y)
  ) {
    return `坐标映射:模型截图坐标 (${requested.x},${requested.y}) -> 执行坐标 (${resolved.x},${resolved.y})`;
  }
  if (
    requested.type === "swipe" &&
    resolved.type === "swipe" &&
    (requested.x1 !== resolved.x1 ||
      requested.y1 !== resolved.y1 ||
      requested.x2 !== resolved.x2 ||
      requested.y2 !== resolved.y2)
  ) {
    return (
      `坐标映射:模型截图滑动 (${requested.x1},${requested.y1})->(${requested.x2},${requested.y2}) ` +
      `-> 执行滑动 (${resolved.x1},${resolved.y1})->(${resolved.x2},${resolved.y2})`
    );
  }
  return null;
}

interface ScreenSize {
  width: number;
  height: number;
}

function scalePoint(x: number, y: number, from: ScreenSize, to: ScreenSize): { x: number; y: number } {
  if (from.width <= 0 || from.height <= 0) return { x, y };
  return {
    x: Math.round((x / from.width) * to.width),
    y: Math.round((y / from.height) * to.height),
  };
}

function validDimensionOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}
