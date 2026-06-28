import { describe, expect, it } from "vitest";

import type { RootProfile, RootRecipe } from "../../shared/types.js";
import { matchRecipe, matchRecipes, scoreRecipe } from "./recipes.js";

function profile(over: Partial<RootProfile> = {}): RootProfile {
  return { serial: "1", brand: "google", manufacturer: "Google", device: "oriole", sdk: 34, ...over };
}

describe("scoreRecipe", () => {
  const pixel: RootRecipe = {
    id: "pixel",
    label: "Pixel",
    match: { brand: "google", minSdk: 30 },
    unlockMethod: "fastboot",
    notes: [],
  };

  it("matches case-insensitively and scores present criteria", () => {
    expect(scoreRecipe(profile({ brand: "Google" }), pixel)).toBe(2); // brand + minSdk
  });

  it("disqualifies (0) when a present criterion fails", () => {
    expect(scoreRecipe(profile({ brand: "samsung" }), pixel)).toBe(0);
    expect(scoreRecipe(profile({ sdk: 28 }), pixel)).toBe(0);
  });

  it("disqualifies when sdk is unknown but minSdk is required", () => {
    expect(scoreRecipe(profile({ sdk: undefined }), pixel)).toBe(0);
  });
});

describe("matchRecipes priority", () => {
  const brandWide: RootRecipe = {
    id: "wide",
    label: "Pixel family",
    match: { brand: "google" },
    unlockMethod: "fastboot",
    notes: [],
  };
  const deviceSpecific: RootRecipe = {
    id: "oriole",
    label: "Pixel 6",
    match: { brand: "google", device: "oriole" },
    unlockMethod: "fastboot",
    notes: [],
  };

  it("ranks an exact codename above a brand-wide rule", () => {
    const ranked = matchRecipes(profile(), [brandWide, deviceSpecific]);
    expect(ranked.map((m) => m.recipe.id)).toEqual(["oriole", "wide"]);
    expect(matchRecipe(profile(), [brandWide, deviceSpecific])!.id).toBe("oriole");
  });

  it("returns nothing when no recipe applies", () => {
    expect(matchRecipe(profile({ brand: "oneplus" }), [brandWide, deviceSpecific])).toBeUndefined();
  });
});

describe("built-in recipes", () => {
  it("matches a Xiaomi device to the xiaomi recipe", () => {
    const p = profile({ brand: "Redmi", manufacturer: "Xiaomi", device: "munch", sdk: 33 });
    expect(matchRecipe(p)!.id).toBe("xiaomi");
  });

  it("matches a Pixel to the pixel recipe", () => {
    expect(matchRecipe(profile())!.id).toBe("pixel");
  });
});
