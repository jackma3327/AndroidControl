/**
 * Renderer-side record/replay orchestration (M4). The Recorder accumulates the
 * control messages the user generates while mirroring; the MacroPlayer walks a
 * macro's schedule and re-emits each control, optionally remapped per target
 * resolution for group replay. All timing math is delegated to the pure
 * shared/macro helpers; this file owns only the wall-clock side effects.
 */

import type { Macro, MacroEvent, ScrcpyControl, ScrcpyMeta } from "../../shared/types.js";
import { buildSchedule } from "../../shared/macro.js";
import { remapControl } from "../scrcpy/coords.js";

/** Captures live input into an in-memory event list relative to start time. */
export class Recorder {
  private events: MacroEvent[] = [];
  private startedAt = 0;

  start(now = Date.now()): void {
    this.startedAt = now;
    this.events = [];
  }

  /** Append a control message stamped at its offset from record start. */
  capture(control: ScrcpyControl, now = Date.now()): void {
    this.events.push({ t: Math.max(0, now - this.startedAt), control });
  }

  get count(): number {
    return this.events.length;
  }

  /** Freeze the recording into a named, replayable macro. */
  finish(name: string, size: { width: number; height: number }, now = Date.now()): Macro {
    return {
      name,
      version: 1,
      recordedAt: this.startedAt || now,
      width: size.width,
      height: size.height,
      events: this.events,
    };
  }
}

/** A live session to replay onto: where to send and at what resolution. */
export interface ReplayTarget {
  sessionId: string;
  meta: ScrcpyMeta;
}

export interface ReplayOptions {
  /** Playback rate multiplier; 2 = twice as fast. Defaults to 1. */
  speed?: number;
  /** Called after each step with the 1-based index and total. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Replays a macro across one or more live sessions with original timing. Each
 * control is remapped onto every target's resolution, so a macro recorded on
 * one device fans out faithfully across a group. Cancellable mid-run via stop().
 */
export class MacroPlayer {
  private cancelled = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  async play(macro: Macro, targets: ReplayTarget[], opts: ReplayOptions = {}): Promise<void> {
    const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
    const steps = buildSchedule(macro.events);
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      await this.sleep(step.delayMs / speed);
      if (this.cancelled) return;
      for (const target of targets) {
        void window.api.scrcpy.control(target.sessionId, remapControl(step.control, target.meta));
      }
      opts.onProgress?.(i + 1, steps.length);
    }
  }

  stop(): void {
    this.cancelled = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.timer = setTimeout(resolve, ms);
    });
  }
}
