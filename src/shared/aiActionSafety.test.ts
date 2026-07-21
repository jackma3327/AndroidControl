import { describe, expect, it } from "vitest";

import type { AiAction, PortalTree } from "./types.js";
import {
  detectRiskyAiGoal,
  detectActionOscillation,
  detectRiskyAiAction,
  validateAiActionForScreen,
} from "./aiActionSafety.js";

describe("validateAiActionForScreen", () => {
  it("accepts coordinates inside the live stream bounds", () => {
    expect(validateAiActionForScreen({ type: "tap", x: 1079, y: 2399 }, 1080, 2400)).toEqual({
      type: "tap",
      x: 1079,
      y: 2399,
    });
  });

  it("rejects taps outside the live stream bounds", () => {
    expect(() => validateAiActionForScreen({ type: "tap", x: 1080, y: 1200 }, 1080, 2400)).toThrow(
      /坐标越界/,
    );
  });

  it("rejects swipes with an off-screen endpoint", () => {
    expect(() =>
      validateAiActionForScreen({ type: "swipe", x1: 100, y1: 100, x2: -1, y2: 600 }, 1080, 2400),
    ).toThrow(/坐标越界/);
  });

  it("rejects keycodes outside the agent allowlist", () => {
    expect(() => validateAiActionForScreen({ type: "key", keycode: 26 }, 1080, 2400)).toThrow(/不允许/);
  });

  it("keeps common navigation and typing keycodes available", () => {
    expect(validateAiActionForScreen({ type: "key", keycode: 4 }, 1080, 2400)).toEqual({
      type: "key",
      keycode: 4,
    });
    expect(validateAiActionForScreen({ type: "key", keycode: 66 }, 1080, 2400)).toEqual({
      type: "key",
      keycode: 66,
    });
  });

  it("rejects wait durations that would stall a run", () => {
    expect(() => validateAiActionForScreen({ type: "wait", ms: 60_000 }, 1080, 2400)).toThrow(/等待时间/);
  });

  it("accepts non-ASCII text (routed through the clipboard-paste channel)", () => {
    expect(validateAiActionForScreen({ type: "text", text: "搜索小米手机" }, 1080, 2400)).toEqual({
      type: "text",
      text: "搜索小米手机",
    });
  });

  it("validates longPress coordinates like a tap", () => {
    expect(validateAiActionForScreen({ type: "longPress", x: 500, y: 600 }, 1080, 2400)).toEqual({
      type: "longPress",
      x: 500,
      y: 600,
    });
    expect(() => validateAiActionForScreen({ type: "longPress", x: 1080, y: 600 }, 1080, 2400)).toThrow(
      /坐标越界/,
    );
  });

  it("accepts semantic scroll actions without coordinate checks", () => {
    expect(validateAiActionForScreen({ type: "scroll", direction: "down" }, 1080, 2400)).toEqual({
      type: "scroll",
      direction: "down",
    });
  });

  it("accepts structured Xiangqi moves and rejects off-board grid points", () => {
    expect(
      validateAiActionForScreen(
        { type: "xiangqiMove", from: { col: 6, row: 4 }, to: { col: 4, row: 4 } },
        1080,
        2400,
      ),
    ).toEqual({ type: "xiangqiMove", from: { col: 6, row: 4 }, to: { col: 4, row: 4 } });

    expect(() =>
      validateAiActionForScreen(
        { type: "xiangqiMove", from: { col: 9, row: 4 }, to: { col: 4, row: 4 } },
        1080,
        2400,
      ),
    ).toThrow(/象棋格点越界/);
  });
});

