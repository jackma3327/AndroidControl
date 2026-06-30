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

/** HTTP status codes that carry a `Location` to follow. */
export function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/** Resolve a (possibly relative) Location header against the current URL. */
export function resolveRedirect(currentUrl: string, location: string): string {
  return new URL(location, currentUrl).toString();
}

const MAX_REDIRECTS = 5;

export interface DownloadOptions {
  /** Progress callback: bytes received so far + total (if the server reports it). */
  onProgress?: (received: number, total: number | undefined) => void;
  /** Disable resume and overwrite any partial file. */
  noResume?: boolean;
  /** Abort the in-flight request (cancellation). */
  signal?: AbortSignal;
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

  return new Promise<number>((resolve, reject) => {
    // Follow redirects (firmware direct links often 302), preserving Range.
    const request = (currentUrl: string, redirectsLeft: number): void => {
      const getter = currentUrl.startsWith("https:") ? httpsGet : httpGet;
      const reqOpts = {
        ...(range ? { headers: { Range: range } } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      };
      const req = getter(currentUrl, reqOpts, (res) => {
        const status = res.statusCode ?? 0;

        if (isRedirect(status)) {
          const location = res.headers.location;
          res.resume(); // drain so the socket can be reused
          if (!location) {
            reject(new Error(`下载失败:HTTP ${status} 缺少 Location`));
            return;
          }
          if (redirectsLeft <= 0) {
            reject(new Error("下载失败:重定向次数过多"));
            return;
          }
          request(resolveRedirect(currentUrl, location), redirectsLeft - 1);
          return;
        }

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
    };

    request(url, MAX_REDIRECTS);
  });
}

async function fileSize(p: string): Promise<number> {
  try {
    return (await fs.stat(p)).size;
  } catch {
    return 0;
  }
}
