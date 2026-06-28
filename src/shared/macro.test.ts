import { describe, expect, it } from "vitest";

import type { Macro, MacroEvent } from "./types.js";
import { buildSchedule, parseMacro, serializeMacro, summarize } from "./macro.js";

function macro(events: MacroEvent[]): Macro {
  return { name: "demo", version: 1, recordedAt: 1000, width: 1080, height: 2400, events };
}

describe("serializeMacro / parseMacro", () => {
  it("round-trips a recorded macro", () => {
    const m = macro([
      { t: 0, control: { kind: "touch", action: "down", x: 10, y: 20, width: 1080, height: 2400 } },
      { t: 120, control: { kind: "key", action: "down", keycode: 3 } },
    ]);
    expect(parseMacro(serializeMacro(m))).toEqual(m);
  });

  it("rejects non-JSON text", () => {
    expect(() => parseMacro("not json")).toThrow(/not valid JSON/);
  });

  it("rejects an unsupported version", () => {
    expect(() => parseMacro(JSON.stringify({ ...macro([]), version: 2 }))).toThrow(/version/);
  });

  it("rejects an event with an unknown control kind", () => {
    const bad = { ...macro([]), events: [{ t: 0, control: { kind: "rotate" } }] };
    expect(() => parseMacro(JSON.stringify(bad))).toThrow(/unknown kind/);
  });

  it("rejects a non-numeric event offset", () => {
    const bad = { ...macro([]), events: [{ t: "soon", control: { kind: "backOrScreenOn", action: "down" } }] };
    expect(() => parseMacro(JSON.stringify(bad))).toThrow(/\.t must be a number/);
  });
});

describe("buildSchedule", () => {
  it("converts absolute offsets into inter-step delays", () => {
    const steps = buildSchedule([
      { t: 100, control: { kind: "key", action: "down", keycode: 3 } },
      { t: 250, control: { kind: "key", action: "up", keycode: 3 } },
      { t: 250, control: { kind: "backOrScreenOn", action: "down" } },
    ]);
    expect(steps.map((s) => s.delayMs)).toEqual([100, 150, 0]);
  });

  it("sorts out-of-order events and never yields a negative delay", () => {
    const steps = buildSchedule([
      { t: 300, control: { kind: "backOrScreenOn", action: "up" } },
      { t: 100, control: { kind: "backOrScreenOn", action: "down" } },
    ]);
    expect(steps.map((s) => s.delayMs)).toEqual([100, 200]);
  });

  it("returns no steps for an empty macro", () => {
    expect(buildSchedule([])).toEqual([]);
  });
});

describe("summarize", () => {
  it("reports count and duration from the last event", () => {
    const s = summarize(
      macro([
        { t: 0, control: { kind: "backOrScreenOn", action: "down" } },
        { t: 480, control: { kind: "backOrScreenOn", action: "up" } },
      ]),
    );
    expect(s).toMatchObject({ name: "demo", eventCount: 2, durationMs: 480, width: 1080 });
  });

  it("treats an empty macro as zero duration", () => {
    expect(summarize(macro([])).durationMs).toBe(0);
  });
});
