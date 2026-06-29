import { describe, expect, it } from "vitest";

import { blobPath } from "./cache.js";

describe("blobPath", () => {
  it("fans blobs out by the first byte of the sha", () => {
    const sha = "ab" + "f".repeat(62);
    expect(blobPath("/cache", sha)).toBe(`/cache/blobs/ab/${sha}`);
  });

  it("lowercases the sha for a stable path", () => {
    const upper = "AB" + "0".repeat(62);
    expect(blobPath("/cache", upper)).toBe(`/cache/blobs/ab/ab${"0".repeat(62)}`);
  });
});
