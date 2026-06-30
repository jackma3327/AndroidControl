import { describe, expect, it } from "vitest";

import { parseProps, parseWmDensity, parseWmSize } from "./DebugTab.js";

describe("parseWmSize", () => {
  it("prefers override over physical", () => {
    expect(parseWmSize("Physical size: 1080x2400\nOverride size: 720x1600")).toBe("720x1600");
  });
  it("falls back to physical when no override", () => {
    expect(parseWmSize("Physical size: 1080x2400")).toBe("1080x2400");
  });
  it("returns empty when unparseable", () => {
    expect(parseWmSize("???")).toBe("");
  });
});

describe("parseWmDensity", () => {
  it("prefers override over physical", () => {
    expect(parseWmDensity("Physical density: 480\nOverride density: 320")).toBe("320");
  });
  it("falls back to physical", () => {
    expect(parseWmDensity("Physical density: 440")).toBe("440");
  });
});

describe("parseProps", () => {
  it("parses [key]: [value] pairs sorted by key", () => {
    const out = parseProps("[ro.b]: [2]\n[ro.a]: [1]\ngarbage\n[x.y]: []");
    expect(out).toEqual([
      ["ro.a", "1"],
      ["ro.b", "2"],
      ["x.y", ""],
    ]);
  });
});
