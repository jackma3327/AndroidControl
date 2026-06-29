/**
 * Inspect a local firmware/boot file for the UI: detect its container kind,
 * whether it's already a raw boot image, its size and SHA-256. Pure detection
 * (probe) + a streamed hash; the heavy recursive extraction lives in extract.ts.
 */

import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";

import type { BootInspection } from "../../shared/types.js";
import { detectContainer, isBootImage } from "./probe.js";

export async function inspectBootFile(filePath: string): Promise<BootInspection> {
  const stat = await fs.stat(filePath);
  const fd = await fs.open(filePath, "r");
  try {
    // 512 bytes covers every magic we probe, including tar's "ustar" at 257.
    const head = Buffer.alloc(512);
    await fd.read(head, 0, 512, 0);
    return {
      path: filePath,
      size: stat.size,
      kind: detectContainer(head),
      isBootImage: isBootImage(head),
      sha256: await hashFile(filePath),
    };
  } finally {
    await fd.close();
  }
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(filePath)
      .on("data", (c) => hash.update(c))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}
