/**
 * Coordinate remapping for group-control broadcast.
 *
 * The master device's input (a tap/swipe authored against its resolution) must
 * land at the *same relative spot* on every follower, even when followers have
 * a different resolution or aspect ratio. Touch/scroll positions therefore
 * scale by the per-axis ratio; key / back events carry no coordinates and pass
 * through untouched.
 *
 * This is pure and unit-tested — the fan-out plumbing lives in GroupTab.
 */

import type { ScrcpyControl } from "../../shared/types.js";

export interface DeviceSize {
  width: number;
  height: number;
}

/**
 * Remap a control message from its embedded source resolution onto `target`.
 * Touch/scroll already carry the master's width/height, so only the follower's
 * dimensions are needed. Returns the message unchanged for non-positional kinds.
 */
export function remapControl(msg: ScrcpyControl, target: DeviceSize): ScrcpyControl {
  switch (msg.kind) {
    case "touch": {
      const p = scalePoint(msg.x, msg.y, msg, target);
      return { ...msg, x: p.x, y: p.y, width: target.width, height: target.height };
    }
    case "scroll": {
      const p = scalePoint(msg.x, msg.y, msg, target);
      return { ...msg, x: p.x, y: p.y, width: target.width, height: target.height };
    }
    default:
      return msg;
  }
}

/**
 * Scale a point from a source resolution to a target one. Degenerate source
 * dimensions (0) leave the point untouched; results are clamped to the target's
 * pixel bounds so a tap on the master edge never overshoots a smaller follower.
 */
export function scalePoint(
  x: number,
  y: number,
  from: DeviceSize,
  to: DeviceSize,
): { x: number; y: number } {
  if (from.width <= 0 || from.height <= 0) return { x, y };
  return {
    x: clamp(Math.round((x / from.width) * to.width), 0, Math.max(0, to.width - 1)),
    y: clamp(Math.round((y / from.height) * to.height), 0, Math.max(0, to.height - 1)),
  };
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}
