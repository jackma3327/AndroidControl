import { describe, expect, it, vi } from "vitest";

import { BOOT_MAGIC } from "./probe.js";
import type { ExtractNode, ExtractorPlugin } from "./extract.js";
import { extractBootImages, matchesTarget } from "./extract.js";

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const PAYLOAD = [0x43, 0x72, 0x41, 0x55];

function node(name: string, magic: number[] | Uint8Array): ExtractNode {
  return { name, bytes: magic instanceof Uint8Array ? magic : Uint8Array.from(magic) };
}

describe("extractBootImages", () => {
  it("recurses zip → payload → boot/init_boot and ignores non-targets", async () => {
    const payloadPlugin: ExtractorPlugin = {
      kind: "payload",
      expand: async () => [
        node("boot.img", BOOT_MAGIC),
        node("init_boot.img", BOOT_MAGIC),
        node("system.img", [0, 1, 2, 3]),
      ],
    };
    const zipPlugin: ExtractorPlugin = {
      kind: "zip",
      expand: async () => [node("payload.bin", PAYLOAD)],
    };

    const found = await extractBootImages(node("factory.zip", ZIP), [zipPlugin, payloadPlugin]);
    expect(found.map((n) => n.name).sort()).toEqual(["boot.img", "init_boot.img"]);
  });

  it("stops at maxDepth instead of looping on self-nesting containers", async () => {
    const expand = vi.fn(async () => [node("inner.zip", ZIP)]);
    const zipPlugin: ExtractorPlugin = { kind: "zip", expand };

    const found = await extractBootImages(node("a.zip", ZIP), [zipPlugin], { maxDepth: 3 });
    expect(found).toEqual([]);
    // depth 0,1,2 expand; depth 3 hits the guard → exactly 3 expansions.
    expect(expand).toHaveBeenCalledTimes(3);
  });

  it("ignores blobs with no matching plugin", async () => {
    const found = await extractBootImages(node("mystery.bin", [9, 9, 9, 9]), []);
    expect(found).toEqual([]);
  });

  it("returns a bare boot image directly", async () => {
    const found = await extractBootImages(node("boot.img", BOOT_MAGIC), []);
    expect(found).toHaveLength(1);
  });

  it("respects custom targets", async () => {
    const found = await extractBootImages(node("init_boot.img", BOOT_MAGIC), [], { targets: ["boot"] });
    expect(found).toEqual([]); // init_boot excluded when only boot is targeted
  });
});

describe("matchesTarget", () => {
  it("matches by base name across paths and extensions", () => {
    expect(matchesTarget("out/init_boot.img", ["init_boot"])).toBe(true);
    expect(matchesTarget("boot.img", ["boot"])).toBe(true);
    expect(matchesTarget("boot-debug.img", ["boot"])).toBe(false);
  });
});
