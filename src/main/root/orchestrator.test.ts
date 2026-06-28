import { describe, expect, it, vi } from "vitest";

import type { RootProfile, RootRecipe } from "../../shared/types.js";
import type { RootCheckpoint, RootVault } from "./vault.js";
import { runRoot, type RootCapabilities } from "./orchestrator.js";

function profile(over: Partial<RootProfile> = {}): RootProfile {
  return { serial: "dev1", bootloaderLocked: true, bootPartition: "init_boot", ...over };
}

const recipe: RootRecipe = {
  id: "pixel",
  label: "Pixel",
  match: { brand: "google" },
  unlockMethod: "fastboot",
  notes: [],
};

function fakeVault(initial: { original?: string; patched?: string } = {}) {
  let original = initial.original;
  let patched = initial.patched;
  const checkpoints: RootCheckpoint[] = [];
  const vault: RootVault & { checkpoints: RootCheckpoint[] } = {
    checkpoints,
    async storeOriginalBoot() {
      original = "/vault/boot-original.img";
      return original;
    },
    async storePatchedBoot() {
      patched = "/vault/boot-patched.img";
      return patched;
    },
    originalBoot: () => original,
    patchedBoot: () => patched,
    async saveCheckpoint(cp) {
      checkpoints.push(cp);
    },
    async loadCheckpoint() {
      return checkpoints[checkpoints.length - 1];
    },
    log() {},
  };
  return vault;
}

function fakeCaps(over: Partial<RootCapabilities> = {}): RootCapabilities {
  return {
    fastboot: {
      rebootBootloader: vi.fn().mockResolvedValue(undefined),
      unlock: vi.fn().mockResolvedValue(undefined),
      flashBoot: vi.fn().mockResolvedValue(undefined),
      reboot: vi.fn().mockResolvedValue(undefined),
    },
    magisk: { patchBoot: vi.fn().mockResolvedValue("/tmp/patched.img") },
    images: { acquireBoot: vi.fn().mockResolvedValue("/tmp/stock.img") },
    verifyRoot: vi.fn().mockResolvedValue(true),
    ...over,
  };
}

const yes = async (): Promise<boolean> => true;

describe("runRoot", () => {
  it("walks the full pipeline to DONE on the happy path", async () => {
    const caps = fakeCaps();
    const vault = fakeVault();
    const res = await runRoot(profile(), recipe, caps, vault, { confirm: yes });

    expect(res.outcome).toBe("done");
    expect(res.phases.find((p) => p.phase === "verify")!.status).toBe("success");
    expect(caps.fastboot.unlock).toHaveBeenCalledOnce();
    // flash uses the vault-stored patched image, on the init_boot partition.
    expect(caps.fastboot.flashBoot).toHaveBeenCalledWith("dev1", "init_boot", "/vault/boot-patched.img");
  });

  it("skips UNLOCK when the bootloader is already unlocked", async () => {
    const caps = fakeCaps();
    const res = await runRoot(profile({ bootloaderLocked: false }), recipe, caps, fakeVault(), {
      confirm: yes,
    });
    expect(res.phases.find((p) => p.phase === "unlock")!.status).toBe("skipped");
    expect(caps.fastboot.unlock).not.toHaveBeenCalled();
  });

  it("aborts before any destructive action when a gate is declined", async () => {
    const caps = fakeCaps();
    const confirm = vi.fn(async (phase: string) => phase !== "unlock");
    const res = await runRoot(profile(), recipe, caps, fakeVault(), { confirm });

    expect(res.outcome).toBe("failed");
    expect(res.phases.find((p) => p.phase === "unlock")!.detail).toBe("用户取消");
    expect(caps.fastboot.unlock).not.toHaveBeenCalled();
  });

  it("fails preflight (no recovery) when no recipe matches", async () => {
    const res = await runRoot(profile(), undefined, fakeCaps(), fakeVault(), { confirm: yes });
    expect(res.outcome).toBe("failed");
    expect(res.phases.find((p) => p.phase === "preflight")!.status).toBe("error");
  });

  it("RECOVERs by re-flashing the original boot when flashing fails", async () => {
    const caps = fakeCaps({
      fastboot: {
        rebootBootloader: vi.fn().mockResolvedValue(undefined),
        unlock: vi.fn().mockResolvedValue(undefined),
        reboot: vi.fn().mockResolvedValue(undefined),
        flashBoot: vi.fn(async (_s: string, _p: string, img: string) => {
          if (img.includes("patched")) throw new Error("flash failed");
        }),
      },
    });
    const res = await runRoot(profile(), recipe, caps, fakeVault(), { confirm: yes });

    expect(res.outcome).toBe("recovered");
    expect(res.phases.find((p) => p.phase === "flash")!.status).toBe("error");
    expect(res.phases.find((p) => p.phase === "recover")!.status).toBe("success");
    expect(caps.fastboot.flashBoot).toHaveBeenCalledWith("dev1", "init_boot", "/vault/boot-original.img");
  });

  it("resumes from a checkpoint, skipping completed phases", async () => {
    const caps = fakeCaps();
    const vault = fakeVault({ original: "/vault/boot-original.img", patched: "/vault/boot-patched.img" });
    const res = await runRoot(profile(), recipe, caps, vault, { confirm: yes }, [
      "preflight",
      "unlock",
      "acquire",
      "patch",
      "backup",
    ]);

    expect(res.outcome).toBe("done");
    expect(caps.images.acquireBoot).not.toHaveBeenCalled(); // acquire was skipped
    expect(caps.fastboot.flashBoot).toHaveBeenCalledOnce(); // only the flash ran
    expect(res.phases.find((p) => p.phase === "unlock")!.detail).toContain("断点");
  });
});
