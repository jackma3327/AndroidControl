/**
 * RecipeEngine: data-driven device-family matching. Each recipe declares match
 * criteria + family-specific guidance; `matchRecipe` scores a profile against
 * them by specificity (an exact codename beats a brand-wide rule) and returns
 * the best fit. Pure and unit-tested — adding a family is a data edit, not code.
 */

import type { RootProfile, RootRecipe, RootRecipeMatch } from "../../shared/types.js";

/** Built-in recipes. First wave: Pixel + Xiaomi families. */
export const BUILTIN_RECIPES: RootRecipe[] = [
  {
    id: "pixel",
    label: "Google Pixel",
    match: { brand: "google", minSdk: 30 },
    unlockMethod: "fastboot",
    notes: [
      "在「设置 → 关于手机」连点版本号开启开发者选项,打开「OEM 解锁」与「USB 调试」。",
      "解锁用 `fastboot flashing unlock`,会清空数据(恢复出厂)。",
      "从 Google 官方 factory image 取与当前指纹一致的 boot/init_boot 刷入修补镜像。",
    ],
  },
  {
    id: "xiaomi",
    label: "Xiaomi / Redmi / POCO",
    match: { manufacturer: "Xiaomi", minSdk: 29 },
    unlockMethod: "mi-unlock",
    notes: [
      "小米需用官方「Mi Unlock」工具解锁,且账号绑定后通常有 7~360 小时等待期。",
      "解锁后用 fastboot 刷写,boot 镜像需与当前 MIUI 版本严格匹配。",
      "本工具不代办 Mi Unlock 流程;解锁完成后回到向导继续后续阶段。",
    ],
  },
];

/**
 * Score a profile against one recipe. Returns 0 when any *present* criterion
 * fails (disqualified); otherwise the sum of matched criteria weights, with an
 * exact codename weighted highest so a device-specific recipe wins over a
 * brand-wide one. Brand/manufacturer compare case-insensitively.
 */
export function scoreRecipe(profile: RootProfile, recipe: RootRecipe): number {
  const { match } = recipe;
  let score = 0;

  if (match.brand !== undefined) {
    if (!eq(profile.brand, match.brand)) return 0;
    score += 1;
  }
  if (match.manufacturer !== undefined) {
    if (!eq(profile.manufacturer, match.manufacturer)) return 0;
    score += 1;
  }
  if (match.device !== undefined) {
    if (!eq(profile.device, match.device)) return 0;
    score += 3; // an exact codename is the most specific signal
  }
  if (match.minSdk !== undefined) {
    if (profile.sdk === undefined || profile.sdk < match.minSdk) return 0;
    score += 1;
  }
  return score;
}

/** All matching recipes, best score first (stable for equal scores). */
export function matchRecipes(
  profile: RootProfile,
  recipes: RootRecipe[] = BUILTIN_RECIPES,
): RootRecipeMatch[] {
  return recipes
    .map((recipe) => ({ recipe, score: scoreRecipe(profile, recipe) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** The single best-matching recipe, or undefined if none apply. */
export function matchRecipe(
  profile: RootProfile,
  recipes: RootRecipe[] = BUILTIN_RECIPES,
): RootRecipe | undefined {
  return matchRecipes(profile, recipes)[0]?.recipe;
}

function eq(a: string | undefined, b: string): boolean {
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}