describe("detectRiskyAiAction", () => {
  const paymentTree: PortalTree = {
    capturedAt: 1,
    currentApp: "Wallet",
    nodes: [
      {
        index: 8,
        text: "确认支付",
        className: "Button",
        resourceId: "com.example:id/pay",
        bounds: { left: 10, top: 10, right: 200, bottom: 100 },
        clickable: true,
      },
    ],
  };

  it("flags payment-like actions before execution", () => {
    const risk = detectRiskyAiAction({ type: "tapElement", index: 8 }, { goal: "帮我完成付款", tree: paymentTree });
    expect(risk?.matchedKeywords).toContain("支付");
  });

  it("does not flag every step just because the overall goal has a risky word", () => {
    const risk = detectRiskyAiAction(
      { type: "tap", x: 100, y: 200 },
      { goal: "删除这个账号", tree: { capturedAt: 1, nodes: [] } },
    );
    expect(risk).toBeNull();
  });

  it("checks only the node containing a coordinate tap, not every risky word on screen", () => {
    const tree: PortalTree = {
      capturedAt: 1,
      nodes: [
        {
          index: 1,
          text: "普通商品",
          className: "TextView",
          resourceId: "item",
          bounds: { left: 0, top: 0, right: 200, bottom: 100 },
          clickable: false,
        },
        {
          index: 2,
          text: "确认支付",
          className: "Button",
          resourceId: "pay",
          bounds: { left: 0, top: 900, right: 300, bottom: 1000 },
          clickable: true,
        },
      ],
    };

    expect(detectRiskyAiAction({ type: "tap", x: 100, y: 50 }, { goal: "浏览列表", tree })).toBeNull();
    expect(detectRiskyAiAction({ type: "tap", x: 100, y: 950 }, { goal: "浏览列表", tree })?.matchedKeywords).toContain(
      "支付",
    );
  });

  it("uses word boundaries for English risk keywords", () => {
    const tree: PortalTree = {
      capturedAt: 1,
      nodes: [
        {
          index: 1,
          text: "allowance details",
          className: "TextView",
          resourceId: "summary",
          bounds: { left: 0, top: 0, right: 300, bottom: 100 },
          clickable: false,
        },
      ],
    };

    expect(detectRiskyAiAction({ type: "tap", x: 20, y: 20 }, { goal: "read", tree })).toBeNull();
  });

  it("flags a longPress landing on a risky node, like a tap", () => {
    const risk = detectRiskyAiAction({ type: "longPress", x: 100, y: 50 }, { goal: "整理列表", tree: paymentTree });
    expect(risk?.matchedKeywords).toContain("支付");
  });

  it("does not flag passive actions", () => {
    expect(detectRiskyAiAction({ type: "wait", ms: 500 }, { goal: "等待页面加载", tree: paymentTree })).toBeNull();
    expect(
      detectRiskyAiAction({ type: "scroll", direction: "down" }, { goal: "浏览", tree: paymentTree }),
    ).toBeNull();
    expect(
      detectRiskyAiAction(
        { type: "done", success: true, reason: "ok" },
        { goal: "确认支付结果", tree: paymentTree },
      ),
    ).toBeNull();
  });
});

describe("detectRiskyAiGoal", () => {
  it("flags a risky goal once without forcing every action confirmation", () => {
    const risk = detectRiskyAiGoal("帮我登录并删除账号");
    expect(risk?.matchedKeywords).toEqual(expect.arrayContaining(["登录", "删除"]));
    expect(risk?.level).toBe("critical");
  });
});

describe("detectActionOscillation", () => {
  it("detects an A/B loop across the recent action window", () => {
    const actions: AiAction[] = [
      { type: "tap", x: 1, y: 1 },
      { type: "key", keycode: 4 },
      { type: "tap", x: 1, y: 1 },
      { type: "key", keycode: 4 },
      { type: "tap", x: 1, y: 1 },
      { type: "key", keycode: 4 },
    ];
    expect(detectActionOscillation(actions)).toBe(true);
  });

  it("does not flag varied progress", () => {
    const actions: AiAction[] = [
      { type: "tap", x: 1, y: 1 },
      { type: "tap", x: 2, y: 2 },
      { type: "tap", x: 3, y: 3 },
      { type: "tap", x: 4, y: 4 },
      { type: "tap", x: 5, y: 5 },
      { type: "tap", x: 6, y: 6 },
    ];
    expect(detectActionOscillation(actions)).toBe(false);
  });
});
