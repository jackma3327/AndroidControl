import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PortalNode, PortalTree } from "../../shared/types.js";
import { runScreenExport, type ScreenExportRunOptions } from "./screenExport.js";

function node(index: number, text: string, className = "TextView"): PortalNode {
  return { index, text, className, bounds: { left: 0, top: 0, right: 100, bottom: 100 }, clickable: true };
}

function tree(nodes: PortalNode[]): PortalTree {
  return { nodes, capturedAt: Date.now() };
}

function baseOpts(overrides: Partial<ScreenExportRunOptions["options"]> = {}) {
  return { maxScrolls: 10, stopAfterNoNewItems: 2, ...overrides };
}

describe("runScreenExport", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("collects across scrolls and stops once no new content appears for N screens", async () => {
    const screens: PortalTree[] = [
      tree([node(1, "标题A"), node(2, "标题B")]),
      tree([node(1, "标题B"), node(2, "标题C")]), // A scrolled off, C is new
      tree([node(1, "标题B"), node(2, "标题C")]), // nothing new (screen 1 of the streak)
      tree([node(1, "标题B"), node(2, "标题C")]), // nothing new (screen 2 -> stop)
      tree([node(1, "标题D")]), // would be new but we should never get here
    ];
    let i = 0;
    const swipe = vi.fn().mockResolvedValue(undefined);
    const log = vi.fn();

    const run = runScreenExport({
      options: baseOpts(),
      uiTree: async () => screens[i++]!,
      swipe,
      log,
      isAborted: () => false,
    });
    await vi.runAllTimersAsync();
    const result = await run;

    expect(result.items).toEqual(["标题A", "标题B", "标题C"]);
    expect(result.stoppedReason).toBe("noNewContent");
    expect(result.scrolls).toBe(4);
    expect(swipe).toHaveBeenCalledTimes(3); // no swipe after the stopping screen
  });

  it("stops at maxScrolls when content keeps growing forever", async () => {
    let i = 0;
    const run = runScreenExport({
      options: baseOpts({ maxScrolls: 3, stopAfterNoNewItems: 100 }),
      uiTree: async () => tree([node(1, `标题${i++}`)]),
      swipe: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      isAborted: () => false,
    });
    await vi.runAllTimersAsync();
    const result = await run;

    expect(result.items).toEqual(["标题0", "标题1", "标题2"]);
    expect(result.stoppedReason).toBe("maxScrolls");
    expect(result.scrolls).toBe(3);
  });

  it("stops immediately with treeUnavailable when the very first read fails", async () => {
    const run = runScreenExport({
      options: baseOpts(),
      uiTree: async () => null,
      swipe: vi.fn(),
      log: vi.fn(),
      isAborted: () => false,
    });
    await vi.runAllTimersAsync();
    const result = await run;

    expect(result).toEqual({ items: [], scrolls: 0, stoppedReason: "treeUnavailable" });
  });

  it("stops on abort without swiping again", async () => {
    let calls = 0;
    const swipe = vi.fn().mockResolvedValue(undefined);
    const run = runScreenExport({
      options: baseOpts(),
      uiTree: async () => tree([node(1, `标题${calls++}`)]),
      swipe,
      log: vi.fn(),
      isAborted: () => calls >= 2,
    });
    await vi.runAllTimersAsync();
    const result = await run;

    expect(result.stoppedReason).toBe("aborted");
    expect(result.items.length).toBeLessThan(10);
  });

  it("applies the keyword filter while collecting", async () => {
    let i = 0;
    const screens = [tree([node(1, "AI 工具榜"), node(2, "税务局新闻")]), tree([node(1, "AI 工具榜")])];
    const run = runScreenExport({
      options: baseOpts({ keyword: "AI", stopAfterNoNewItems: 1 }),
      uiTree: async () => screens[i++]!,
      swipe: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      isAborted: () => false,
    });
    await vi.runAllTimersAsync();
    const result = await run;

    expect(result.items).toEqual(["AI 工具榜"]);
  });
});
