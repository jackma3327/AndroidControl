/**
 * scrcpy wire protocol: pure, dependency-free codec/demux + control encoding.
 *
 * This is the testable heart of the mirroring feature. It targets the scrcpy
 * server v2.x/v3.x binary protocol — the server jar version MUST match
 * (see SCRCPY_SERVER_VERSION in ScrcpySession). Everything here is byte-exact
 * and unit-tested; the socket/process orchestration lives in ScrcpySession.
 *
 * References: scrcpy app/src/control_msg.c, server VideoStreamer / Binary.
 */

import type { ScrcpyControl } from "../../shared/types.js";

// --- Stream layout constants ---------------------------------------------

/** Device name field length sent on the first socket. */
export const DEVICE_NAME_LENGTH = 64;
/** Codec metadata header: codec_id(4) + width(4) + height(4). */
export const CODEC_META_LENGTH = 12;
/** Per-frame header: pts+flags (u64) + packet size (u32). */
export const FRAME_HEADER_LENGTH = 12;

const PACKET_FLAG_CONFIG = 1n << 63n;
const PACKET_FLAG_KEY_FRAME = 1n << 62n;
const PACKET_PTS_MASK = PACKET_FLAG_KEY_FRAME - 1n;

// --- Control message constants (scrcpy ControlMessage types) -------------

const TYPE_INJECT_KEYCODE = 0;
const TYPE_INJECT_TOUCH_EVENT = 2;
const TYPE_INJECT_SCROLL_EVENT = 3;
const TYPE_BACK_OR_SCREEN_ON = 4;
const TYPE_SET_CLIPBOARD = 9;

const MOTION_ACTION = { down: 0, up: 1, move: 2 } as const;
const KEY_ACTION = { down: 0, up: 1 } as const;

// --- Video stream ---------------------------------------------------------

export interface VideoCodecMeta {
  codec: string; // "h264" | "h265" | "av1"
  width: number;
  height: number;
}

export interface VideoHandshakeMeta extends VideoCodecMeta {
  deviceName: string;
}

export interface VideoPacket {
  /** Config packet carries SPS/PPS (no displayable frame). */
  config: boolean;
  keyframe: boolean;
  /** Presentation timestamp in microseconds (0 for config packets). */
  pts: bigint;
  data: Buffer;
}

/** Decode the 12-byte codec metadata header that precedes the frame stream. */
export function parseCodecMeta(buf: Buffer): VideoCodecMeta {
  if (buf.length < CODEC_META_LENGTH) {
    throw new Error("scrcpy: short codec metadata header");
  }
  return {
    codec: fourccToString(buf.readUInt32BE(0)),
    width: buf.readUInt32BE(4),
    height: buf.readUInt32BE(8),
  };
}

export function parseVideoHandshakeHeader(buf: Buffer): VideoHandshakeMeta {
  const minLength = DEVICE_NAME_LENGTH + CODEC_META_LENGTH;
  if (buf.length < minLength) {
    throw new Error("scrcpy: short video handshake header");
  }
  const deviceName = parseDeviceName(buf.subarray(0, DEVICE_NAME_LENGTH));
  const codecMeta = parseCodecMeta(
    buf.subarray(DEVICE_NAME_LENGTH, DEVICE_NAME_LENGTH + CODEC_META_LENGTH),
  );
  return { deviceName, ...codecMeta };
}

/** Decode the nul-padded device name field. */
export function parseDeviceName(buf: Buffer): string {
  const end = buf.indexOf(0);
  return buf.toString("utf8", 0, end === -1 ? buf.length : end);
}

/**
 * Stateful demuxer: feed it raw socket bytes, get back complete video packets.
 * Handles packets split across, or coalesced within, TCP chunks.
 */
export class VideoDemuxer {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): VideoPacket[] {
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    const out: VideoPacket[] = [];

    while (this.buf.length >= FRAME_HEADER_LENGTH) {
      const ptsAndFlags = this.buf.readBigUInt64BE(0);
      const size = this.buf.readUInt32BE(8);
      if (this.buf.length < FRAME_HEADER_LENGTH + size) break;

      const data = Buffer.from(
        this.buf.subarray(FRAME_HEADER_LENGTH, FRAME_HEADER_LENGTH + size),
      );
      out.push({
        config: (ptsAndFlags & PACKET_FLAG_CONFIG) !== 0n,
        keyframe: (ptsAndFlags & PACKET_FLAG_KEY_FRAME) !== 0n,
        pts: ptsAndFlags & PACKET_PTS_MASK,
        data,
      });
      this.buf = this.buf.subarray(FRAME_HEADER_LENGTH + size);
    }
    return out;
  }
}

/**
 * Derive a WebCodecs codec string (avc1.PPCCLL) from an H.264 Annex-B config
 * packet by locating the SPS NAL and reading profile/constraint/level.
 * Returns null if no SPS is found.
 */
export function avcCodecString(annexb: Buffer): string | null {
  let i = 0;
  while (i + 4 < annexb.length) {
    const isShort = annexb[i] === 0 && annexb[i + 1] === 0 && annexb[i + 2] === 1;
    const isLong =
      annexb[i] === 0 &&
      annexb[i + 1] === 0 &&
      annexb[i + 2] === 0 &&
      annexb[i + 3] === 1;
    if (isShort || isLong) {
      const scLen = isShort ? 3 : 4;
      const nalType = annexb[i + scLen]! & 0x1f;
      if (nalType === 7 && i + scLen + 3 < annexb.length) {
        const p = i + scLen + 1; // skip NAL header byte
        return (
          "avc1." +
          hex2(annexb[p]!) +
          hex2(annexb[p + 1]!) +
          hex2(annexb[p + 2]!)
        );
      }
      i += scLen;
    } else {
      i++;
    }
  }
  return null;
}

