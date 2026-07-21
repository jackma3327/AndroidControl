import { describe, expect, it } from "vitest";

import { coordinateGuideStep } from "./screenMarks.js";

describe("coordinateGuideStep", () => {
  it("uses a dense guide for phone-sized model screenshots", () => {
    expect(coordinateGuideStep(461, 1024)).toBe(50);
  });

  it("backs off on larger images so labels do not dominate the screenshot", () => {
    expect(coordinateGuideStep(1440, 3200)).toBe(100);
  });
});
