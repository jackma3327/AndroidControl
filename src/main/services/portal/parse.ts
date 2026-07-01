/**
 * Pure parsing for Portal's ContentProvider output (M8). `adb shell content
 * query` wraps the provider's payload in its own `Row: N result=<json>` text
 * format, and the provider's own payload nests the actual state as a
 * JSON-encoded *string* inside `result` (real-device verified shape, see
 * docs/PORTAL_AGENT_INTEGRATION.md §12). Two unwrap layers, then flatten the
 * nested a11y tree into the model-facing PortalNode list.
 */

import type { PortalNode, PortalRawNode, PortalRawState } from "../../../shared/types.js";

export { centerOfBounds } from "../../../shared/portal.js";

/** Unwrap `content query`'s `Row: 0 result={...}` envelope into the raw state. */
export function parsePortalOutput(stdout: string): PortalRawState {
  const marker = "result=";
  const idx = stdout.indexOf(marker);
  if (idx === -1) {
    throw new Error(`unexpected content query output: ${stdout.slice(0, 200)}`);
  }
  const envelopeText = stdout.slice(idx + marker.length).trim();

  let envelope: { status?: string; result?: string };
  try {
    envelope = JSON.parse(envelopeText);
  } catch (e) {
    throw new Error(`portal envelope is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (envelope.status !== "success" || typeof envelope.result !== "string") {
    throw new Error(`portal returned a non-success state: ${envelopeText.slice(0, 200)}`);
  }

  try {
    return JSON.parse(envelope.result) as PortalRawState;
  } catch (e) {
    throw new Error(`portal state payload is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** "left, top, right, bottom" -> object; throws on anything that doesn't parse to 4 finite numbers. */
export function parseBounds(bounds: string): { left: number; top: number; right: number; bottom: number } {
  const parts = bounds.split(",").map((s) => Number(s.trim()));
  const [left, top, right, bottom] = parts;
  if (parts.length !== 4 || [left, top, right, bottom].some((n) => n === undefined || !Number.isFinite(n))) {
    throw new Error(`invalid bounds string: ${JSON.stringify(bounds)}`);
  }
  return { left: left!, top: top!, right: right!, bottom: bottom! };
}

/** Depth-first flatten of the nested a11y tree into a flat, model-facing list. */
export function flattenTree(nodes: PortalRawNode[]): PortalNode[] {
  const out: PortalNode[] = [];
  const walk = (list: PortalRawNode[]): void => {
    for (const n of list) {
      out.push({
        index: n.index,
        text: n.text || undefined,
        className: n.className || undefined,
        resourceId: n.resourceId || undefined,
        bounds: parseBounds(n.bounds),
        clickable: Boolean(n.resourceId) || (Boolean(n.text) && n.text !== n.className),
      });
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}
