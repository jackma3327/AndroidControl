import { describe, expect, it } from "vitest";

import { safePartition } from "./flash.js";

describe("safePartition", () => {
  it("accepts typical partition names", () => {
    for (const p of ["boot", "init_boot", "vbmeta_system", "system_a", "dtbo"]) {
      expect(safePartition(p)).toBe(p);
    }
  });

  it("trims surrounding whitespace", () => {
    expect(safePartition("  boot ")).toBe("boot");
  });

  it("rejects shell-unsafe names (injection guard)", () => {
    for (const bad of ["boot;rm -rf", "../x", "a b", "$(x)", "p|q", ""]) {
      expect(() => safePartition(bad)).toThrow();
    }
  });
});
