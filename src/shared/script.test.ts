import { describe, expect, it } from "vitest";

import type { Script, ScriptStep } from "./script.js";
import { compileScript, parseScript, scriptToMacro } from "./script.js";

function script(steps: ScriptStep[]): Script {
  return { name: "s", version: 1, width: 1080, height: 2400, steps };
}

describe("compileScript", () => {
  it("lowers a tap into down then up with a hold gap and shared coords", () => {
    const ev = compileScript(script([{ op: "tap", x: 100, y: 200, holdMs: 80 }]));
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ t: 0, control: { kind: "touch", action: "down", x: 100, y: 200 } });
    expect(ev[1]).toMatchObject({ t: 80, control: { kind: "touch", action: "up", x: 100, y: 200 } });
  });

  it("interpolates a swipe into down + moves + up that span the duration", () => {
    const ev = compileScript(script([{ op: "swipe", x1: 0, y1: 0, x2: 300, y2: 600, durationMs: 320 }]));
    expect(ev[0]!.control).toMatchObject({ action: "down", x: 0, y: 0 });
    expect(ev[ev.length - 1]!.control).toMatchObject({ action: "up", x: 300, y: 600 });
    // 320ms / 16ms ≈ 20 moves, so 1 down + 20 moves + 1 up.
    expect(ev).toHaveLength(22);
    // Timeline is monotonic and ends at the requested duration.
    expect(ev[ev.length - 1]!.t).toBe(320);
    for (let i = 1; i < ev.length; i++) expect(ev[i]!.t).toBeGreaterThanOrEqual(ev[i - 1]!.t);
    // A midpoint move sits halfway along the line.
    const mid = ev[Math.floor(ev.length / 2)]!.control as { x: number; y: number };
    expect(mid.x).toBeGreaterThan(0);
    expect(mid.x).toBeLessThan(300);
  });

  it("advances the clock on sleep so later steps shift", () => {
    const ev = compileScript(
      script([
        { op: "back" },
        { op: "sleep", ms: 500 },
        { op: "key", keycode: 3 },
      ]),
    );
    const keyDown = ev.find((e) => e.control.kind === "key")!;
    expect(keyDown.t).toBe(500);
  });

  it("maps key and back to paired down/up events", () => {
    const ev = compileScript(script([{ op: "key", keycode: 26 }, { op: "back" }]));
    const tag = (c: (typeof ev)[number]["control"]): [string, string] => [
      c.kind,
      "action" in c ? c.action : "",
    ];
    expect(ev.map((e) => tag(e.control))).toEqual([
      ["key", "down"],
      ["key", "up"],
      ["backOrScreenOn", "down"],
      ["backOrScreenOn", "up"],
    ]);
  });
});

describe("scriptToMacro", () => {
  it("produces a saveable macro carrying the authoring resolution", () => {
    const m = scriptToMacro(script([{ op: "tap", x: 1, y: 2 }]), 999);
    expect(m).toMatchObject({ name: "s", version: 1, recordedAt: 999, width: 1080, height: 2400 });
    expect(m.events.length).toBe(2);
  });
});

describe("parseScript", () => {
  it("round-trips a valid script and keeps optional fields", () => {
    const s = script([{ op: "swipe", x1: 0, y1: 0, x2: 10, y2: 10, durationMs: 200 }]);
    expect(parseScript(JSON.stringify(s))).toEqual(s);
  });

  it("rejects an unknown op", () => {
    const bad = { ...script([]), steps: [{ op: "pinch" }] };
    expect(() => parseScript(JSON.stringify(bad))).toThrow(/op is missing or unknown/);
  });

  it("rejects a tap missing coordinates", () => {
    const bad = { ...script([]), steps: [{ op: "tap", x: 1 }] };
    expect(() => parseScript(JSON.stringify(bad))).toThrow(/\.y must be a number/);
  });
});
