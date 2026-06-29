/**
 * Recursive extractor pipeline (10.5 step 1). Firmware ships as nested
 * containers — a factory zip holds an image zip holds payload.bin holds boot —
 * so we probe each node, hand it to the plugin that understands that container
 * to expand into children, and recurse until we surface the target boot images
 * (boot / init_boot). A depth guard stops a malicious or pathological nesting
 * (zip bomb) from looping forever.
 *
 * The pipeline is pure orchestration over an injected plugin set, so it's tested
 * with in-memory fakes; real plugins (zip via yauzl, payload via
 * payload-dumper-go, lz4 …) implement the same `expand` contract and do the IO.
 */

import type { ContainerKind } from "./probe.js";
import { detectContainer } from "./probe.js";

/**
 * A blob flowing through the pipeline. `bytes` is the head — enough to probe
 * the container kind. For large file-backed blobs, `path`/`read` provide the
 * full content lazily so plugins don't have to hold gigabytes in memory; for
 * small in-memory blobs (and tests), `bytes` is the whole thing and `read` is
 * omitted.
 */
export interface ExtractNode {
  /** Logical name/path, e.g. "image-oriole.zip" or "boot.img". */
  name: string;
  bytes: Uint8Array;
  /** Backing file path, when the blob lives on disk. */
  path?: string;
  /** Lazily read the full content; falls back to `bytes` when absent. */
  read?: () => Promise<Uint8Array>;
}

/** Read a node's full content (lazy `read` if present, else the head `bytes`). */
export function readFull(node: ExtractNode): Promise<Uint8Array> {
  return node.read ? node.read() : Promise.resolve(node.bytes);
}

export interface ExtractorPlugin {
  /** The container kind this plugin can expand. */
  kind: ContainerKind;
  /** Expand a container node into its immediate children. */
  expand(node: ExtractNode): Promise<ExtractNode[]>;
}

export interface ExtractOptions {
  /** Partition base names to surface as results. */
  targets?: string[];
  /** Max container nesting before giving up. */
  maxDepth?: number;
}

const DEFAULT_TARGETS = ["boot", "init_boot"];
const DEFAULT_MAX_DEPTH = 8;

/**
 * Walk the container tree and return the boot images whose name matches a
 * target. Non-target boot images are still returned (a recipe may want either);
 * matching is by base name so "init_boot.img" matches target "init_boot".
 */
export async function extractBootImages(
  root: ExtractNode,
  plugins: ExtractorPlugin[],
  opts: ExtractOptions = {},
): Promise<ExtractNode[]> {
  const targets = opts.targets ?? DEFAULT_TARGETS;
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const byKind = new Map(plugins.map((p) => [p.kind, p]));
  const found: ExtractNode[] = [];

  const visit = async (node: ExtractNode, depth: number): Promise<void> => {
    const kind = detectContainer(node.bytes);

    if (kind === "bootimg") {
      if (matchesTarget(node.name, targets)) found.push(node);
      return;
    }
    if (depth >= maxDepth) return; // nesting guard

    const plugin = byKind.get(kind);
    if (!plugin) return; // unknown / unsupported leaf — ignore

    for (const child of await plugin.expand(node)) {
      await visit(child, depth + 1);
    }
  };

  await visit(root, 0);
  return found;
}

/** True when a file name's base (sans extension) equals a target partition. */
export function matchesTarget(name: string, targets: string[]): boolean {
  const base = baseName(name).toLowerCase();
  return targets.some((t) => base === t.toLowerCase());
}

function baseName(name: string): string {
  const file = name.split(/[\\/]/).pop() ?? name;
  const dot = file.indexOf(".");
  return dot > 0 ? file.slice(0, dot) : file;
}
