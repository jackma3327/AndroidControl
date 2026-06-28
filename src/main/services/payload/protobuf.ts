/**
 * Minimal read-only protobuf wire-format reader.
 *
 * We deliberately avoid a full protobuf library (protobufjs etc.): parsing the
 * payload.bin manifest only requires walking a handful of fields, and a focused
 * wire reader is dependency-free, easy to audit, and easy to test.
 *
 * Wire format reference: https://protobuf.dev/programming-guides/encoding/
 */

export const WireType = {
  Varint: 0,
  Fixed64: 1,
  LengthDelimited: 2,
  StartGroup: 3, // deprecated, unsupported
  EndGroup: 4, // deprecated, unsupported
  Fixed32: 5,
} as const;

export interface Tag {
  field: number;
  wire: number;
}

/** Cursor-based reader over a protobuf-encoded buffer. */
export class ProtoReader {
  private pos = 0;

  constructor(
    private readonly buf: Uint8Array,
    private readonly end: number = buf.length,
  ) {}

  get done(): boolean {
    return this.pos >= this.end;
  }

  /** Read a base-128 varint as a bigint (safe for full uint64 range). */
  readVarintBig(): bigint {
    let result = 0n;
    let shift = 0n;
    while (true) {
      if (this.pos >= this.end) {
        throw new Error("protobuf: truncated varint");
      }
      const byte = this.buf[this.pos++]!;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7n;
      if (shift > 63n) {
        throw new Error("protobuf: varint exceeds 64 bits");
      }
    }
    return result;
  }

  /** Read a varint as a JS number. Safe for values < 2^53. */
  readVarint(): number {
    const v = this.readVarintBig();
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("protobuf: varint exceeds Number.MAX_SAFE_INTEGER");
    }
    return Number(v);
  }

  readTag(): Tag {
    const key = this.readVarint();
    return { field: key >>> 3, wire: key & 0x7 };
  }

  /** Read a length-delimited chunk, returning a subarray view (no copy). */
  readBytes(): Uint8Array {
    const len = this.readVarint();
    const start = this.pos;
    const stop = start + len;
    if (stop > this.end) {
      throw new Error("protobuf: length-delimited field overruns buffer");
    }
    this.pos = stop;
    return this.buf.subarray(start, stop);
  }

  readString(): string {
    return new TextDecoder("utf-8").decode(this.readBytes());
  }

  /** Return a sub-reader scoped to an embedded message. */
  readMessage(): ProtoReader {
    const bytes = this.readBytes();
    return new ProtoReader(bytes);
  }

  /** Skip a field whose value we don't care about, by wire type. */
  skip(wire: number): void {
    switch (wire) {
      case WireType.Varint:
        this.readVarintBig();
        break;
      case WireType.Fixed64:
        this.pos += 8;
        break;
      case WireType.LengthDelimited: {
        const len = this.readVarint();
        this.pos += len;
        break;
      }
      case WireType.Fixed32:
        this.pos += 4;
        break;
      default:
        throw new Error(`protobuf: unsupported wire type ${wire}`);
    }
    if (this.pos > this.end) {
      throw new Error("protobuf: skip overran buffer");
    }
  }
}