// --- Control encoding -----------------------------------------------------

/** Encode any control message into its scrcpy binary wire form. */
export function encodeControl(msg: ScrcpyControl): Buffer {
  switch (msg.kind) {
    case "touch":
      return encodeTouch(msg);
    case "key":
      return encodeKey(msg);
    case "scroll":
      return encodeScroll(msg);
    case "backOrScreenOn":
      return encodeBackOrScreenOn(msg.action);
    case "setClipboard":
      return encodeSetClipboard(msg);
  }
}

/** Inject touch event — 32 bytes (scrcpy v2.1+, includes action button). */
function encodeTouch(msg: Extract<ScrcpyControl, { kind: "touch" }>): Buffer {
  const b = Buffer.alloc(32);
  b.writeUInt8(TYPE_INJECT_TOUCH_EVENT, 0);
  b.writeUInt8(MOTION_ACTION[msg.action], 1);
  b.writeBigUInt64BE(BigInt(msg.pointerId ?? 0), 2); // pointer id
  b.writeInt32BE(Math.round(msg.x), 10);
  b.writeInt32BE(Math.round(msg.y), 14);
  b.writeUInt16BE(clampU16(msg.width), 18);
  b.writeUInt16BE(clampU16(msg.height), 20);
  const pressure = msg.action === "up" ? 0 : (msg.pressure ?? 1);
  b.writeUInt16BE(floatToU16fp(pressure), 22);
  b.writeInt32BE(0, 24); // action button
  b.writeInt32BE(msg.action === "up" ? 0 : 1, 28); // buttons (1 = primary)
  return b;
}

/** Inject keycode — 14 bytes. */
function encodeKey(msg: Extract<ScrcpyControl, { kind: "key" }>): Buffer {
  const b = Buffer.alloc(14);
  b.writeUInt8(TYPE_INJECT_KEYCODE, 0);
  b.writeUInt8(KEY_ACTION[msg.action], 1);
  b.writeInt32BE(msg.keycode, 2);
  b.writeInt32BE(msg.repeat ?? 0, 6);
  b.writeInt32BE(msg.metaState ?? 0, 10);
  return b;
}

/** Inject scroll — 21 bytes (h/v scroll as 16-bit fixed point). */
function encodeScroll(msg: Extract<ScrcpyControl, { kind: "scroll" }>): Buffer {
  const b = Buffer.alloc(21);
  b.writeUInt8(TYPE_INJECT_SCROLL_EVENT, 0);
  b.writeInt32BE(Math.round(msg.x), 1);
  b.writeInt32BE(Math.round(msg.y), 5);
  b.writeUInt16BE(clampU16(msg.width), 9);
  b.writeUInt16BE(clampU16(msg.height), 11);
  b.writeInt16BE(floatToI16fp(msg.hscroll), 13);
  b.writeInt16BE(floatToI16fp(msg.vscroll), 15);
  b.writeInt32BE(0, 17); // buttons
  return b;
}

/**
 * Set clipboard (+ optional paste) — 14 bytes header + UTF-8 text.
 * Layout (scrcpy v2.x): type(1) + sequence(8, 0 = no ack) + paste(1) + len(4).
 */
function encodeSetClipboard(msg: Extract<ScrcpyControl, { kind: "setClipboard" }>): Buffer {
  const text = Buffer.from(msg.text, "utf8");
  const b = Buffer.alloc(14 + text.length);
  b.writeUInt8(TYPE_SET_CLIPBOARD, 0);
  b.writeBigUInt64BE(0n, 1); // sequence: 0 = don't ack
  b.writeUInt8(msg.paste ? 1 : 0, 9);
  b.writeUInt32BE(text.length, 10);
  text.copy(b, 14);
  return b;
}

/** Back / turn screen on — 2 bytes. */
function encodeBackOrScreenOn(action: "down" | "up"): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt8(TYPE_BACK_OR_SCREEN_ON, 0);
  b.writeUInt8(KEY_ACTION[action], 1);
  return b;
}

// --- helpers --------------------------------------------------------------

function fourccToString(n: number): string {
  return String.fromCharCode((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff)
    .replace(/\0+$/, "")
    .trim();
}

function hex2(n: number): string {
  return (n & 0xff).toString(16).padStart(2, "0");
}

/** scrcpy float->u16 fixed point: [0,1] -> [0,0xffff]. */
export function floatToU16fp(value: number): number {
  const v = Math.max(0, Math.min(1, value));
  const u = Math.round(v * 0xffff);
  return u >= 0xffff ? 0xffff : u;
}

/** scrcpy float->i16 fixed point: [-1,1] -> [-0x8000,0x7fff]. */
export function floatToI16fp(value: number): number {
  const v = Math.max(-1, Math.min(1, value));
  const i = Math.round(v * 0x7fff);
  return Math.max(-0x8000, Math.min(0x7fff, i));
}

function clampU16(n: number): number {
  return Math.max(0, Math.min(0xffff, Math.round(n)));
}
