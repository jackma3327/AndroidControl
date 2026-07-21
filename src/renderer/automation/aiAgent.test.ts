import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiLogEntry } from "./aiAgent.js";
import { runAiAgent } from "./aiAgent.js";

function stubAiStep(action: unknown, thought = "next"): void {
  vi.stubGlobal("window", {
    api: {
      ai: {
        step: vi.fn().mockResolvedValue({ thought, action }),
      },
    },
  });
}

describe("runAiAgent safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects out-of-bounds model coordinates before executing", async () => {
    stubAiStep({ type: "tap", x: 9999, y: 20 });
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "open settings",
      width: 1080,
      height: 2400,
      maxSteps: 1,
      screenshot: () => "data:image/jpeg;base64,AAAA",
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({ nodes: [], capturedAt: 1 }),
      captureScreenshot: true,
    });

    expect(execute).not.toHaveBeenCalled();
    expect(log).toContainEqual({ kind: "error", text: "坐标越界:(9999, 20) 不在 0..1079, 0..2399 内" });
  });

  it("maps screenshot-space tap coordinates back to the live stream before executing", async () => {
    stubAiStep({ type: "tap", x: 230, y: 512 });
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "tap the target",
      width: 1440,
      height: 3200,
      maxSteps: 1,
      screenshot: () => ({
        dataUrl: "data:image/jpeg;base64,AAAA",
        width: 461,
        height: 1024,
      }),
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({ nodes: [], capturedAt: 1 }),
      captureScreenshot: true,
    });

    expect(window.api.ai.step).toHaveBeenCalledWith(expect.objectContaining({ width: 461, height: 1024 }));
    expect(execute).toHaveBeenCalledWith({ type: "tap", x: 718, y: 1600 });
    expect(log).toContainEqual({
      kind: "info",
      text: "坐标映射:模型截图坐标 (230,512) -> 执行坐标 (718,1600)",
    });
  });

  it("resolves a structured Xiangqi board tap through the detected board geometry", async () => {
    stubAiStep({ type: "xiangqiTap", col: 1, row: 5 });
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "move a Xiangqi piece",
      width: 1440,
      height: 3200,
      maxSteps: 1,
      screenshot: () => ({
        dataUrl: "data:image/jpeg;base64,AAAA",
        width: 461,
        height: 1024,
        xiangqiBoard: { left: 20, top: 30, right: 276, bottom: 318, cellWidth: 32, cellHeight: 32 },
      }),
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({ nodes: [], capturedAt: 1 }),
      captureScreenshot: true,
    });

    expect(window.api.ai.step).toHaveBeenCalledWith(
      expect.objectContaining({
        xiangqiBoard: { left: 20, top: 30, right: 276, bottom: 318, cellWidth: 32, cellHeight: 32 },
      }),
    );
    expect(execute).toHaveBeenCalledWith({ type: "tap", x: 162, y: 594 });
    expect(log).toContainEqual({ kind: "info", text: "象棋格点映射:(1,5) -> 模型截图坐标 (52,190)" });
  });

  it("resolves a structured Xiangqi move into source and target taps", async () => {
    stubAiStep({ type: "xiangqiMove", from: { col: 6, row: 4 }, to: { col: 4, row: 4 } });
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "win the Xiangqi game",
      width: 1440,
      height: 3200,
      maxSteps: 1,
      screenshot: () => ({
        dataUrl: "data:image/jpeg;base64,AAAA",
        width: 461,
        height: 1024,
        xiangqiBoard: { left: 20, top: 30, right: 276, bottom: 318, cellWidth: 32, cellHeight: 32 },
      }),
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({ nodes: [], capturedAt: 1 }),
      captureScreenshot: true,
    });

    expect(execute).toHaveBeenNthCalledWith(1, { type: "tap", x: 662, y: 494 });
    expect(execute).toHaveBeenNthCalledWith(2, { type: "tap", x: 462, y: 494 });
    expect(log).toContainEqual({
      kind: "info",
      text: "象棋棋步映射:(6,4) -> (4,4),模型截图坐标 (212,158) -> (148,158)",
    });
  });

  it("blocks raw taps in the Xiangqi bottom button area while a board is active", async () => {
    stubAiStep({ type: "tap", x: 240, y: 360 });
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "赢得象棋胜利",
      width: 1440,
      height: 3200,
      maxSteps: 1,
      screenshot: () => ({
        dataUrl: "data:image/jpeg;base64,AAAA",
        width: 461,
        height: 1024,
        xiangqiBoard: { left: 20, top: 30, right: 276, bottom: 318, cellWidth: 32, cellHeight: 32 },
      }),
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({ nodes: [], capturedAt: 1 }),
      captureScreenshot: true,
    });

    expect(execute).not.toHaveBeenCalled();
    expect(log).toContainEqual({
      kind: "error",
      text: "检测到象棋棋盘,AI 准备裸点棋盘下方区域,为避免误点确认/新局/悔棋已停止。请使用 xiangqiMove 或 xiangqiTap。",
    });
  });

  it("passes high-risk actions through beforeExecute and stops cleanly when declined", async () => {
    stubAiStep({ type: "tapElement", index: 8 });
    const beforeExecute = vi.fn().mockResolvedValue("stop");
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "帮我完成付款",
      width: 1080,
      height: 2400,
      maxSteps: 1,
      screenshot: () => "data:image/jpeg;base64,AAAA",
      execute,
      beforeExecute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({
        capturedAt: 1,
        nodes: [
          {
            index: 8,
            text: "确认支付",
            className: "Button",
            resourceId: "com.example:id/pay",
            bounds: { left: 100, top: 100, right: 300, bottom: 220 },
            clickable: true,
          },
        ],
      }),
      captureScreenshot: true,
    });

    expect(beforeExecute).toHaveBeenCalledWith(
      expect.objectContaining({
        risk: expect.objectContaining({ matchedKeywords: expect.arrayContaining(["支付"]) }),
      }),
    );
    expect(execute).not.toHaveBeenCalled();
    expect(log).toContainEqual({ kind: "info", text: "用户取消了下一步动作,AI 已停止。" });
  });

  it("does not capture screenshots for a text-only model", async () => {
    stubAiStep({ type: "done", success: true, reason: "ok" });
    const screenshot = vi.fn(() => "data:image/jpeg;base64,AAAA");

    await runAiAgent({
      goal: "open settings",
      width: 1080,
      height: 2400,
      maxSteps: 1,
      screenshot,
      execute: vi.fn(),
      log: vi.fn(),
      isAborted: () => false,
      uiTree: async () => ({
        nodes: [
          {
            index: 1,
            text: "Settings",
            className: "TextView",
            resourceId: "settings",
            bounds: { left: 1, top: 1, right: 100, bottom: 80 },
            clickable: false,
          },
        ],
        capturedAt: 1,
      }),
      captureScreenshot: false,
    });

    expect(screenshot).not.toHaveBeenCalled();
    expect(window.api.ai.step).toHaveBeenCalledWith(expect.objectContaining({ screenshot: "" }));
  });

  it("allows repeated scrolling when the accessibility tree keeps changing", async () => {
    const actions = [
      { type: "swipe", x1: 500, y1: 1800, x2: 500, y2: 500, durationMs: 300 },
      { type: "swipe", x1: 500, y1: 1800, x2: 500, y2: 500, durationMs: 300 },
      { type: "swipe", x1: 500, y1: 1800, x2: 500, y2: 500, durationMs: 300 },
      { type: "swipe", x1: 500, y1: 1800, x2: 500, y2: 500, durationMs: 300 },
      { type: "done", success: true, reason: "found" },
    ];
    let step = 0;
    vi.stubGlobal("window", {
      api: {
        ai: {
          step: vi.fn(async () => ({ thought: "scroll", action: actions[step++] })),
        },
      },
    });
    let treeRead = 0;
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "向下滚动直到找到目标",
      width: 1080,
      height: 2400,
      maxSteps: 6,
      screenshot: () => "data:image/jpeg;base64,AAAA",
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({
        capturedAt: treeRead,
        nodes: Array.from({ length: treeRead++ + 1 }, (_, index) => ({
          index,
          text: `item ${index}`,
          className: "TextView",
          resourceId: `item-${index}`,
          bounds: { left: 0, top: index * 20, right: 200, bottom: index * 20 + 10 },
          clickable: false,
        })),
      }),
      captureScreenshot: true,
    });

    expect(execute).toHaveBeenCalledTimes(4);
    expect(log.some((entry) => entry.kind === "error" && entry.text.includes("连续"))).toBe(false);
  });

  it("treats screenshot changes as progress when the accessibility tree is empty", async () => {
    const actions = [
      { type: "tap", x: 100, y: 100 },
      { type: "tap", x: 100, y: 100 },
      { type: "tap", x: 100, y: 100 },
      { type: "tap", x: 100, y: 100 },
      { type: "done", success: true, reason: "ok" },
    ];
    let step = 0;
    let screenshotRead = 0;
    vi.stubGlobal("window", {
      api: {
        ai: {
          step: vi.fn(async () => ({ thought: "tap", action: actions[step++] })),
        },
      },
    });
    const execute = vi.fn();
    const log: AiLogEntry[] = [];

    await runAiAgent({
      goal: "操作一个没有无障碍树的游戏页面",
      width: 1080,
      height: 2400,
      maxSteps: 6,
      screenshot: () => `data:image/jpeg;base64,FRAME_${screenshotRead++}`,
      execute,
      log: (entry) => log.push(entry),
      isAborted: () => false,
      uiTree: async () => ({ nodes: [], capturedAt: 1 }),
      captureScreenshot: true,
    });

    expect(execute).toHaveBeenCalledTimes(4);
    expect(log).toContainEqual({ kind: "done", success: true, text: "ok" });
    expect(log.some((entry) => entry.kind === "error" && entry.text.includes("连续"))).toBe(false);
  });

  it(
    "warns the model about ineffective repeats before the hard stop",
    async () => {
      const step = vi.fn(async (_req: { history: { outcome?: string }[] }) => ({
        thought: "tap it",
        action: { type: "tap", x: 100, y: 100 },
      }));
      vi.stubGlobal("window", { api: { ai: { step } } });
      const log: AiLogEntry[] = [];
      const staticTree = {
        capturedAt: 1,
        nodes: [
          {
            index: 1,
            text: "静态页面",
            className: "TextView",
            resourceId: "static",
            bounds: { left: 0, top: 0, right: 100, bottom: 100 },
            clickable: false,
          },
        ],
      };

      await runAiAgent({
        goal: "点开一个没反应的按钮",
        width: 1080,
        height: 2400,
        maxSteps: 10,
        screenshot: () => "data:image/jpeg;base64,AAAA",
        execute: vi.fn(),
        log: (entry) => log.push(entry),
        isAborted: () => false,
        uiTree: async () => staticTree,
        captureScreenshot: true,
      });

      // The hard stop still fires eventually…
      expect(log.some((entry) => entry.kind === "error" && entry.text.includes("连续"))).toBe(true);
      // …but before that, a later request carried a self-rescue WARNING in its history.
      const laterCall = step.mock.calls.at(-1)![0];
      expect(laterCall.history.some((h) => h.outcome?.includes("WARNING"))).toBe(true);
    },
    15_000,
  );
});
