import { describe, expect, it } from "vitest";

import {
  avcCodecString,
  encodeControl,
  floatToI16fp,
  floatToU16fp,
  parseCodecMeta,
  parseDeviceName,
  parseVideoHandshakeHeader,
  VideoDemuxer,
} from "./protocol.js";

const PACKET_FLAG_CONFIG = 1n << 63n;
const PACKET_FLAG_KEY_FRAME = 1n << 62n;

function frameHeader(ptsAndFlags: bigint, size: number): Buffer {
  const b = Buffer.alloc(12);
  b.writeBigUInt64BE(ptsAndFlags, 0);
  b.writeUInt32BE(size, 8);
  return b;
}

describe("VideoDemuxer", () => {
  it("reassembles packets split across chunks and decodes flags/pts", () => {
    const config = Buffer.concat([
      frameHeader(PACKET_FLAG_CONFIG, 4),
      Buffer.from([0, 0, 0, 1]),
    ]);
    const frame = Buffer.concat([
      frameHeader(PACKET_FLAG_KEY_FRAME | 12345n, 3),
      Buffer.from([9, 8, 7]),
    ]);
    const stream = Buffer.concat([config, frame]);

    const demux = new VideoDemuxer();
    const packets = [
      ...demux.push(stream.subarray(0, 7)), // mid-header split
      ...demux.push(stream.subarray(7, 20)),
      ...demux.push(stream.subarray(20)),
    ];

    expect(packets).toHaveLength(2);
    expect(packets[0]).toMatchObject({ config: true, keyframe: false, pts: 0n });
    expect([...packets[0]!.data]).toEqual([0, 0, 0, 1]);
    expect(packets[1]).toMatchObject({ config: false, keyframe: true, pts: 12345n });
    expect([...packets[1]!.data]).toEqual([9, 8, 7]);
  });

  it("returns nothing until a full packet is buffered", () => {
    const demux = new VideoDemuxer();
    expect(demux.push(frameHeader(0n, 10))).toEqual([]);
    expect(demux.push(Buffer.alloc(9))).toEqual([]);
    expect(demux.push(Buffer.alloc(1))).toHaveLength(1);
  });
});

describe("stream header parsing", () => {
  it("parses the video handshake header without a leading dummy byte", () => {
    const name = Buffer.alloc(64);
    name.write("CMA-AN00", 0, "utf8");
    const meta = Buffer.alloc(12);
    meta.write("h264", 0, "ascii");
    meta.writeUInt32BE(576, 4);
    meta.writeUInt32BE(1280, 8);

    expect(parseVideoHandshakeHeader(Buffer.concat([name, meta]))).toEqual({
      deviceName: "CMA-AN00",
      codec: "h264",
      width: 576,
      height: 1280,
    });
  });

  it("parses the codec metadata fourcc + dimensions", () => {
    const buf = Buffer.alloc(12);
    buf.write("h264", 0, "ascii");
    buf.writeUInt32BE(1080, 4);
    buf.writeUInt32BE(2400, 8);
    expect(parseCodecMeta(buf)).toEqual({ codec: "h264", width: 1080, height: 2400 });
  });

  it("parses a nul-padded device name", () => {
    const buf = Buffer.alloc(64);
    buf.write("Pixel 7", 0, "utf8");
    expect(parseDeviceName(buf)).toBe("Pixel 7");
  });
});

describe("avcCodecString", () => {
  it("derives avc1.PPCCLL from an SPS NAL (4-byte start code)", () => {
    const sps = Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1e, 0xaa, 0xbb]);
    expect(avcCodecString(sps)).toBe("avc1.42e01e");
  });

  it("derives the string from a 3-byte start code", () => {
    const sps = Buffer.from([0, 0, 1, 0x67, 0x64, 0x00, 0x29, 0xff]);
    expect(avcCodecString(sps)).toBe("avc1.640029");
  });

  it("returns null when no SPS is present", () => {
    expect(avcCodecString(Buffer.from([0, 0, 0, 1, 0x41, 0x9a]))).toBeNull();
  });
});

describe("fixed-point helpers", () => {
  it("clamps u16 fixed point to [0, 0xffff]", () => {
    expect(floatToU16fp(0)).toBe(0);
    expect(floatToU16fp(1)).toBe(0xffff);
    expect(floatToU16fp(2)).toBe(0xffff);
    expect(floatToU16fp(0.5)).toBe(Math.round(0.5 * 0xffff));
  });

  it("clamps i16 fixed point to [-0x8000, 0x7fff]", () => {
    expect(floatToI16fp(1)).toBe(0x7fff);
    expect(floatToI16fp(-1)).toBe(-0x7fff);
    expect(floatToI16fp(0)).toBe(0);
  });
});

describe("encodeControl", () => {
  it("encodes a touch-down event (32 bytes, byte-exact)", () => {
    const buf = encodeControl({
      kind: "touch",
      action: "down",
      x: 100,
      y: 200,
      width: 1080,
      height: 1920,
    });
    expect(buf).toHaveLength(32);
    expect([...buf]).toEqual([
      2, // type
      0, // action down
      0, 0, 0, 0, 0, 0, 0, 0, // pointer id
      0, 0, 0, 100, // x
      0, 0, 0, 200, // y
      0x04, 0x38, // width 1080
      0x07, 0x80, // height 1920
      0xff, 0xff, // pressure 1.0
      0, 0, 0, 0, // action button
      0, 0, 0, 1, // buttons = primary
    ]);
  });

  it("zeroes pressure and buttons on touch-up", () => {
    const buf = encodeControl({
      kind: "touch",
      action: "up",
      x: 1,
      y: 1,
      width: 100,
      height: 100,
    });
    expect(buf.readUInt16BE(22)).toBe(0); // pressure
    expect(buf.readInt32BE(28)).toBe(0); // buttons
    expect(buf.readUInt8(1)).toBe(1); // action up
  });

  it("encodes an inject-keycode event (14 bytes)", () => {
    const buf = encodeControl({ kind: "key", action: "down", keycode: 4 });
    expect([...buf]).toEqual([0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("encodes a back-or-screen-on event (2 bytes)", () => {
    expect([...encodeControl({ kind: "backOrScreenOn", action: "up" })]).toEqual([4, 1]);
  });

  it("encodes a set-clipboard event with paste flag and UTF-8 length", () => {
    const buf = encodeControl({ kind: "setClipboard", text: "你好", paste: true });
    const textBytes = Buffer.from("你好", "utf8"); // 6 bytes
    expect(buf).toHaveLength(14 + textBytes.length);
    expect(buf.readUInt8(0)).toBe(9); // TYPE_SET_CLIPBOARD
    expect(buf.readBigUInt64BE(1)).toBe(0n); // sequence: no ack
    expect(buf.readUInt8(9)).toBe(1); // paste
    expect(buf.readUInt32BE(10)).toBe(textBytes.length);
    expect(buf.subarray(14)).toEqual(textBytes);
  });

  it("encodes a scroll event (21 bytes) with i16fp scroll", () => {
    const buf = encodeControl({
      kind: "scroll",
      x: 10,
      y: 20,
      width: 1080,
      height: 1920,
      hscroll: 0,
      vscroll: -1,
    });
    expect(buf).toHaveLength(21);
    expect(buf.readUInt8(0)).toBe(3);
    expect(buf.readInt16BE(15)).toBe(-0x7fff); // vscroll = -1
  });
});
