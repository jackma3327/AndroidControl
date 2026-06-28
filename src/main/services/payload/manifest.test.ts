import { describe, expect, it } from "vitest";

import {
  assertFullPayloadForPartition,
  inspectPayloadBuffer,
  PayloadFormatError,
} from "./index.js";
import { OpType } from "./types.js";

// --- Tiny protobuf encoder, just enough to build test manifests ----------

function varint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0 === value ? value : value; // keep as-is for small ints
  let n = BigInt(v);
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    out.push(byte);
  } while (n > 0n);
  return out;
}

function tag(field: number, wire: number): number[] {
  return varint((field << 3) | wire);
}

function lenDelim(field: number, payload: number[]): number[] {
  return [...tag(field, 2), ...varint(payload.length), ...payload];
}

function varintField(field: number, value: number): number[] {
  return [...tag(field, 0), ...varint(value)];
}

function strField(field: number, value: string): number[] {
  return lenDelim(field, [...new TextEncoder().encode(value)]);
}

function installOperation(type: number): number[] {
  return varintField(1, type); // InstallOperation.type
}

function partitionInfo(size: number): number[] {
  return varintField(1, size); // PartitionInfo.size
}

interface PartitionSpec {
  name: string;
  size?: number;
  ops: number[];
  withOldInfo?: boolean;
}

function partitionUpdate(spec: PartitionSpec): number[] {
  const body: number[] = [];
  body.push(...strField(1, spec.name)); // partition_name
  if (spec.withOldInfo) {
    body.push(...lenDelim(6, partitionInfo(spec.size ?? 0))); // old_partition_info
  }
  if (spec.size !== undefined) {
    body.push(...lenDelim(7, partitionInfo(spec.size))); // new_partition_info
  }
  for (const op of spec.ops) {
    body.push(...lenDelim(8, installOperation(op))); // operations
  }
  return body;
}

interface ManifestSpec {
  blockSize?: number;
  partialUpdate?: boolean;
  partitions: PartitionSpec[];
  legacyOps?: number[]; // top-level install_operations (deprecated)
}

function encodeManifest(spec: ManifestSpec): number[] {
  const out: number[] = [];
  for (const op of spec.legacyOps ?? []) {
    out.push(...lenDelim(1, installOperation(op))); // install_operations (field 1)
  }
  if (spec.blockSize !== undefined) {
    out.push(...varintField(3, spec.blockSize)); // block_size
  }
  for (const p of spec.partitions) {
    out.push(...lenDelim(13, partitionUpdate(p))); // partitions (field 13)
  }
  if (spec.partialUpdate) {
    out.push(...varintField(15, 1)); // partial_update
  }
  return out;
}

function buildPayload(spec: ManifestSpec, opts?: { version?: number }): Uint8Array {
  const manifest = encodeManifest(spec);
  const header = new Uint8Array(24);
  const view = new DataView(header.buffer);
  header.set(new TextEncoder().encode("CrAU"), 0); // magic
  view.setBigUint64(4, BigInt(opts?.version ?? 2), false); // version (BE)
  view.setBigUint64(12, BigInt(manifest.length), false); // manifest_size (BE)
  view.setUint32(20, 256, false); // metadata_signature_size (BE)
  // Append a bit of fake signature + "data" to prove we never read past manifest.
  const trailer = new Uint8Array(256 + 1024).fill(0xaa);
  return new Uint8Array([...header, ...manifest, ...trailer]);
}

// --- Tests ---------------------------------------------------------------

