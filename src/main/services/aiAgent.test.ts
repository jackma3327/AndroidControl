import { describe, expect, it } from "vitest";

import { historyText, parseDecision, validateAction } from "./aiAgent.js";

describe("parseDecision", () => {
  it("parses a clean JSON object", () => {
    const d = parseDecision('{"thought":"tap login","action":{"type":"tap","x":100,"y":200}}');
    expect(d.thought).toBe("tap login");
    expect(d.action).toEqual({ type: "tap", x: 100, y: 200 });
  });

  it("tolerates ```json fences and surrounding prose", () => {
    const raw = 'Sure!\n```json\n{"thought":"go back","action":{"type":"key","keycode":4}}\n```';
    expect(parseDecision(raw).action).toEqual({ type: "key", keycode: 4 });
  });

  it("ignores braces inside string values when scanning", () => {
    const d = parseDecision('{"thought":"type {x}","action":{"type":"text","text":"a{b}c"}}');
    expect(d.action).toEqual({ type: "text", text: "a{b}c" });
  });

  it("rounds float coordinates to ints", () => {
    const d = parseDecision('{"thought":"","action":{"type":"swipe","x1":10.4,"y1":20.6,"x2":30,"y2":40}}');
    expect(d.action).toEqual({ type: "swipe", x1: 10, y1: 21, x2: 30, y2: 40, durationMs: undefined });
  });

  it("throws on unknown action types", () => {
    expect(() => parseDecision('{"action":{"type":"fly"}}')).toThrow();
  });

  it("throws when no JSON object is present", () => {
    expect(() => parseDecision("I cannot help with that.")).toThrow();
  });
});

describe("validateAction", () => {
  it("accepts a done action with reason", () => {
    expect(validateAction({ type: "done", success: true, reason: "ok" })).toEqual({
      type: "done",
      success: true,
      reason: "ok",
    });
  });

  it("rejects tap with non-numeric coordinates", () => {
    expect(() => validateAction({ type: "tap", x: "left", y: 5 })).toThrow();
  });
});

describe("historyText", () => {
  it("labels an empty history", () => {
    expect(historyText([])).toBe("(no actions yet)");
  });

  it("numbers entries with their action JSON", () => {
    const text = historyText([{ thought: "open", action: { type: "tap", x: 1, y: 2 } }]);
    expect(text).toContain("1. open ->");
    expect(text).toContain('"type":"tap"');
  });
});
