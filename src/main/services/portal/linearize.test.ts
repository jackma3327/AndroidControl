import { describe, expect, it } from "vitest";

import type { PortalNode } from "../../../shared/types.js";
import { linearizeTree } from "./linearize.js";

function node(partial: Partial<PortalNode>): PortalNode {
  return {
    index: 0,
    bounds: { left: 0, top: 0, right: 100, bottom: 100 },
    clickable: true,
    ...partial,
  };
}

describe("linearizeTree", () => {
  it("formats each clickable node as one line with index, class, text, center point", () => {
    const out = linearizeTree([
      node({ index: 5, className: "ImageButton", text: "Settings", bounds: { left: 600, top: 122, right: 688, bottom: 210 } }),
    ]);
    expect(out).toBe('[5] ImageButton "Settings" (644,166)');
  });

  it("filters out non-clickable nodes", () => {
    const out = linearizeTree([
      node({ index: 1, className: "ViewGroup", text: "", clickable: false }),
      node({ index: 2, className: "Button", text: "OK", clickable: true }),
    ]);
    expect(out).toBe('[2] Button "OK" (50,50)');
  });

  it("falls back to a placeholder message when nothing is clickable", () => {
    expect(linearizeTree([node({ clickable: false })])).toBe("(no interactive elements found)");
    expect(linearizeTree([])).toBe("(no interactive elements found)");
  });

  it("appends a short resource id when present", () => {
    const out = linearizeTree([
      node({ index: 4, className: "Button", text: "发送", resourceId: "com.tencent.mm:id/send_btn" }),
    ]);
    expect(out).toBe('[4] Button "发送" id=send_btn (50,50)');
  });

  it("handles missing className/text gracefully", () => {
    expect(linearizeTree([node({ index: 3, className: undefined, text: undefined })])).toBe('[3] ? "" (50,50)');
  });
});