describe("payload manifest parser", () => {
  it("classifies a full payload and lists partitions", () => {
    const payload = buildPayload({
      blockSize: 4096,
      partitions: [
        { name: "boot", size: 67108864, ops: [OpType.REPLACE_XZ] },
        {
          name: "init_boot",
          size: 8388608,
          ops: [OpType.REPLACE, OpType.ZERO],
        },
        { name: "vbmeta", size: 8192, ops: [OpType.REPLACE] },
      ],
    });

    const m = inspectPayloadBuffer(payload);

    expect(m.version).toBe(2);
    expect(m.blockSize).toBe(4096);
    expect(m.partialUpdate).toBe(false);
    expect(m.legacyMonolithic).toBe(false);
    expect(m.type).toBe("full");
    expect(m.partitions.map((p) => p.name)).toEqual([
      "boot",
      "init_boot",
      "vbmeta",
    ]);

    const boot = m.partitions.find((p) => p.name === "boot")!;
    expect(boot.sizeBytes).toBe(67108864);
    expect(boot.operationCount).toBe(1);
    expect(boot.opTypes).toEqual(["REPLACE_XZ"]);
    expect(boot.incremental).toBe(false);

    const initBoot = m.partitions.find((p) => p.name === "init_boot")!;
    expect(initBoot.opTypes).toEqual(["REPLACE", "ZERO"]);
  });

  it("flags a partition incremental when it uses a source-based op", () => {
    const payload = buildPayload({
      partitions: [
        { name: "boot", size: 100, ops: [OpType.REPLACE] },
        { name: "system", size: 999, ops: [OpType.SOURCE_BSDIFF] },
      ],
    });

    const m = inspectPayloadBuffer(payload);
    expect(m.type).toBe("incremental");
    expect(m.partitions.find((p) => p.name === "boot")!.incremental).toBe(false);
    expect(m.partitions.find((p) => p.name === "system")!.incremental).toBe(
      true,
    );
  });

  it("flags incremental via old_partition_info even without a source op", () => {
    const payload = buildPayload({
      partitions: [
        { name: "boot", size: 100, ops: [OpType.REPLACE], withOldInfo: true },
      ],
    });
    const m = inspectPayloadBuffer(payload);
    expect(m.partitions[0]!.incremental).toBe(true);
    expect(m.type).toBe("incremental");
  });

  it("reads the partial_update flag", () => {
    const payload = buildPayload({
      partialUpdate: true,
      partitions: [{ name: "boot", size: 100, ops: [OpType.REPLACE] }],
    });
    expect(inspectPayloadBuffer(payload).partialUpdate).toBe(true);
  });

  it("detects the legacy monolithic layout", () => {
    const payload = buildPayload({
      legacyOps: [OpType.REPLACE],
      partitions: [],
    });
    expect(inspectPayloadBuffer(payload).legacyMonolithic).toBe(true);
  });

  it("rejects a file with a bad magic", () => {
    const bad = buildPayload({
      partitions: [{ name: "boot", size: 1, ops: [OpType.REPLACE] }],
    });
    bad[0] = 0x00; // corrupt magic
    expect(() => inspectPayloadBuffer(bad)).toThrow(PayloadFormatError);
  });

  it("rejects unsupported versions", () => {
    const v1 = buildPayload(
      { partitions: [{ name: "boot", size: 1, ops: [OpType.REPLACE] }] },
      { version: 1 },
    );
    expect(() => inspectPayloadBuffer(v1)).toThrow(/version/);
  });
});

describe("assertFullPayloadForPartition", () => {
  const full = () =>
    inspectPayloadBuffer(
      buildPayload({
        partitions: [
          { name: "boot", size: 100, ops: [OpType.REPLACE_XZ] },
          { name: "system", size: 999, ops: [OpType.SOURCE_COPY] },
        ],
      }),
    );

  it("passes for a full partition", () => {
    expect(() => assertFullPayloadForPartition(full(), "boot")).not.toThrow();
  });

  it("throws for an incremental partition", () => {
    expect(() => assertFullPayloadForPartition(full(), "system")).toThrow(
      /incremental/,
    );
  });

  it("throws with available names when partition is missing", () => {
    expect(() => assertFullPayloadForPartition(full(), "init_boot")).toThrow(
      /Available: boot, system/,
    );
  });
});
