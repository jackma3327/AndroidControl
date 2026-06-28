/** File browsing and transfer over adb (push/pull/ls). */

import path from "node:path";

import type { AdbClient } from "../adb/AdbClient.js";
import type { FileEntry, TransferResult } from "../../shared/types.js";

/** List a remote directory via `ls -lA`. */
export async function listRemoteDir(
  adb: AdbClient,
  serial: string,
  remotePath: string,
): Promise<FileEntry[]> {
  const dir = remotePath || "/sdcard";
  // -A: almost all (skip . and ..), -l: long, -F could add classifiers but
  // we rely on the leading permission char to detect directories.
  const res = await adb.shell(serial, `ls -lA ${shellQuote(dir)}`);
  if (res.code !== 0 && !res.stdout.trim()) {
    throw new Error(res.stderr.trim() || `cannot list ${dir}`);
  }
  return parseLsOutput(res.stdout, dir);
}

/** Pull a remote file/dir to a local directory. */
export async function pull(
  adb: AdbClient,
  serial: string,
  remote: string,
  localDir: string,
): Promise<TransferResult> {
  const res = await adb.exec(["-s", serial, "pull", remote, localDir], {
    timeoutMs: 0,
  });
  return toTransferResult(res, `Pulled ${remote}`);
}

/** Push a local file/dir to a remote directory. */
export async function push(
  adb: AdbClient,
  serial: string,
  localPath: string,
  remoteDir: string,
): Promise<TransferResult> {
  const res = await adb.exec(["-s", serial, "push", localPath, remoteDir], {
    timeoutMs: 0,
  });
  return toTransferResult(res, `Pushed ${path.basename(localPath)}`);
}

/** Parse toybox `ls -lA` output. Exported for testing. */
export function parseLsOutput(stdout: string, dir: string): FileEntry[] {
  const entries: FileEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("total ")) continue;

    // e.g. "drwxr-xr-x 2 root root 4096 2024-01-01 12:00 Download"
    const m =
      /^([dl\-bcsp])[rwxsStT\-]{9}\+?\s+\S+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+(.*)$/.exec(
        trimmed,
      );
    if (!m) continue;
    const typeChar = m[1]!;
    const isDir = typeChar === "d";
    const size = isDir ? undefined : Number(m[2]);
    let name = m[3]!;
    // Strip symlink targets: "link -> /target"
    if (typeChar === "l") name = name.split(" -> ")[0]!;
    if (name === "." || name === "..") continue;

    entries.push({
      name,
      path: joinPosix(dir, name),
      isDir,
      size: Number.isFinite(size) ? size : undefined,
    });
  }
  entries.sort((a, b) =>
    a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1,
  );
  return entries;
}

function joinPosix(dir: string, name: string): string {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

function shellQuote(p: string): string {
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

function toTransferResult(
  res: { code: number | null; stdout: string; stderr: string },
  okMessage: string,
): TransferResult {
  if (res.code === 0) return { ok: true, message: okMessage };
  return { ok: false, message: res.stderr.trim() || res.stdout.trim() || "transfer failed" };
}
