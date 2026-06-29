/**
 * Device screen capture for vision. We use raw `screencap` (not `-p`/PNG) so we
 * get an RGBA buffer with a tiny fixed header and skip PNG decoding entirely:
 *   width u32le, height u32le, format u32le, [colorSpace u32le on Android 9+],
 *   then width*height*4 bytes of RGBA_8888.
 * The header parse is pure (it probes 12- vs 16-byte headers by size) and
 * tested; the capture itself shells out via adb exec-out.
 */

import type { AdbClient } from "../adb/AdbClient.js";
import type { ScreenFrame } from "./match.js";

/** Parse a raw `screencap` buffer into an RGBA frame. Pure. */
export function parseScreencap(buf: Buffer): ScreenFrame {
  if (buf.length < 12) throw new Error("screencap 输出过短,无法解析");
  const width = buf.readUInt32LE(0);
  const height = buf.readUInt32LE(4);
  const expected = width * height * 4;

  // Header is 12 bytes (legacy) or 16 (Android 9+ adds a colorSpace field).
  let header: number;
  if (buf.length - 16 === expected) header = 16;
  else if (buf.length - 12 === expected) header = 12;
  else throw new Error(`screencap 尺寸异常:${buf.length} 字节,期望 ${width}x${height}`);

  return { width, height, pixels: new Uint8Array(buf.subarray(header, header + expected)) };
}

/** Capture the current screen of a device as an RGBA frame. */
export async function captureScreen(adb: AdbClient, serial: string): Promise<ScreenFrame> {
  const buf = await adb.execBinary(["-s", serial, "exec-out", "screencap"], 20_000);
  return parseScreencap(buf);
}
