/**
 * Declarative automation scripts (M4). A script is a human-authored list of
 * high-level steps (tap / swipe / key / back / sleep) against a known
 * resolution. `compileScript` lowers it — purely — into the same timed
 * {@link MacroEvent} stream the recorder produces, so scripts ride the existing
 * buildSchedule + MacroPlayer replay path and can be saved as macros. All the
 * timing/interpolation math lives here and is unit-tested (script.test.ts).
 */

import type { Macro, MacroEvent, ScrcpyControl } from "./types.js";

/** One high-level scripted action. Coordinates are in authoring-device pixels. */
export type ScriptStep =
  | { op: "tap"; x: number; y: number; holdMs?: number }
  | { op: "swipe"; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
  | { op: "key"; keycode: number }
  | { op: "back" }
  | { op: "sleep"; ms: number };

export interface Script {
  name: string;
  version: 1;
  /** Resolution the coordinates are authored against, in device pixels. */
  width: number;
  height: number;
  steps: ScriptStep[];
}

/** Press-to-release gap for a tap, ms — long enough to register as a real tap. */
const TAP_HOLD_MS = 60;
/** Default swipe duration when a step omits one, ms. */
const SWIPE_MS = 300;
/** Target interval between interpolated swipe move events, ms (~60 Hz). */
const SWIPE_FRAME_MS = 16;

const STEP_OPS = new Set(["tap", "swipe", "key", "back", "sleep"]);

/**
 * Lower a script into timed control events. The virtual clock advances by tap
 * holds, swipe durations, and explicit sleeps; instantaneous steps (key/back)
 * emit at the current time. Swipes interpolate linearly from start to end with
 * one move per ~frame so followers see a smooth drag, not a teleport.
 */
export function compileScript(script: Script): MacroEvent[] {
  const w = script.width;
  const h = script.height;
  const events: MacroEvent[] = [];
  let t = 0;
  const push = (control: ScrcpyControl): void => {
    events.push({ t: Math.round(t), control });
  };

  for (const step of script.steps) {
    switch (step.op) {
      case "tap": {
        push(touch("down", step.x, step.y, w, h));
        t += step.holdMs ?? TAP_HOLD_MS;
        push(touch("up", step.x, step.y, w, h));
        break;
      }
      case "swipe": {
        const dur = step.durationMs ?? SWIPE_MS;
        const moves = Math.max(1, Math.round(dur / SWIPE_FRAME_MS));
        push(touch("down", step.x1, step.y1, w, h));
        for (let i = 1; i <= moves; i++) {
          t += dur / moves;
          const f = i / moves;
          push(touch("move", lerp(step.x1, step.x2, f), lerp(step.y1, step.y2, f), w, h));
        }
        push(touch("up", step.x2, step.y2, w, h));
        break;
      }
      case "key": {
        push({ kind: "key", action: "down", keycode: step.keycode });
        push({ kind: "key", action: "up", keycode: step.keycode });
        break;
      }
      case "back": {
        push({ kind: "backOrScreenOn", action: "down" });
        push({ kind: "backOrScreenOn", action: "up" });
        break;
      }
      case "sleep": {
        t += step.ms;
        break;
      }
    }
  }
  return events;
}

/** Compile a script and wrap it as a replayable/saveable macro. */
export function scriptToMacro(script: Script, recordedAt = Date.now()): Macro {
  return {
    name: script.name,
    version: 1,
    recordedAt,
    width: script.width,
    height: script.height,
    events: compileScript(script),
  };
}

/** Parse + validate a script from JSON text. Throws on malformed input. */
export function parseScript(text: string): Script {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`script is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return assertScript(raw);
}

export function assertScript(raw: unknown): Script {
  if (!isRecord(raw)) throw new Error("script must be an object");
  if (typeof raw["name"] !== "string" || raw["name"] === "") {
    throw new Error("script.name must be a non-empty string");
  }
  if (raw["version"] !== 1) throw new Error("unsupported script.version");
  if (!isFiniteNumber(raw["width"]) || !isFiniteNumber(raw["height"])) {
    throw new Error("script.width/height must be numbers");
  }
  if (!Array.isArray(raw["steps"])) throw new Error("script.steps must be an array");
  const steps = raw["steps"].map((s, i) => assertStep(s, i));
  return { name: raw["name"], version: 1, width: raw["width"], height: raw["height"], steps };
}

function assertStep(raw: unknown, index: number): ScriptStep {
  if (!isRecord(raw) || typeof raw["op"] !== "string" || !STEP_OPS.has(raw["op"])) {
    throw new Error(`steps[${index}].op is missing or unknown`);
  }
  const need = (key: string): number => {
    if (!isFiniteNumber(raw[key])) throw new Error(`steps[${index}].${key} must be a number`);
    return raw[key];
  };
  switch (raw["op"]) {
    case "tap":
      return { op: "tap", x: need("x"), y: need("y"), ...optNum(raw, "holdMs") };
    case "swipe":
      return {
        op: "swipe",
        x1: need("x1"),
        y1: need("y1"),
        x2: need("x2"),
        y2: need("y2"),
        ...optNum(raw, "durationMs"),
      };
    case "key":
      return { op: "key", keycode: need("keycode") };
    case "back":
      return { op: "back" };
    case "sleep":
      return { op: "sleep", ms: need("ms") };
    default:
      throw new Error(`steps[${index}].op is unknown`);
  }
}

function optNum<K extends string>(raw: Record<string, unknown>, key: K): Partial<Record<K, number>> {
  return isFiniteNumber(raw[key]) ? ({ [key]: raw[key] } as Record<K, number>) : {};
}

function touch(
  action: "down" | "up" | "move",
  x: number,
  y: number,
  width: number,
  height: number,
): ScrcpyControl {
  return { kind: "touch", action, x: Math.round(x), y: Math.round(y), width, height };
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
