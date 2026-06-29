import { describe, expect, it } from "vitest";

import type { ScreenFrame } from "./match.js";
import { findColor, findTemplate } from "./match.js";

/** Build a frame from a width and a per-pixel [r,g,b] producer. */
function frame(width: number, height: number, at: (x: number, y: number) => [number, number, number]): ScreenFrame {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = at(x, y);
      const i = (y * width + x) * 4;
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
      pixels[i + 3] = 255;
    }
  }
  return { width, height, pixels };
}

describe("findColor", () => {
  const f = frame(4, 3, (x, y) => (x === 2 && y === 1 ? [10, 200, 30] : [0, 0, 0]));

  it("locates an exact color", () => {
    expect(findColor(f, { r: 10, g: 200, b: 30 })).toEqual({ x: 2, y: 1 });
  });

  it("respects tolerance", () => {
    expect(findColor(f, { r: 12, g: 198, b: 33, tolerance: 5 })).toEqual({ x: 2, y: 1 });
    expect(findColor(f, { r: 12, g: 198, b: 33, tolerance: 1 })).toBeNull();
  });

  it("returns null when absent", () => {
    expect(findColor(f, { r: 255, g: 255, b: 255 })).toBeNull();
  });
});

describe("findTemplate", () => {
  // A 6x6 scene with a distinct 2x2 red block at (3,2).
  const scene = frame(6, 6, (x, y) =>
    x >= 3 && x <= 4 && y >= 2 && y <= 3 ? [255, 0, 0] : [0, 0, 0],
  );
  const red2x2 = frame(2, 2, () => [255, 0, 0]);

  it("finds an exact template and reports its corner + perfect score", () => {
    const m = findTemplate(scene, red2x2, 0.99);
    expect(m).toMatchObject({ x: 3, y: 2, width: 2, height: 2, score: 1 });
  });

  it("returns null when similarity is below threshold", () => {
    const blue = frame(2, 2, () => [0, 0, 255]);
    expect(findTemplate(scene, blue, 0.9)).toBeNull();
  });

  it("returns null when the template is larger than the frame", () => {
    expect(findTemplate(red2x2, scene)).toBeNull();
  });
});
