/**
 * Minimal PNG decoder for template images (find-image). Templates are usually
 * a small PNG crop the user provides; we decode 8-bit RGB/RGBA (no interlace)
 * to an RGBA frame using node's built-in zlib for the DEFLATE stream and
 * standard scanline unfiltering. Pure (CRCs are ignored) and unit-tested.
 */

import { inflateSync } from "node:zlib";

import type { ScreenFrame } from "./match.js";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function decodePng(buf: Buffer): ScreenFrame {
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (buf[i] !== SIGNATURE[i]) throw new Error("不是 PNG 文件");
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];

  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data.readUInt8(8);
      colorType = data.readUInt8(9);
      interlace = data.readUInt8(12);
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len; // length(4) + type(4) + data + crc(4)
  }

  if (bitDepth !== 8) throw new Error("仅支持 8 位深 PNG");
  if (interlace !== 0) throw new Error("不支持隔行 PNG");
  const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
  if (channels === 0) throw new Error("仅支持 RGB/RGBA PNG");

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  let p = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[p++] ?? 0;
    const line = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const x = raw[p++] ?? 0;
      const a = i >= channels ? (line[i - channels] ?? 0) : 0;
      const b = prev[i] ?? 0;
      const c = i >= channels ? (prev[i - channels] ?? 0) : 0;
      line[i] = unfilter(filter, x, a, b, c) & 0xff;
    }
    for (let xp = 0; xp < width; xp++) {
      const si = xp * channels;
      const di = (y * width + xp) * 4;
      out[di] = line[si] ?? 0;
      out[di + 1] = line[si + 1] ?? 0;
      out[di + 2] = line[si + 2] ?? 0;
      out[di + 3] = channels === 4 ? (line[si + 3] ?? 0) : 255;
    }
    prev = line;
  }

  return { width, height, pixels: out };
}

function unfilter(filter: number, x: number, a: number, b: number, c: number): number {
  switch (filter) {
    case 0:
      return x;
    case 1:
      return x + a;
    case 2:
      return x + b;
    case 3:
      return x + ((a + b) >> 1);
    case 4:
      return x + paeth(a, b, c);
    default:
      throw new Error(`未知 PNG 过滤器 ${filter}`);
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
