import { describe, expect, it } from "vitest";

import type { PortalRawState } from "../../../shared/types.js";
import { centerOfBounds, flattenTree, parseBounds, parsePortalOutput } from "./parse.js";

/** Build the exact `adb shell content query` text Portal emits, from a raw state object. */
function contentQueryLine(state: PortalRawState): string {
  const envelope = { status: "success", result: JSON.stringify(state) };
  return `Row: 0 result=${JSON.stringify(envelope)}`;
}

// Trimmed but real-shaped sample — mirrors the actual device capture in
// docs/PORTAL_AGENT_INTEGRATION.md §12 (nested tree, "l, t, r, b" bounds strings).
const SAMPLE_STATE: PortalRawState = {
  a11y_tree: [
    {
      index: 1,
      resourceId: "",
      className: "FrameLayout",
      text: "FrameLayout",
      bounds: "0, 0, 720, 1600",
      children: [
        {
          index: 4,
          resourceId: "",
          className: "TextView",
          text: "Mobilerun Portal",
          bounds: "120, 132, 600, 200",
          children: [],
        },
        {
          index: 5,
          resourceId: "com.mobilerun.portal:id/settings_button",
          className: "ImageButton",
          text: "Settings",
          bounds: "600, 122, 688, 210",
          children: [],
        },
      ],
    },
  ],
  phone_state: {
    currentApp: "Mobilerun Portal",
    packageName: "com.mobilerun.portal",
    activityName: "com.mobilerun.portal.ui.MainActivity",
    keyboardVisible: false,
    isEditable: false,
    focusedElement: { resourceId: "" },
  },
};

describe("parsePortalOutput", () => {
  it("unwraps the content-query envelope and the JSON-string result payload", () => {
    const line = contentQueryLine(SAMPLE_STATE);
    expect(parsePortalOutput(line)).toEqual(SAMPLE_STATE);
  });

  it("throws when there's no result= marker", () => {
    expect(() => parsePortalOutput("no rows")).toThrow(/unexpected content query output/);
  });

  it("throws when the envelope isn't valid JSON", () => {
    expect(() => parsePortalOutput("Row: 0 result={not json")).toThrow(/not valid JSON/);
  });

  it("throws when status isn't success", () => {
    const line = `Row: 0 result=${JSON.stringify({ status: "error", result: "boom" })}`;
    expect(() => parsePortalOutput(line)).toThrow(/non-success state/);
  });
});

describe("parseBounds", () => {
  it("parses a comma-separated bounds string", () => {
    expect(parseBounds("120, 132, 600, 200")).toEqual({ left: 120, top: 132, right: 600, bottom: 200 });
  });

  it("throws on malformed bounds", () => {
    expect(() => parseBounds("not, a, bounds")).toThrow(/invalid bounds string/);
    expect(() => parseBounds("1, 2, 3")).toThrow(/invalid bounds string/);
  });
});

describe("centerOfBounds", () => {
  it("returns the midpoint, rounded", () => {
    expect(centerOfBounds({ left: 0, top: 0, right: 101, bottom: 101 })).toEqual({ x: 51, y: 51 });
  });
});

describe("flattenTree", () => {
  it("depth-first flattens nested nodes and parses bounds", () => {
    const flat = flattenTree(SAMPLE_STATE.a11y_tree);
    expect(flat.map((n) => n.index)).toEqual([1, 4, 5]);
    expect(flat[1]).toEqual({
      index: 4,
      text: "Mobilerun Portal",
      className: "TextView",
      resourceId: undefined,
      bounds: { left: 120, top: 132, right: 600, bottom: 200 },
      clickable: true, // text differs from className
    });
  });

  it("marks resourceId-bearing nodes clickable even when text equals className", () => {
    const flat = flattenTree([
      { index: 9, resourceId: "com.app:id/btn", className: "Button", text: "Button", bounds: "0,0,1,1", children: [] },
    ]);
    expect(flat[0]!.clickable).toBe(true);
  });

  it("treats plain layout containers (no resourceId, text === className) as non-clickable", () => {
    const flat = flattenTree([
      { index: 2, resourceId: "", className: "ViewGroup", text: "ViewGroup", bounds: "0,0,1,1", children: [] },
    ]);
    expect(flat[0]!.clickable).toBe(false);
  });

  it("returns an empty list for an empty tree", () => {
    expect(flattenTree([])).toEqual([]);
  });
});
