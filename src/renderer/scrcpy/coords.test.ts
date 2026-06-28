import { describe, expect, it } from "vitest";

import type { ScrcpyControl } from "../../shared/types.js";
import { remapControl, scalePoint } from "./coords.js";

describe("scalePoint", () => {
  it("maps center to center across resolutions", () => {
    expect(scalePoint(540, 1200, { width: 1080, height: 2400 }, { width: 720, height: 1600 })).toEqual({
      x: 360,
      y: 800,
    });
  });

  it("clamps to the follower's pixel bounds", () => {
    // Master edge (x == width) would land at exactly `width` on the follower;
    // clamp keeps it inside [0, width-1].
    expect(scalePoint(1080, 2400, { width: 1080, height: 2400 }, { width: 720, height: 1600 })).toEqual({
      x: 719,
      y: 1599,
    });
  });

  it("passes through when the source size is degenerate", () => {
    expect(scalePoint(100, 200, { width: 0, height: 0 }, { width: 720, height: 1600 })).toEqual({
      x: 100,
      y: 200,
    });
  });
});

describe("remapControl", () => {
  it("rewrites touch position and size for the follower", () => {
    const msg: ScrcpyControl = {
      kind: "touch",
      action: "down",
      x: 540,
      y: 1200,
      width: 1080,
      height: 2400,
    };
    expect(remapControl(msg, { width: 720, height: 1600 })).toEqual({
      kind: "touch",
      action: "down",
      x: 360,
      y: 800,
      width: 720,
      height: 1600,
    });
  });

  it("rewrites scroll position while preserving scroll deltas", () => {
    const msg: ScrcpyControl = {
      kind: "scroll",
      x: 540,
      y: 1200,
      width: 1080,
      height: 2400,
      hscroll: 0,
      vscroll: -1,
    };
    expect(remapControl(msg, { width: 720, height: 1600 })).toEqual({
      kind: "scroll",
      x: 360,
      y: 800,
      width: 720,
      height: 1600,
      hscroll: 0,
      vscroll: -1,
    });
  });

  it("passes key events through unchanged", () => {
    const msg: ScrcpyControl = { kind: "key", action: "down", keycode: 3 };
    expect(remapControl(msg, { width: 720, height: 1600 })).toBe(msg);
  });

  it("passes back events through unchanged", () => {
    const msg: ScrcpyControl = { kind: "backOrScreenOn", action: "down" };
    expect(remapControl(msg, { width: 720, height: 1600 })).toBe(msg);
  });
});
