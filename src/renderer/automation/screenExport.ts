/**
 * Renderer-side driver for "读屏导出" (M9): repeatedly read the Portal tree,
 * collect new matching text, swipe, and stop once nothing new is appearing
 * (or a hard scroll cap / abort). No LLM call — see shared/screenExport.ts
 * for why a deterministic loop fits this job better than a reasoning model.
 *
 * All IO is injected via callbacks, so this stays a pure function of its
 * inputs and is fully testable without a device or window.api.
 */

import type { PortalTree, ScreenExportOptions, ScreenExportResult } from "../../shared/types.js";
import { collectTreeText } from "../../shared/screenExport.js";

export interface ScreenExportRunOptions {
  options: ScreenExportOptions;
  /** Fetch the current Portal tree; return null/rejects when unavailable. */
  uiTree: () => Promise<PortalTree | null>;
  /** Perform one scroll gesture (e.g. swipe up to reveal more content below). */
  swipe: () => Promise<void>;
  /** Emit a progress line for the UI. */
  log: (text: string) => void;
  /** Cooperative cancellation — checked between iterations. */
  isAborted: () => boolean;
}

const SETTLE_MS = 600;

export async function runScreenExport(opts: ScreenExportRunOptions): Promise<ScreenExportResult> {
  const seen = new Set<string>();
  const items: string[] = [];
  let noNewStreak = 0;

  for (let scroll = 0; scroll < opts.options.maxScrolls; scroll++) {
    if (opts.isAborted()) return { items, scrolls: scroll, stoppedReason: "aborted" };

    const tree = await opts.uiTree().catch(() => null);
    if (!tree) {
      if (scroll === 0) return { items, scrolls: 0, stoppedReason: "treeUnavailable" };
      opts.log(`第 ${scroll + 1} 屏:读取失败,跳过这一屏。`);
    } else {
      let added = 0;
      for (const text of collectTreeText(tree.nodes, opts.options.keyword)) {
        if (seen.has(text)) continue;
        seen.add(text);
        items.push(text);
        added++;
      }
      opts.log(`第 ${scroll + 1} 屏:新增 ${added} 条,累计 ${items.length} 条。`);
      noNewStreak = added === 0 ? noNewStreak + 1 : 0;
      if (noNewStreak >= opts.options.stopAfterNoNewItems) {
        return { items, scrolls: scroll + 1, stoppedReason: "noNewContent" };
      }
    }

    if (opts.isAborted()) return { items, scrolls: scroll + 1, stoppedReason: "aborted" };
    await opts.swipe();
    await sleep(SETTLE_MS);
  }

  return { items, scrolls: opts.options.maxScrolls, stoppedReason: "maxScrolls" };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
