import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { decodePng } from "./png.js";

/** Assemble a PNG chunk (length + type + data + a zero CRC the decoder ignores). */
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
}

/** Build a minimal 8-bit RGBA PNG from raw pixels (filter 0 per scanline). */
function buildPng(width: number, height: number, rgba: number[]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(6, 9); // color type RGBA
  // compression/filter/interlace default to 0.

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    for (let i = 0; i < stride; i++) raw[y * (stride + 1) + 1 + i] = rgba[y * stride + i] ?? 0;
  }

  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("decodePng", () => {
  it("decodes a 2x2 RGBA PNG back to its pixels", () => {
    // (0,0)=red (1,0)=green (0,1)=blue (1,1)=white
    const rgba = [
      255, 0, 0, 255, 0, 255, 0, 255, // row 0
      0, 0, 255, 255, 255, 255, 255, 255, // row 1
    ];
    const frame = decodePng(buildPng(2, 2, rgba));
    expect(frame.width).toBe(2);
    expect(frame.height).toBe(2);
    expect(Array.from(frame.pixels)).toEqual(rgba);
  });

  it("rejects a non-PNG buffer", () => {
    expect(() => decodePng(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(/PNG/);
  });
});
