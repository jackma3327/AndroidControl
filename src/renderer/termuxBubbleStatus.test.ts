import { describe, expect, it } from "vitest";

import { TERMUX_BUBBLE_COMPANIONS, getTermuxBubbleCompanionStatus } from "./termuxBubbleStatus.js";

describe("getTermuxBubbleCompanionStatus", () => {
  it("marks Termux:GUI and Termux:API as installed from package list results", () => {
    const status = getTermuxBubbleCompanionStatus([
      { packageName: "com.termux" },
      { packageName: "com.termux.gui" },
      { packageName: "com.termux.api" },
    ]);

    expect(status).toEqual([
      { ...TERMUX_BUBBLE_COMPANIONS[0], installed: true },
      { ...TERMUX_BUBBLE_COMPANIONS[1], installed: true },
    ]);
  });

  it("reports missing companion apps independently", () => {
    const status = getTermuxBubbleCompanionStatus([{ packageName: "com.termux.gui" }]);

    expect(status).toEqual([
      { ...TERMUX_BUBBLE_COMPANIONS[0], installed: true },
      { ...TERMUX_BUBBLE_COMPANIONS[1], installed: false },
    ]);
  });
});
