/**
 * Renderer-side H.264/H.265 player: feeds scrcpy video packets into the
 * browser's WebCodecs VideoDecoder and paints frames onto a canvas.
 *
 * scrcpy sends an Annex-B byte stream. We configure the decoder from the SPS
 * found in the config packet, then prepend the config NALs to each keyframe so
 * the decoder can recover after seeks/packet loss.
 */

import type { ScrcpyVideoPacket } from "../../shared/types.js";

export class ScrcpyPlayer {
  private decoder: VideoDecoder | null = null;
  private decoderCodec = "";
  private config: Uint8Array | null = null;
  private codec = "avc1.42e01e"; // fallback baseline profile
  private readonly ctx: CanvasRenderingContext2D;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2d context unavailable");
    this.ctx = ctx;
  }

  static isSupported(): boolean {
    return typeof VideoDecoder !== "undefined";
  }

  push(packet: ScrcpyVideoPacket): void {
    if (packet.type === "config") {
      this.config = packet.data;
      const cs = avcCodecString(packet.data);
      if (cs) this.codec = cs;
      this.ensureDecoder();
      return;
    }

    this.ensureDecoder();
    if (!this.decoder) return;

    let data: Uint8Array = packet.data;
    if (packet.keyframe && this.config) {
      data = concat(this.config, packet.data);
    }

    try {
      this.decoder.decode(
        new EncodedVideoChunk({
          type: packet.keyframe ? "key" : "delta",
          timestamp: packet.ptsMicros,
          data,
        }),
      );
    } catch (err) {
      console.error("scrcpy decode error", err);
    }
  }

  close(): void {
    try {
      if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    } catch {
      // ignore
    }
    this.decoder = null;
  }

  private ensureDecoder(): void {
    if (this.decoder && this.decoder.state !== "closed" && this.decoderCodec === this.codec) {
      return;
    }
    this.close();
    const decoder = new VideoDecoder({
      output: (frame) => this.render(frame),
      error: (err) => console.error("scrcpy decoder error", err),
    });
    decoder.configure({ codec: this.codec, optimizeForLatency: true });
    this.decoder = decoder;
    this.decoderCodec = this.codec;
  }

  private render(frame: VideoFrame): void {
    if (this.canvas.width !== frame.displayWidth) this.canvas.width = frame.displayWidth;
    if (this.canvas.height !== frame.displayHeight) this.canvas.height = frame.displayHeight;
    this.ctx.drawImage(frame, 0, 0);
    frame.close();
  }
}

/** Derive avc1.PPCCLL from an Annex-B config buffer by reading the SPS NAL. */
function avcCodecString(data: Uint8Array): string | null {
  let i = 0;
  while (i + 4 < data.length) {
    const isShort = data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1;
    const isLong =
      data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1;
    if (isShort || isLong) {
      const scLen = isShort ? 3 : 4;
      const nalType = data[i + scLen]! & 0x1f;
      if (nalType === 7 && i + scLen + 3 < data.length) {
        const p = i + scLen + 1;
        return (
          "avc1." +
          hex2(data[p]!) +
          hex2(data[p + 1]!) +
          hex2(data[p + 2]!)
        );
      }
      i += scLen;
    } else {
      i++;
    }
  }
  return null;
}

function hex2(n: number): string {
  return (n & 0xff).toString(16).padStart(2, "0");
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
