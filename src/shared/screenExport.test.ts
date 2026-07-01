import { describe, expect, it } from "vitest";

import type { PortalNode } from "./types.js";
import { collectTreeText } from "./screenExport.js";

const B = { left: 0, top: 0, right: 100, bottom: 100 };

function node(partial: Partial<PortalNode>): PortalNode {
  return { index: 0, bounds: B, clickable: true, ...partial };
}

describe("collectTreeText", () => {
  it("collects meaningful text and skips layout noise (text === className)", () => {
    const nodes = [
      node({ index: 1, className: "FrameLayout", text: "FrameLayout" }), // noise
      node({ index: 2, className: "TextView", text: "笔记 举家在北京落户落脚了" }),
      node({ index: 3, className: "TextView", text: "税务局正在挨个查高收入人群" }),
    ];
    expect(collectTreeText(nodes)).toEqual(["笔记 举家在北京落户落脚了", "税务局正在挨个查高收入人群"]);
  });

  it("skips empty/whitespace-only or single-character text", () => {
    const nodes = [node({ text: "" }), node({ text: "   " }), node({ text: "A" }), node({ text: "AB" })];
    expect(collectTreeText(nodes)).toEqual(["AB"]);
  });

  it("dedupes repeated text, keeping first-occurrence order", () => {
    const nodes = [
      node({ index: 1, className: "TextView", text: "标题A" }),
      node({ index: 2, className: "TextView", text: "标题B" }),
      node({ index: 3, className: "TextView", text: "标题A" }), // duplicate, e.g. re-rendered on scroll overlap
    ];
    expect(collectTreeText(nodes)).toEqual(["标题A", "标题B"]);
  });

  it("filters by a case-insensitive keyword substring", () => {
    const nodes = [
      node({ index: 1, className: "TextView", text: "AI 工具排行榜" }),
      node({ index: 2, className: "TextView", text: "税务局正在挨个查高收入人群" }),
      node({ index: 3, className: "TextView", text: "普通人学ai的100天" }),
    ];
    expect(collectTreeText(nodes, "AI")).toEqual(["AI 工具排行榜", "普通人学ai的100天"]);
  });

  it("returns an empty list for an empty tree", () => {
    expect(collectTreeText([])).toEqual([]);
  });
});
