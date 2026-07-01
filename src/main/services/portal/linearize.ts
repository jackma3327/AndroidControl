/**
 * Turns a flattened PortalNode list into the compact text block fed to the
 * model alongside (or instead of) a screenshot. Only "clickable-ish" nodes
 * are listed — pure layout containers would blow up prompt size for no
 * benefit, since the model acts on interactive elements, not layout nodes.
 */

import type { PortalNode } from "../../../shared/types.js";
import { centerOfBounds } from "./parse.js";

export function linearizeTree(nodes: PortalNode[]): string {
  const lines = nodes
    .filter((n) => n.clickable)
    .map((n) => {
      const { x, y } = centerOfBounds(n.bounds);
      const label = n.className ?? "?";
      const text = n.text ?? "";
      return `[${n.index}] ${label} "${text}" (${x},${y})`;
    });
  return lines.length > 0 ? lines.join("\n") : "(no interactive elements found)";
}
