import { describe, expect, it } from "vitest";

import { parseScreencap } from "./screencap.js";

/** Build a raw screencap buffer with the given header size (12 or 16). */
function rawCapture(width: number, height: number, headerLen: 12 | 16): Buffer {
  const body = width * height * 4;
  const buf = Buffer.alloc(headerLen + body);
  buf.writeUInt32LE(width, 0);
  buf.writeUInt32LE(height, 4);
  buf.writeUInt32LE(1, 8); // format RGBA_8888
  // Tag the first pixel so we can confirm the header offset is correct.
  buf[headerLen] = 42;
  return buf;
}

describe("parseScreencap", () => {
  it("parses a legacy 12-byte header", () => {
    const f = parseScreencap(rawCapture(3, 2, 12));
    expect(f).toMatchObject({ width: 3, height: 2 });
    expect(f.pixels.length).toBe(3 * 2 * 4);
    expect(f.pixels[0]).toBe(42);
  });

  it("parses an Android 9+ 16-byte (colorSpace) header", () => {
    const f = parseScreencap(rawCapture(2, 2, 16));
    expect(f.pixels.length).toBe(2 * 2 * 4);
    expect(f.pixels[0]).toBe(42);
  });

  it("throws when the byte count matches no known header", () => {
    expect(() => parseScreencap(Buffer.alloc(10))).toThrow();
  });
});
