import { describe, expect, it } from "vitest";

import type { PortalNode } from "./types.js";
import { centerOfBounds, resolveElementTap } from "./portal.js";

function node(index: number, bounds: PortalNode["bounds"]): PortalNode {
  return { index, bounds, clickable: true };
}

describe("centerOfBounds", () => {
  it("returns the midpoint, rounded", () => {
    expect(centerOfBounds({ left: 0, top: 0, right: 101, bottom: 101 })).toEqual({ x: 51, y: 51 });
  });
});

describe("resolveElementTap", () => {
  it("scales a node's center from the tree's native resolution into the mirror stream's coordinate space", () => {
    // Reproduces the real bug report: device native 720x1600, mirror stream
    // negotiated down to 576x1280 (maxSize cap) — 0.8x on both axes.
    const root = node(1, { left: 0, top: 0, right: 720, bottom: 1600 });
    const searchButton = node(49, { left: 620, top: 70, right: 706, bottom: 120 }); // native center (663, 95)
    const tree = [root, searchButton];

    const tap = resolveElementTap(searchButton, tree, 576, 1280);
    expect(tap).toEqual({ x: 530, y: 76 }); // 663*0.8=530.4->530, 95*0.8=76
  });

  it("is a no-op scale when the stream matches native resolution", () => {
    const root = node(1, { left: 0, top: 0, right: 1080, bottom: 2400 });
    const el = node(2, { left: 500, top: 1100, right: 580, bottom: 1180 }); // center (540, 1140)
    expect(resolveElementTap(el, [root, el], 1080, 2400)).toEqual({ x: 540, y: 1140 });
  });

  it("doesn't divide by zero when the tree has degenerate/zero bounds", () => {
    const el = node(1, { left: 0, top: 0, right: 0, bottom: 0 });
    expect(resolveElementTap(el, [el], 576, 1280)).toEqual({ x: 0, y: 0 });
  });
});
