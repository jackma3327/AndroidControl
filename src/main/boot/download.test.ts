import { describe, expect, it } from "vitest";

import { rangeHeader } from "./download.js";

describe("rangeHeader", () => {
  it("returns an open-ended range to resume from a partial file", () => {
    expect(rangeHeader(1024)).toBe("bytes=1024-");
  });

  it("returns undefined for a fresh download", () => {
    expect(rangeHeader(0)).toBeUndefined();
  });
});
