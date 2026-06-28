import { describe, expect, it } from "vitest";

import type { RootProfile } from "../../shared/types.js";
import { buildRootPlan } from "./plan.js";

function profile(over: Partial<RootProfile> = {}): RootProfile {
  return { serial: "1", brand: "google", manufacturer: "Google", device: "oriole", sdk: 34, ...over };
}

describe("buildRootPlan", () => {
  it("matches a recipe and lays out the full phase checklist", () => {
    const plan = buildRootPlan(profile({ bootloaderLocked: true, bootPartition: "init_boot" }));
    expect(plan.recipe!.id).toBe("pixel");
    expect(plan.phases.map((p) => p.phase)).toEqual([
      "preflight",
      "unlock",
      "acquire",
      "patch",
      "backup",
      "flash",
      "verify",
    ]);
    expect(plan.phases.find((p) => p.phase === "flash")!.destructive).toBe(true);
  });

  it("warns about the data wipe when the bootloader is locked", () => {
    const plan = buildRootPlan(profile({ bootloaderLocked: true }));
    expect(plan.warnings.some((w) => w.includes("清空全部数据"))).toBe(true);
  });

  it("warns when no recipe matches and still returns the generic phases", () => {
    const plan = buildRootPlan(profile({ brand: "oneplus", manufacturer: "OnePlus", device: "x" }));
    expect(plan.recipe).toBeUndefined();
    expect(plan.warnings.some((w) => w.includes("未匹配到机型配方"))).toBe(true);
    expect(plan.phases).toHaveLength(7);
  });

  it("always includes the standing risk warning", () => {
    const plan = buildRootPlan(profile());
    expect(plan.warnings.some((w) => w.includes("绝不自动锁回 Bootloader"))).toBe(true);
  });
});
