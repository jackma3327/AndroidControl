import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { BOOT_MAGIC } from "./probe.js";
import { extractBootImages } from "./extract.js";
import { gzipPlugin, zipPlugin } from "./plugins.js";
import { readZipEntries } from "./unzip.js";

/** Build a zip from entries, choosing store (method 0) or deflate (method 8). */
function buildZip(entries: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const method = e.deflate ? 8 : 0;
    const stored = e.deflate ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name, "utf8");

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, stored);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + stored.length;
  }

  const cd = Buffer.concat(centrals);
  const localBlob = Buffer.concat(locals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(localBlob.length, 16);

  return Buffer.concat([localBlob, cd, eocd]);
}

describe("readZipEntries", () => {
  it("reads stored and deflated entries", () => {
    const zip = buildZip([
      { name: "a.txt", data: Buffer.from("hello stored") },
      { name: "b.txt", data: Buffer.from("hello deflated world"), deflate: true },
    ]);
    const entries = readZipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(["a.txt", "b.txt"]);
    expect(Buffer.from(entries[0]!.data).toString()).toBe("hello stored");
    expect(Buffer.from(entries[1]!.data).toString()).toBe("hello deflated world");
  });
});

describe("zipPlugin", () => {
  it("expands a zip containing a boot image so the pipeline finds it", async () => {
    const zip = buildZip([{ name: "boot.img", data: Buffer.from(BOOT_MAGIC) }]);
    const found = await extractBootImages({ name: "factory.zip", bytes: zip }, [zipPlugin]);
    expect(found.map((n) => n.name)).toEqual(["boot.img"]);
  });
});

describe("gzipPlugin", () => {
  it("gunzips a .gz boot image and strips the suffix", async () => {
    const gz = gzipSync(Buffer.from(BOOT_MAGIC));
    const children = await gzipPlugin.expand({ name: "boot.img.gz", bytes: new Uint8Array(gz) });
    expect(children[0]!.name).toBe("boot.img");
    const found = await extractBootImages({ name: "boot.img.gz", bytes: new Uint8Array(gz) }, [gzipPlugin]);
    expect(found).toHaveLength(1);
  });
});
