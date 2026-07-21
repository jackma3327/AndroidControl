import type { XiangqiBoardGeometry } from "../../shared/types.js";

interface ImageLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

interface AxisGrid {
  start: number;
  step: number;
  score: number;
}

export function detectXiangqiBoard(image: ImageLike): XiangqiBoardGeometry | null {
  const xProjection = darkProjectionX(image);
  const xGrid = findAxisGrid(xProjection, 9, Math.max(18, image.width / 16), image.width / 5, 0, image.width * 0.35);
  if (!xGrid) return null;

  const minYStep = xGrid.step * 0.75;
  const maxYStep = xGrid.step * 1.25;
  const yProjection = darkProjectionY(image, Math.max(0, Math.round(xGrid.start - xGrid.step * 0.4)), Math.min(image.width, Math.round(xGrid.start + xGrid.step * 8.4)));
  const yGrid = findAxisGrid(yProjection, 10, minYStep, maxYStep, image.height * 0.04, image.height * 0.45);
  if (!yGrid) return null;

  const left = xGrid.start;
  const top = yGrid.start;
  const right = left + xGrid.step * 8;
  const bottom = top + yGrid.step * 9;
  if (right > image.width || bottom > image.height) return null;
  if (xGrid.score < 8 || yGrid.score < 8) return null;

  return {
    left: Math.round(left),
    top: Math.round(top),
    right: Math.round(right),
    bottom: Math.round(bottom),
    cellWidth: xGrid.step,
    cellHeight: yGrid.step,
  };
}

function darkProjectionX(image: ImageLike): number[] {
  const out = new Array<number>(image.width).fill(0);
  const y0 = Math.max(0, Math.round(image.height * 0.04));
  const y1 = Math.min(image.height, Math.round(Math.min(image.height * 0.78, image.width * 1.55)));
  for (let y = y0; y < y1; y += 2) {
    for (let x = 0; x < image.width; x++) {
      if (isGridDark(image, x, y)) out[x]! += 1;
    }
  }
  return smooth(out);
}

function darkProjectionY(image: ImageLike, x0: number, x1: number): number[] {
  const out = new Array<number>(image.height).fill(0);
  for (let y = 0; y < image.height; y++) {
    for (let x = x0; x < x1; x += 2) {
      if (isGridDark(image, x, y)) out[y]! += 1;
    }
  }
  return smooth(out);
}

function findAxisGrid(
  projection: number[],
  lineCount: number,
  minStep: number,
  maxStep: number,
  minStart: number,
  maxStart: number,
): AxisGrid | null {
  let best: AxisGrid | null = null;
  const loStep = Math.max(1, Math.round(minStep));
  const hiStep = Math.max(loStep, Math.round(maxStep));
  for (let step = loStep; step <= hiStep; step++) {
    const startMax = Math.min(maxStart, projection.length - 1 - (lineCount - 1) * step);
    for (let start = Math.max(0, Math.round(minStart)); start <= startMax; start++) {
      let score = 0;
      for (let i = 0; i < lineCount; i++) score += windowScore(projection, start + i * step);
      score /= lineCount;
      if (!best || score > best.score) best = { start, step, score };
    }
  }
  return best;
}

function windowScore(projection: number[], center: number): number {
  let best = 0;
  for (let i = center - 1; i <= center + 1; i++) {
    if (i >= 0 && i < projection.length) best = Math.max(best, projection[i]!);
  }
  return best;
}

function smooth(values: number[]): number[] {
  return values.map((value, i) => Math.round((value + (values[i - 1] ?? value) + (values[i + 1] ?? value)) / 3));
}

function isGridDark(image: ImageLike, x: number, y: number): boolean {
  const i = (y * image.width + x) * 4;
  const r = image.data[i] ?? 255;
  const g = image.data[i + 1] ?? 255;
  const b = image.data[i + 2] ?? 255;
  return r < 140 && g < 120 && b < 100;
}
