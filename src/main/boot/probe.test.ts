import { describe, expect, it } from "vitest";

import { BOOT_MAGIC, detectContainer, isBootImage } from "./probe.js";

/** Build a head buffer from a byte prefix, zero-padded to `len`. */
function head(prefix: number[], len = 8, offset = 0): Uint8Array {
  const buf = new Uint8Array(Math.max(len, offset + prefix.length));
  buf.set(prefix, offset);
  return buf;
}

describe("detectContainer", () => {
  it("recognizes a boot image by ANDROID! magic", () => {
    expect(detectContainer(BOOT_MAGIC)).toBe("bootimg");
    expect(isBootImage(BOOT_MAGIC)).toBe(true);
  });

  it("recognizes zip, payload, gzip, xz, lz4, sparse", () => {
    expect(detectContainer(head([0x50, 0x4b, 0x03, 0x04]))).toBe("zip");
    expect(detectContainer(head([0x43, 0x72, 0x41, 0x55]))).toBe("payload");
    expect(detectContainer(head([0x1f, 0x8b]))).toBe("gzip");
    expect(detectContainer(head([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]))).toBe("xz");
    expect(detectContainer(head([0x04, 0x22, 0x4d, 0x18]))).toBe("lz4");
    expect(detectContainer(head([0x3a, 0xff, 0x26, 0xed]))).toBe("sparse");
  });

  it("recognizes tar by ustar at offset 257", () => {
    expect(detectContainer(head([0x75, 0x73, 0x74, 0x61, 0x72], 300, 257))).toBe("tar");
  });

  it("returns unknown for unrecognized bytes", () => {
    expect(detectContainer(head([0x00, 0x01, 0x02, 0x03]))).toBe("unknown");
  });
});
