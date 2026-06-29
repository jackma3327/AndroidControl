/**
 * Integrity checks for acquired boot images (10.5 step 4): SHA-256 + the boot
 * magic, so a corrupt download or a wrong-partition blob is caught before it's
 * ever flashed. Hashing is deterministic; the magic check reuses the probe.
 */

import { createHash } from "node:crypto";

import { isBootImage } from "./probe.js";

export interface VerifyOptions {
  /** Expected SHA-256 (hex). When set, a mismatch fails verification. */
  expectedSha256?: string;
  /** Require the blob to be a raw boot image (ANDROID! magic). */
  requireBootMagic?: boolean;
}

export interface VerifyResult {
  ok: boolean;
  sha256: string;
  isBootImage: boolean;
  /** Human-readable reason when ok is false. */
  reason?: string;
}

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Verify a blob against an expected hash and/or the boot magic. Pure. */
export function verifyImage(data: Uint8Array, opts: VerifyOptions = {}): VerifyResult {
  const sha256 = sha256Hex(data);
  const boot = isBootImage(data);

  if (opts.requireBootMagic && !boot) {
    return { ok: false, sha256, isBootImage: boot, reason: "缺少 boot 魔数 ANDROID!" };
  }
  if (opts.expectedSha256 && !equalsHex(opts.expectedSha256, sha256)) {
    return {
      ok: false,
      sha256,
      isBootImage: boot,
      reason: `SHA-256 不匹配(期望 ${opts.expectedSha256.slice(0, 12)}…,实际 ${sha256.slice(0, 12)}…)`,
    };
  }
  return { ok: true, sha256, isBootImage: boot };
}

function equalsHex(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
