/**
 * Assembles the read-only wizard plan: match a recipe to the profile, lay out
 * the phase checklist, and collect the risk warnings the UI must surface before
 * the user proceeds. Pure and tested. (Executing the plan is the orchestrator's
 * job and is gated behind explicit per-phase confirmation.)
 */

import type { RootPlan, RootProfile, RootRecipe } from "../../shared/types.js";
import { buildPhaseStates } from "./orchestrator.js";
import { matchRecipe } from "./recipes.js";

const ALWAYS =
  "Root/刷机有变砖、清空数据、失去保修的风险;每个破坏性阶段都需你逐步确认,本工具绝不自动锁回 Bootloader。";

export function buildRootPlan(
  profile: RootProfile,
  recipes?: RootRecipe[],
): RootPlan {
  const recipe = matchRecipe(profile, recipes);
  const warnings: string[] = [];

  if (!recipe) {
    warnings.push("未匹配到机型配方,自动 Root 暂不支持;下方阶段仅作通用参考。");
  }
  if (profile.bootloaderLocked === undefined) {
    warnings.push("无法读取 Bootloader 锁状态(ro.boot.flash.locked 缺失)。");
  } else if (profile.bootloaderLocked) {
    warnings.push("Bootloader 处于锁定状态;解锁会清空全部数据(恢复出厂)。");
  }
  if (profile.slotSuffix) {
    warnings.push(`检测到 A/B 分区(当前槽位 ${profile.slotSuffix})。`);
  }
  if (profile.bootPartition) {
    warnings.push(`将修补并刷写「${profile.bootPartition}」分区。`);
  }
  warnings.push(ALWAYS);

  return { profile, recipe, phases: buildPhaseStates(), warnings };
}
