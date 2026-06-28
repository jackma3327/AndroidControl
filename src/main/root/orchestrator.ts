/**
 * RootOrchestrator: a resumable state machine that drives the root process
 *   PREFLIGHT → UNLOCK → ACQUIRE → PATCH → BACKUP → FLASH → VERIFY
 * plus terminal DONE / RECOVER / FAILED.
 *
 * Design for safety + testability:
 *  - Every side effect goes through the injected {@link RootCapabilities} and
 *    {@link RootVault}, so the whole machine runs against mocks in tests.
 *  - Destructive phases (unlock, flash) gate on an async `confirm` callback —
 *    a declined gate aborts *before* any irreversible action.
 *  - The stock boot image is stored in the vault before flashing, so a failed
 *    flash triggers RECOVER (re-flash the original) instead of leaving a brick.
 *  - Completed phases are checkpointed; a resumed run skips them.
 *
 * We never auto-relock the bootloader.
 */

import type {
  RootPhase,
  RootPhaseState,
  RootProfile,
  RootRecipe,
} from "../../shared/types.js";
import type { RootVault } from "./vault.js";

/** All side effects the machine can perform, injected for testability. */
export interface RootCapabilities {
  fastboot: {
    rebootBootloader(serial: string): Promise<void>;
    unlock(serial: string): Promise<void>;
    flashBoot(serial: string, partition: string, imagePath: string): Promise<void>;
    reboot(serial: string): Promise<void>;
  };
  magisk: {
    /** Patch a stock boot image, resolving to the patched image path. */
    patchBoot(serial: string, bootImagePath: string): Promise<string>;
  };
  images: {
    /** Acquire the stock boot/init_boot image matching the profile. */
    acquireBoot(profile: RootProfile): Promise<string>;
  };
  /** Confirm root took effect (e.g. `su -c id`, or Magisk presence). */
  verifyRoot(serial: string): Promise<boolean>;
}

export interface RootRunOptions {
  /** Resolve true to proceed past a destructive gate, false to abort. */
  confirm: (phase: RootPhase) => Promise<boolean>;
  /** Called with the full phase list on every transition. */
  onProgress?: (phases: RootPhaseState[]) => void;
}

export interface RootRunResult {
  outcome: "done" | "failed" | "recovered";
  phases: RootPhaseState[];
}

interface PhaseDef {
  phase: Exclude<RootPhase, "done" | "recover" | "failed">;
  label: string;
  destructive: boolean;
  /** "skip" short-circuits the phase as not-needed. */
  precheck?(ctx: Ctx): Promise<"run" | "skip">;
  action(ctx: Ctx): Promise<string>;
}

interface Ctx {
  profile: RootProfile;
  recipe: RootRecipe | undefined;
  caps: RootCapabilities;
  vault: RootVault;
  stockBootPath?: string;
  patchedBootPath?: string;
  /** Set once we've issued a flash, so RECOVER knows a restore is warranted. */
  flashed: boolean;
}

const PHASES: PhaseDef[] = [
  {
    phase: "preflight",
    label: "环境检查(解锁开关 / 分区 / 配方)",
    destructive: false,
    async action(ctx) {
      if (!ctx.recipe) throw new Error("无匹配机型配方,暂不支持自动 Root。");
      if (!ctx.profile.bootPartition) throw new Error("无法判定 boot 分区(init_boot/boot)。");
      return `配方 ${ctx.recipe.label} · 目标分区 ${ctx.profile.bootPartition}`;
    },
  },
  {
    phase: "unlock",
    label: "解锁 Bootloader(会清空数据)",
    destructive: true,
    async precheck(ctx) {
      return ctx.profile.bootloaderLocked === false ? "skip" : "run";
    },
    async action(ctx) {
      await ctx.caps.fastboot.rebootBootloader(ctx.profile.serial);
      await ctx.caps.fastboot.unlock(ctx.profile.serial);
      await ctx.caps.fastboot.reboot(ctx.profile.serial);
      return "已解锁(数据已清空)";
    },
  },
  {
    phase: "acquire",
    label: "获取 stock boot 镜像",
    destructive: false,
    async action(ctx) {
      const stock = await ctx.caps.images.acquireBoot(ctx.profile);
      ctx.stockBootPath = await ctx.vault.storeOriginalBoot(stock);
      return "已获取并入库原始 boot";
    },
  },
  {
    phase: "patch",
    label: "Magisk 修补 boot",
    destructive: false,
    async action(ctx) {
      if (!ctx.stockBootPath) throw new Error("缺少 stock boot,无法修补。");
      ctx.patchedBootPath = await ctx.caps.magisk.patchBoot(ctx.profile.serial, ctx.stockBootPath);
      return "已生成修补镜像";
    },
  },
  {
    phase: "backup",
    label: "备份镜像到 SafetyVault",
    destructive: false,
    async action(ctx) {
      if (!ctx.patchedBootPath) throw new Error("缺少修补镜像,无法备份。");
      await ctx.vault.storePatchedBoot(ctx.patchedBootPath);
      return `原始 + 修补镜像已备份`;
    },
  },
  {
    phase: "flash",
    label: "刷入修补 boot",
    destructive: true,
    async action(ctx) {
      const patched = ctx.vault.patchedBoot() ?? ctx.patchedBootPath;
      if (!patched) throw new Error("缺少修补镜像,无法刷写。");
      const partition = ctx.profile.bootPartition ?? "boot";
      await ctx.caps.fastboot.rebootBootloader(ctx.profile.serial);
      ctx.flashed = true;
      await ctx.caps.fastboot.flashBoot(ctx.profile.serial, partition, patched);
      await ctx.caps.fastboot.reboot(ctx.profile.serial);
      return `已刷入 ${partition}`;
    },
  },
  {
    phase: "verify",
    label: "验证 Root",
    destructive: false,
    async action(ctx) {
      const ok = await ctx.caps.verifyRoot(ctx.profile.serial);
      if (!ok) throw new Error("未检测到 root 权限。");
      return "Root 成功";
    },
  },
];

