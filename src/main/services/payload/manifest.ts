/**
 * Parser for the Android A/B OTA payload.bin manifest.
 *
 * Goal of this module: cheaply determine whether a payload is FULL or
 * INCREMENTAL and list the partitions it contains — WITHOUT reading the
 * multi-GB data blobs. Only the fixed header and the manifest protobuf
 * (a few KB–MB) are read.
 *
 * File layout (integers are big-endian):
 *   magic                     4 bytes  ASCII "CrAU"
 *   version                   8 bytes  uint64  (expected 2)
 *   manifest_size             8 bytes  uint64
 *   metadata_signature_size   4 bytes  uint32  (present when version >= 2)
 *   manifest                  manifest_size bytes  (DeltaArchiveManifest protobuf)
 *   metadata_signature        metadata_signature_size bytes
 *   ... data blobs ...
 */

import { ProtoReader, WireType } from "./protobuf.js";
import {
  OP_TYPE_NAMES,
  PayloadFormatError,
  SOURCE_OP_TYPES,
  type PartitionSummary,
  type PayloadManifest,
} from "./types.js";

export const PAYLOAD_MAGIC = "CrAU";
const DEFAULT_BLOCK_SIZE = 4096;

/** Size of the fixed header for a version >= 2 payload. */
export const HEADER_SIZE = 4 + 8 + 8 + 4;

export interface PayloadHeader {
  version: number;
  manifestSize: number;
  metadataSignatureSize: number;
  /** Absolute file offset where the manifest protobuf begins. */
  manifestOffset: number;
}

/**
 * Parse the fixed payload header from its leading bytes.
 * `buf` must contain at least HEADER_SIZE bytes.
 */
export function parseHeader(buf: Uint8Array): PayloadHeader {
  if (buf.length < HEADER_SIZE) {
    throw new PayloadFormatError(
      `file too small to be a payload (need >= ${HEADER_SIZE} bytes for header)`,
    );
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const magic = new TextDecoder("ascii").decode(buf.subarray(0, 4));
  if (magic !== PAYLOAD_MAGIC) {
    throw new PayloadFormatError(
      `bad magic: expected "${PAYLOAD_MAGIC}", got "${magic}" — not an A/B OTA payload`,
    );
  }

  const version = bigToSafeNumber(view.getBigUint64(4, false), "version");
  if (version < 2) {
    throw new PayloadFormatError(
      `unsupported payload version ${version} (only version >= 2 is supported)`,
    );
  }

  const manifestSize = bigToSafeNumber(
    view.getBigUint64(12, false),
    "manifest_size",
  );
  const metadataSignatureSize = view.getUint32(20, false);

  return {
    version,
    manifestSize,
    metadataSignatureSize,
    manifestOffset: HEADER_SIZE,
  };
}

/**
 * Decode the DeltaArchiveManifest protobuf into a high-level summary.
 * `manifestBytes` must be exactly the `manifest_size` bytes from the file.
 */
export function parseManifest(
  manifestBytes: Uint8Array,
  version: number,
): PayloadManifest {
  const reader = new ProtoReader(manifestBytes);

  let blockSize = DEFAULT_BLOCK_SIZE;
  let partialUpdate = false;
  let legacyMonolithic = false;
  const partitions: PartitionSummary[] = [];

  while (!reader.done) {
    const { field, wire } = reader.readTag();
    switch (field) {
      case 1: // install_operations (deprecated monolithic layout)
      case 2: // kernel_install_operations (deprecated)
        legacyMonolithic = true;
        reader.skip(wire);
        break;
      case 3: // block_size (uint32)
        blockSize = reader.readVarint();
        break;
      case 8: // old_rootfs_info (deprecated monolithic layout)
      case 9: // new_rootfs_info (deprecated)
        legacyMonolithic = true;
        reader.skip(wire);
        break;
      case 13: // partitions (repeated PartitionUpdate)
        partitions.push(parsePartitionUpdate(reader.readMessage()));
        break;
      case 15: // partial_update (bool)
        partialUpdate = reader.readVarint() !== 0;
        break;
      default:
        reader.skip(wire);
        break;
    }
  }

  const type: "full" | "incremental" = partitions.some((p) => p.incremental)
    ? "incremental"
    : "full";

  return {
    version,
    blockSize,
    partialUpdate,
    type,
    partitions,
    legacyMonolithic,
  };
}

function parsePartitionUpdate(reader: ProtoReader): PartitionSummary {
  let name = "";
  let sizeBytes: number | undefined;
  let operationCount = 0;
  let hasOldPartitionInfo = false;
  const opTypeValues = new Set<number>();

  while (!reader.done) {
    const { field, wire } = reader.readTag();
    switch (field) {
      case 1: // partition_name (string)
        name = reader.readString();
        break;
      case 6: // old_partition_info (PartitionInfo) — presence => has a source image
        hasOldPartitionInfo = true;
        reader.skip(wire);
        break;
      case 7: // new_partition_info (PartitionInfo)
        sizeBytes = parsePartitionInfoSize(reader.readMessage());
        break;
      case 8: // operations (repeated InstallOperation)
        operationCount++;
        opTypeValues.add(parseOperationType(reader.readMessage()));
        break;
      default:
        reader.skip(wire);
        break;
    }
  }

  const hasSourceOp = [...opTypeValues].some((t) => SOURCE_OP_TYPES.has(t));
  const incremental = hasSourceOp || hasOldPartitionInfo;

  return {
    name,
    sizeBytes,
    operationCount,
    opTypes: [...opTypeValues]
      .sort((a, b) => a - b)
      .map((t) => OP_TYPE_NAMES[t] ?? `UNKNOWN_${t}`),
    incremental,
  };
}

/** Extract InstallOperation.type (field 1, enum varint). Defaults to REPLACE (0). */
function parseOperationType(reader: ProtoReader): number {
  let type = 0;
  while (!reader.done) {
    const { field, wire } = reader.readTag();
    if (field === 1 && wire === WireType.Varint) {
      type = reader.readVarint();
    } else {
      reader.skip(wire);
    }
  }
  return type;
}

/** Extract PartitionInfo.size (field 1, uint64). */
function parsePartitionInfoSize(reader: ProtoReader): number | undefined {
  let size: number | undefined;
  while (!reader.done) {
    const { field, wire } = reader.readTag();
    if (field === 1 && wire === WireType.Varint) {
      size = reader.readVarint();
    } else {
      reader.skip(wire);
    }
  }
  return size;
}

function bigToSafeNumber(value: bigint, label: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new PayloadFormatError(`${label} too large to represent: ${value}`);
  }
  return Number(value);
}
