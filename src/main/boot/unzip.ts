/**
 * Minimal ZIP reader (10.5). Android factory images / OTAs are zips, so the zip
 * extractor plugin needs to list + decompress entries. We parse the central
 * directory and inflate stored/deflated entries with node's built-in zlib — no
 * native zip dependency. Pure (CRCs ignored) and unit-tested.
 */

import { inflateRawSync } from "node:zlib";

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Decompress all file entries of a zip buffer. */
export function readZipEntries(buf: Buffer): ZipEntry[] {
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error("不是 ZIP 文件或缺少中央目录(EOCD)");

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16); // central directory offset
  const entries: ZipEntry[] = [];

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== SIG_CENTRAL) throw new Error("ZIP 中央目录损坏");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);

    // Locate the data via the local header (its name/extra lengths can differ).
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);

    // Skip directory entries (names ending in "/").
    if (!name.endsWith("/")) {
      const data = method === 0 ? new Uint8Array(raw) : new Uint8Array(inflateRawSync(raw));
      entries.push({ name, data });
    }

    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Scan backward for the End Of Central Directory signature. */
function findEocd(buf: Buffer): number {
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}
