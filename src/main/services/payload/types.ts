/**
 * Types for the Android A/B OTA payload.bin manifest.
 *
 * Mirrors the relevant subset of update_metadata.proto from AOSP/update_engine:
 * https://android.googlesource.com/platform/system/update_engine/+/refs/heads/main/update_metadata.proto
 */

/** InstallOperation.Type enum values (update_metadata.proto). */
export const OpType = {
  REPLACE: 0,
  REPLACE_BZ: 1,
  MOVE: 2, // deprecated, source-based
  BSDIFF: 3, // deprecated, source-based
  SOURCE_COPY: 4,
  SOURCE_BSDIFF: 5,
  ZERO: 6,
  DISCARD: 7,
  REPLACE_XZ: 8,
  PUFFDIFF: 9,
  BROTLI_BSDIFF: 10,
  ZUCCHINI: 11,
  LZ4DIFF_BSDIFF: 12,
  LZ4DIFF_PUFFDIFF: 13,
} as const;

export type OpTypeValue = (typeof OpType)[keyof typeof OpType];

/** Human-readable names keyed by enum value, for diagnostics/UI. */
export const OP_TYPE_NAMES: Record<number, string> = Object.fromEntries(
  Object.entries(OpType).map(([name, value]) => [value, name]),
);

/**
 * Operation types that consume data from a *source* (previous) partition.
 * Their presence means the partition cannot be reconstructed standalone —
 * i.e. the payload is incremental for that partition.
 */
export const SOURCE_OP_TYPES: ReadonlySet<number> = new Set<number>([
  OpType.MOVE,
  OpType.BSDIFF,
  OpType.SOURCE_COPY,
  OpType.SOURCE_BSDIFF,
  OpType.PUFFDIFF,
  OpType.BROTLI_BSDIFF,
  OpType.ZUCCHINI,
  OpType.LZ4DIFF_BSDIFF,
  OpType.LZ4DIFF_PUFFDIFF,
]);

export interface PartitionSummary {
  /** Partition name, e.g. "boot", "init_boot", "vbmeta", "system". */
  name: string;
  /** Uncompressed target size in bytes (from new_partition_info.size), if present. */
  sizeBytes?: number;
  /** Number of install operations for this partition. */
  operationCount: number;
  /** Distinct operation type values seen, as readable names. */
  opTypes: string[];
  /**
   * True if this partition relies on a source partition (any source-based op,
   * or an old_partition_info present) and therefore needs the prior image.
   */
  incremental: boolean;
}

export interface PayloadManifest {
  /** Payload format version from the file header (expected: 2). */
  version: number;
  /** Block size in bytes (manifest.block_size, default 4096). */
  blockSize: number;
  /** manifest.partial_update flag — true for partial OTAs (a subset of partitions). */
  partialUpdate: boolean;
  /**
   * Overall classification: "full" if every partition is fully reconstructable
   * standalone, otherwise "incremental".
   */
  type: "full" | "incremental";
  /** Per-partition breakdown. */
  partitions: PartitionSummary[];
  /**
   * True when the manifest uses the deprecated monolithic layout
   * (top-level install_operations / *_rootfs_info) instead of `partitions`.
   * We can't enumerate partitions in that legacy case.
   */
  legacyMonolithic: boolean;
}

/** Raised when the file is not a recognizable Brillo update payload. */
export class PayloadFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayloadFormatError";
  }
}
