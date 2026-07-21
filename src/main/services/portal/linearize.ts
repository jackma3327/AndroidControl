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
      // The resource id often names the widget's purpose (e.g. "send_button")
      // when the visible text doesn't — worth its tokens, in short form.
      const id = n.resourceId ? ` id=${shortResourceId(n.resourceId)}` : "";
      return `[${n.index}] ${label} "${text}"${id} (${x},${y})`;
    });
  return lines.length > 0 ? lines.join("\n") : "(no interactive elements found)";
}

/** "com.example.app:id/send_button" -> "send_button"; unrecognized shapes pass through. */
function shortResourceId(resourceId: string): string {
  const idx = resourceId.indexOf("id/");
  return idx === -1 ? resourceId : resourceId.slice(idx + 3);
}