/** Build the initial pending checklist (also used to seed the UI). */
export function buildPhaseStates(): RootPhaseState[] {
  return PHASES.map((p) => ({
    phase: p.phase,
    label: p.label,
    status: "pending",
    destructive: p.destructive,
  }));
}

/**
 * Run (or resume) the state machine. `completed` lists phases a prior run
 * already finished — they're marked done and skipped.
 */
export async function runRoot(
  profile: RootProfile,
  recipe: RootRecipe | undefined,
  caps: RootCapabilities,
  vault: RootVault,
  opts: RootRunOptions,
  completed: RootPhase[] = [],
): Promise<RootRunResult> {
  const phases = buildPhaseStates();
  const ctx: Ctx = { profile, recipe, caps, vault, flashed: false };
  const done = new Set<RootPhase>(completed);
  const emit = (): void => opts.onProgress?.(phases.map((p) => ({ ...p })));

  const set = (phase: RootPhase, status: RootPhaseState["status"], detail?: string): void => {
    const s = phases.find((p) => p.phase === phase);
    if (s) {
      s.status = status;
      if (detail !== undefined) s.detail = detail;
    }
    emit();
  };

  for (const def of PHASES) {
    if (done.has(def.phase)) {
      set(def.phase, "success", "已完成(断点跳过)");
      continue;
    }

    // Skip phases that aren't needed (e.g. already unlocked).
    if (def.precheck && (await def.precheck(ctx)) === "skip") {
      set(def.phase, "skipped", "无需执行");
      done.add(def.phase);
      await vault.saveCheckpoint({ serial: profile.serial, completed: [...done], updatedAt: Date.now() });
      continue;
    }

    // Gate destructive phases on explicit confirmation, before any action.
    if (def.destructive) {
      set(def.phase, "awaiting-confirm");
      vault.log(`awaiting confirmation for ${def.phase}`);
      if (!(await opts.confirm(def.phase))) {
        set(def.phase, "error", "用户取消");
        vault.log(`user declined ${def.phase}; aborting`);
        return { outcome: "failed", phases };
      }
    }

    set(def.phase, "running");
    vault.log(`phase ${def.phase} start`);
    try {
      const detail = await def.action(ctx);
      set(def.phase, "success", detail);
      vault.log(`phase ${def.phase} ok: ${detail}`);
      done.add(def.phase);
      await vault.saveCheckpoint({ serial: profile.serial, completed: [...done], updatedAt: Date.now() });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set(def.phase, "error", msg);
      vault.log(`phase ${def.phase} failed: ${msg}`);
      const recovered = await recover(ctx, phases);
      emit();
      return { outcome: recovered ? "recovered" : "failed", phases };
    }
  }

  return { outcome: "done", phases };
}

/**
 * Attempt to restore a known-good state after a failure. Only meaningful once
 * we've started flashing: re-flash the stored original boot. Never relocks.
 */
async function recover(ctx: Ctx, phases: RootPhaseState[]): Promise<boolean> {
  const original = ctx.vault.originalBoot();
  if (!ctx.flashed || !original) return false;

  phases.push({ phase: "recover", label: "回滚:刷回原始 boot", status: "running", destructive: false });
  ctx.vault.log("recover: reflashing original boot");
  try {
    const partition = ctx.profile.bootPartition ?? "boot";
    await ctx.caps.fastboot.rebootBootloader(ctx.profile.serial);
    await ctx.caps.fastboot.flashBoot(ctx.profile.serial, partition, original);
    await ctx.caps.fastboot.reboot(ctx.profile.serial);
    const r = phases[phases.length - 1]!;
    r.status = "success";
    r.detail = "已刷回原始 boot";
    ctx.vault.log("recover: ok");
    return true;
  } catch (e) {
    const r = phases[phases.length - 1]!;
    r.status = "error";
    r.detail = e instanceof Error ? e.message : String(e);
    ctx.vault.log(`recover failed: ${r.detail}`);
    return false;
  }
}
