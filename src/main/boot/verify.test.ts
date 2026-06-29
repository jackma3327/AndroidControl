import { describe, expect, it } from "vitest";

import { BOOT_MAGIC } from "./probe.js";
import { sha256Hex, verifyImage } from "./verify.js";

function bootBlob(): Uint8Array {
  const buf = new Uint8Array(16);
  buf.set(BOOT_MAGIC, 0);
  return buf;
}

describe("verifyImage", () => {
  it("passes a real boot image when boot magic is required", () => {
    const r = verifyImage(bootBlob(), { requireBootMagic: true });
    expect(r.ok).toBe(true);
    expect(r.isBootImage).toBe(true);
  });

  it("fails a non-boot blob when boot magic is required", () => {
    const r = verifyImage(new Uint8Array([1, 2, 3, 4]), { requireBootMagic: true });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("ANDROID!");
  });

  it("fails on a SHA-256 mismatch and passes on a match", () => {
    const data = bootBlob();
    const sha = sha256Hex(data);
    expect(verifyImage(data, { expectedSha256: "deadbeef" }).ok).toBe(false);
    expect(verifyImage(data, { expectedSha256: sha.toUpperCase() }).ok).toBe(true); // case-insensitive
  });
});
