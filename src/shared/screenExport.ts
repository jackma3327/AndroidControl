/**
 * Pure text-collection logic for the "读屏导出" feature (M9). Shared by the
 * renderer loop (runScreenExport) and its tests. Filters out the label==className
 * noise that's common in Portal trees (plain layout containers whose `text`
 * just mirrors their widget type, e.g. `{className:"FrameLayout",text:"FrameLayout"}`
 * — see the real capture in docs/PORTAL_AGENT_INTEGRATION.md §12).
 */

import type { PortalNode } from "./types.js";

/**
 * Extract meaningful, deduped text from a tree snapshot. `keyword` (if given)
 * is a case-insensitive substring filter — only text containing it is kept.
 * Order is stable (first occurrence order in `nodes`).
 */
export function collectTreeText(nodes: PortalNode[], keyword?: string): string[] {
  const kw = keyword?.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of nodes) {
    const text = n.text?.trim();
    if (!text || text.length < 2) continue;
    if (text === n.className) continue; // noise: layout container labeled with its own widget type
    if (kw && !text.toLowerCase().includes(kw)) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}
