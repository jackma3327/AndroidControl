/**
 * Content-addressed cache for extracted images (10.5 step 5). Blobs are stored
 * under cache/blobs/<sha[0:2]>/<sha> so a once-extracted boot image is kept and
 * never re-extracted. The path layout is pure and tested; fs access is thin.
 * (A richer sqlite index can layer on later; we don't need it for dedup.)
 */

import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";

/** Path of a blob by its SHA-256, fanned out by the first byte to avoid huge dirs. */
export function blobPath(baseDir: string, sha256: string): string {
  const sha = sha256.toLowerCase();
  return path.join(baseDir, "blobs", sha.slice(0, 2), sha);
}

export class ContentCache {
  constructor(private readonly baseDir: string) {}

  path(sha256: string): string {
    return blobPath(this.baseDir, sha256);
  }

  async has(sha256: string): Promise<boolean> {
    try {
      await fs.access(this.path(sha256));
      return true;
    } catch {
      return false;
    }
  }

  /** Store bytes under their own hash; returns the sha. Idempotent. */
  async put(data: Uint8Array): Promise<string> {
    const sha = createHash("sha256").update(data).digest("hex");
    const dest = this.path(sha);
    if (!(await this.has(sha))) {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, data);
    }
    return sha;
  }

  /** Hash a file (streamed) and copy it into the cache; returns the sha. */
  async putFile(srcPath: string): Promise<string> {
    const sha = await hashFile(srcPath);
    const dest = this.path(sha);
    if (!(await this.has(sha))) {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(srcPath, dest);
    }
    return sha;
  }
}

function hashFile(srcPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(srcPath)
      .on("data", (c) => hash.update(c))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}
