import { describe, expect, it } from "vitest";

import { safeSegment, vaultPaths } from "./vault.js";

describe("vaultPaths", () => {
  it("lays artifacts under <base>/<serial>/<ts>/", () => {
    const p = vaultPaths("/vault", "ABC123", 1000);
    expect(p.dir).toBe("/vault/ABC123/1000");
    expect(p.originalBoot).toBe("/vault/ABC123/1000/boot-original.img");
    expect(p.patchedBoot).toBe("/vault/ABC123/1000/boot-patched.img");
    expect(p.checkpoint).toBe("/vault/ABC123/1000/state.json");
  });
});

describe("safeSegment", () => {
  it("strips separators so a serial stays a single path segment", () => {
    expect(safeSegment("../../etc")).not.toContain("/");
    expect(safeSegment("a:b/c")).toBe("a_b_c");
  });

  it("falls back to _ for empty or dot-only segments", () => {
    expect(safeSegment("")).toBe("_");
    expect(safeSegment("..")).toBe("_");
  });
});
