/**
 * Pure macro logic for the automation feature (M4): (de)serialization,
 * validation, replay scheduling, and summarizing. No IO, no timers — the
 * renderer's Recorder/MacroPlayer and the main MacroStore close over these so
 * the format and timing math stay unit-testable (see macro.test.ts).
 */

import type { Macro, MacroEvent, MacroSummary, ScrcpyControl } from "./types.js";

/** One replay step: how long to wait before sending `control`, in ms. */
export interface ScheduledStep {
  /** Delay relative to the previous step (the first is its own offset). */
  delayMs: number;
  control: ScrcpyControl;
}

const CONTROL_KINDS = new Set(["touch", "key", "scroll", "backOrScreenOn"]);

/** Stable, pretty JSON for on-disk storage and round-tripping. */
export function serializeMacro(macro: Macro): string {
  return JSON.stringify(macro, null, 2);
}

/**
 * Parse + validate a macro from JSON text. Throws on anything malformed so a
 * corrupt file can't poison replay; the message names what failed.
 */
export function parseMacro(text: string): Macro {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`macro is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return assertMacro(raw);
}

/** Validate an already-parsed object as a Macro. Pure, throws on bad shape. */
export function assertMacro(raw: unknown): Macro {
  if (!isRecord(raw)) throw new Error("macro must be an object");
  if (typeof raw["name"] !== "string" || raw["name"] === "") {
    throw new Error("macro.name must be a non-empty string");
  }
  if (raw["version"] !== 1) throw new Error("unsupported macro.version");
  if (!isFiniteNumber(raw["recordedAt"])) throw new Error("macro.recordedAt must be a number");
  if (!isFiniteNumber(raw["width"]) || !isFiniteNumber(raw["height"])) {
    throw new Error("macro.width/height must be numbers");
  }
  if (!Array.isArray(raw["events"])) throw new Error("macro.events must be an array");

  const events = raw["events"].map((e, i) => assertEvent(e, i));
  return {
    name: raw["name"],
    version: 1,
    recordedAt: raw["recordedAt"],
    width: raw["width"],
    height: raw["height"],
    events,
  };
}

function assertEvent(raw: unknown, index: number): MacroEvent {
  if (!isRecord(raw)) throw new Error(`events[${index}] must be an object`);
  if (!isFiniteNumber(raw["t"])) throw new Error(`events[${index}].t must be a number`);
  const control = raw["control"];
  if (!isRecord(control) || typeof control["kind"] !== "string" || !CONTROL_KINDS.has(control["kind"])) {
    throw new Error(`events[${index}].control has an unknown kind`);
  }
  // The kind gate above is enough for replay safety; trust the rest of the
  // shape, which our own Recorder produced.
  return { t: raw["t"], control: control as unknown as ScrcpyControl };
}

/**
 * Turn an event list into per-step delays for replay. Events are sorted by
 * offset (defensive — recorders append in order), and each step's delay is the
 * gap from the previous event, clamped at 0 so reordered/duplicate stamps never
 * produce a negative wait. The first step waits its own offset.
 */
export function buildSchedule(events: MacroEvent[]): ScheduledStep[] {
  const sorted = [...events].sort((a, b) => a.t - b.t);
  let prev = 0;
  return sorted.map((e) => {
    const delayMs = Math.max(0, e.t - prev);
    prev = e.t;
    return { delayMs, control: e.control };
  });
}

/** Metadata-only view of a macro for listings. */
export function summarize(macro: Macro): MacroSummary {
  const last = macro.events[macro.events.length - 1];
  return {
    name: macro.name,
    recordedAt: macro.recordedAt,
    width: macro.width,
    height: macro.height,
    eventCount: macro.events.length,
    durationMs: last ? last.t : 0,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
