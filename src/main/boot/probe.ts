/**
 * Container-type probing for the boot-image pipeline (10.5). Detection is by
 * leading magic bytes (plus tar's offset-257 "ustar"), so it's a pure function
 * over a small head buffer — the extractor uses it to pick which plugin (zip /
 * payload / lz4 …) can expand a blob, recursively. Unit-tested with byte stubs.
 */

export type ContainerKind =
  | "zip" // .zip / Android factory image / OTA
  | "payload" // Android OTA payload.bin (CrAU)
  | "gzip"
  | "xz"
  | "lz4"
  | "tar"
  | "sparse" // Android sparse image
  | "bootimg" // a raw boot/init_boot image (ANDROID!)
  | "unknown";

/** "ANDROID!" — the Android boot image magic at offset 0. */
export const BOOT_MAGIC = Uint8Array.from([0x41, 0x4e, 0x44, 0x52, 0x4f, 0x49, 0x44, 0x21]);

/** Detect a container/image kind from its leading bytes. Pure. */
export function detectContainer(head: Uint8Array): ContainerKind {
  if (startsWith(head, BOOT_MAGIC)) return "bootimg";
  // ZIP local-file / empty-archive / spanned signatures all begin "PK".
  if (head[0] === 0x50 && head[1] === 0x4b) return "zip";
  // Android OTA payload: "CrAU".
  if (matches(head, [0x43, 0x72, 0x41, 0x55])) return "payload";
  if (head[0] === 0x1f && head[1] === 0x8b) return "gzip";
  if (matches(head, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return "xz";
  if (matches(head, [0x04, 0x22, 0x4d, 0x18])) return "lz4"; // LZ4 frame
  if (matches(head, [0x3a, 0xff, 0x26, 0xed])) return "sparse"; // Android sparse
  // tar stores "ustar" at byte 257.
  if (matches(head, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) return "tar";
  return "unknown";
}

/** True when bytes 0..8 are the Android boot magic. */
export function isBootImage(head: Uint8Array): boolean {
  return startsWith(head, BOOT_MAGIC);
}

function startsWith(buf: Uint8Array, prefix: Uint8Array): boolean {
  if (buf.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (buf[i] !== prefix[i]) return false;
  return true;
}

function matches(buf: Uint8Array, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (buf[offset + i] !== bytes[i]) return false;
  return true;
}
