/**
 * Pure geometry helper for Portal accessibility nodes (M8), shared by main
 * (linearize.ts, building the text summary) and the renderer agent loop
 * (resolving a model's `tapElement` choice to real tap coordinates).
 */

import type { PortalNode } from "./types.js";

export function centerOfBounds(bounds: PortalNode["bounds"]): { x: number; y: number } {
  return { x: Math.round((bounds.left + bounds.right) / 2), y: Math.round((bounds.top + bounds.bottom) / 2) };
}

/**
 * Portal's bounds are in the device's native panel resolution — independent
 * of whatever resolution the mirror stream negotiated (e.g. capped by the
 * "投屏设置" maxSize). Tapping a node's raw center against the *stream*'s
 * touch coordinate space lands off-target (or off-screen) whenever the two
 * differ. There's no separate "get native resolution" call: the tree's own
 * furthest-right/bottom node bounds approximate the full screen, since the
 * root container(s) always span it — same coordinate space as every other
 * node's bounds, no extra IPC round trip needed.
 */
export function resolveElementTap(
  node: PortalNode,
  allNodes: PortalNode[],
  streamWidth: number,
  streamHeight: number,
): { x: number; y: number } {
  const nativeWidth = Math.max(1, ...allNodes.map((n) => n.bounds.right));
  const nativeHeight = Math.max(1, ...allNodes.map((n) => n.bounds.bottom));
  const center = centerOfBounds(node.bounds);
  return {
    x: Math.round((center.x / nativeWidth) * streamWidth),
    y: Math.round((center.y / nativeHeight) * streamHeight),
  };
}
