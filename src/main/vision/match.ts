/**
 * Pixel-matching primitives for "find color / find image" automation (M4).
 * Pure functions over a raw RGBA frame — no OpenCV: a tolerance color scan and
 * a SAD (sum-of-absolute-differences) template search cover exact/near-exact UI
 * matching, which is what scripted taps need. (Scale/rotation invariance would
 * be a future OpenCV/wasm accelerator.) Both are unit-tested with synthetic
 * frames; the device capture/PNG decode that feed them live alongside.
 */

import type { ColorSpec, VisionMatch, VisionPoint } from "../../shared/types.js";

/** A decoded frame: row-major RGBA, `pixels.length === width * height * 4`. */
export interface ScreenFrame {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/** First pixel (row-major) matching the color within tolerance, or null. */
export function findColor(frame: ScreenFrame, spec: ColorSpec): VisionPoint | null {
  const tol = spec.tolerance ?? 0;
  const { width, height, pixels } = frame;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (
        Math.abs((pixels[i] ?? 0) - spec.r) <= tol &&
        Math.abs((pixels[i + 1] ?? 0) - spec.g) <= tol &&
        Math.abs((pixels[i + 2] ?? 0) - spec.b) <= tol
      ) {
        return { x, y };
      }
    }
  }
  return null;
}

/**
 * Best template location by RGB similarity, or null if below `threshold`.
 * Score is 1 - meanAbsDiff/255 (1 = identical). Returns the top-left corner;
 * tap callers usually want the center (x + width/2, y + height/2).
 */
export function findTemplate(
  frame: ScreenFrame,
  template: ScreenFrame,
  threshold = 0.9,
): VisionMatch | null {
  if (template.width > frame.width || template.height > frame.height) return null;
  if (template.width === 0 || template.height === 0) return null;

  const maxX = frame.width - template.width;
  const maxY = frame.height - template.height;
  const channels = template.width * template.height * 3;
  const maxDiff = channels * 255;

  let best = -1;
  let bestX = 0;
  let bestY = 0;

  for (let y = 0; y <= maxY; y++) {
    for (let x = 0; x <= maxX; x++) {
      const diff = sad(frame, template, x, y);
      const score = 1 - diff / maxDiff;
      if (score > best) {
        best = score;
        bestX = x;
        bestY = y;
        if (diff === 0) {
          return { x, y, width: template.width, height: template.height, score: 1 };
        }
      }
    }
  }

  if (best < threshold) return null;
  return { x: bestX, y: bestY, width: template.width, height: template.height, score: best };
}

/** Sum of absolute RGB differences for `template` placed at (ox, oy) on `frame`. */
function sad(frame: ScreenFrame, template: ScreenFrame, ox: number, oy: number): number {
  const { pixels: fp, width: fw } = frame;
  const { pixels: tp, width: tw, height: th } = template;
  let diff = 0;
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      const fi = ((oy + ty) * fw + (ox + tx)) * 4;
      const ti = (ty * tw + tx) * 4;
      diff += Math.abs((fp[fi] ?? 0) - (tp[ti] ?? 0));
      diff += Math.abs((fp[fi + 1] ?? 0) - (tp[ti + 1] ?? 0));
      diff += Math.abs((fp[fi + 2] ?? 0) - (tp[ti + 2] ?? 0));
    }
  }
  return diff;
}
