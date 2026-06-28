/**
 * Public API for inspecting an Android A/B OTA payload.bin manifest.
 *
 * The headline guarantee: inspecting a payload reads only its header and
 * manifest (a few KB–MB), never the gigabytes of partition data that follow.
 */

import { open } from "node:fs/promises";

import {
  HEADER_SIZE,
  parseHeader,
  parseManifest,
  type PayloadHeader,
} from "./manifest.js";
import { PayloadFormatError, type PayloadManifest } from "./types.js";

export { parseHeader, parseManifest, PAYLOAD_MAGIC, HEADER_SIZE } from "./manifest.js";
export * from "./types.js";

/** Hard cap on manifest size we'll read into memory (defends against junk input). */
const MAX_MANIFEST_BYTES = 256 * 1024 * 1024; // 256 MiB — manifests are normally KB–low MB

/**
 * Inspect a payload.bin file on disk and return its manifest summary.
 * Only the header and manifest bytes are read from the file.
 */
export async function inspectPayloadFile(
  path: string,
): Promise<PayloadManifest> {
  const handle = await open(path, "r");
  try {
    // 1. Read the fixed header.
    const headerBuf = new Uint8Array(HEADER_SIZE);
    const { bytesRead } = await handle.read(headerBuf, 0, HEADER_SIZE, 0);
    if (bytesRead < HEADER_SIZE) {
      throw new PayloadFormatError(
        "file too small to contain a payload header",
      );
    }
    const header = parseHeader(headerBuf);

    // 2. Read exactly the manifest bytes that follow the header.
    if (header.manifestSize > MAX_MANIFEST_BYTES) {
      throw new PayloadFormatError(
        `manifest_size ${header.manifestSize} exceeds sanity limit ${MAX_MANIFEST_BYTES}`,
      );
    }
    const manifestBuf = new Uint8Array(header.manifestSize);
    const { bytesRead: manifestRead } = await handle.read(
      manifestBuf,
      0,
      header.manifestSize,
      header.manifestOffset,
    );
    if (manifestRead < header.manifestSize) {
      throw new PayloadFormatError(
        `truncated manifest: expected ${header.manifestSize} bytes, got ${manifestRead}`,
      );
    }

    // 3. Decode.
    return parseManifest(manifestBuf, header.version);
  } finally {
    await handle.close();
  }
}

/**
 * Inspect a payload provided fully in memory (header + manifest + optional data).
 * Useful for tests and for buffers already streamed from a zip entry.
 */
export function inspectPayloadBuffer(buf: Uint8Array): PayloadManifest {
  const header: PayloadHeader = parseHeader(buf);
  const start = header.manifestOffset;
  const stop = start + header.manifestSize;
  if (stop > buf.length) {
    throw new PayloadFormatError(
      `buffer too small: manifest needs bytes [${start}, ${stop}) but buffer is ${buf.length}`,
    );
  }
  return parseManifest(buf.subarray(start, stop), header.version);
}

/**
 * Convenience guard for the Root wizard's "acquire boot image" step:
 * a partition can only be reconstructed standalone from a FULL payload.
 */
export function assertFullPayloadForPartition(
  manifest: PayloadManifest,
  partition: string,
): void {
  if (manifest.legacyMonolithic) {
    throw new PayloadFormatError(
      "legacy monolithic payload: per-partition extraction is unsupported",
    );
  }
  const p = manifest.partitions.find((x) => x.name === partition);
  if (!p) {
    const names = manifest.partitions.map((x) => x.name).join(", ") || "(none)";
    throw new PayloadFormatError(
      `partition "${partition}" not found in payload. Available: ${names}`,
    );
  }
  if (p.incremental) {
    throw new PayloadFormatError(
      `partition "${partition}" is incremental (ops: ${p.opTypes.join(", ")}). ` +
        "A full OTA / factory image is required to extract it standalone.",
    );
  }
}
