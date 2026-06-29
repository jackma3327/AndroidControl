/**
 * Resumable HTTP downloader for firmware (10.5 step 3). Firmware archives are
 * multi-GB, so we resume from a partial file via a Range request. The offset
 * math (`rangeHeader`) is pure and tested; the streaming/IO is thin.
 */

import { createWriteStream, promises as fs } from "node:fs";
import { get as httpsGet } from "node:https";
import { get as httpGet } from "node:http";

/** Range header to resume from `existingBytes`, or undefined to start fresh. */
export function rangeHeader(existingBytes: number): string | undefined {
  return existingBytes > 0 ? `bytes=${existingBytes}-` : undefined;
}

export interface DownloadOptions {
  /** Progress callback: bytes received so far + total (if the server reports it). */
  onProgress?: (received: number, total: number | undefined) => void;
  /** Disable resume and overwrite any partial file. */
  noResume?: boolean;
}

/**
 * Download `url` to `dest`, resuming from a partial file when present and the
 * server honors Range. Resolves with the final byte size.
 */
export async function downloadWithResume(
  url: string,
  dest: string,
  opts: DownloadOptions = {},
): Promise<number> {
  const existing = opts.noResume ? 0 : await fileSize(dest);
  const range = rangeHeader(existing);
  const getter = url.startsWith("https:") ? httpsGet : httpGet;

  return new Promise<number>((resolve, reject) => {
    const req = getter(url, range ? { headers: { Range: range } } : {}, (res) => {
      const status = res.statusCode ?? 0;
      // 206 = resumed partial; 200 = full body (server ignored Range → restart).
      const resuming = status === 206;
      if (status !== 200 && status !== 206) {
        res.resume();
        reject(new Error(`下载失败 HTTP ${status}`));
        return;
      }
      const startAt = resuming ? existing : 0;
      const totalHeader = res.headers["content-length"];
      const total = totalHeader ? startAt + Number(totalHeader) : undefined;

      const out = createWriteStream(dest, resuming ? { flags: "a" } : { flags: "w" });
      let received = startAt;
      res.on("data", (c: Buffer) => {
        received += c.length;
        opts.onProgress?.(received, total);
      });
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve(received)));
      out.on("error", reject);
      res.on("error", reject);
    });
    req.on("error", reject);
  });
}

async function fileSize(p: string): Promise<number> {
  try {
    return (await fs.stat(p)).size;
  } catch {
    return 0;
  }
}
