/**
 * Real extractor plugins for the boot pipeline (10.5). Each implements the
 * `ExtractorPlugin.expand` contract from extract.ts: zip + gzip are pure (node
 * zlib), payload shells out to the bundled `payload-dumper-go` for the single
 * boot/init_boot partitions. `defaultPlugins()` is the set the runtime wires.
 *
 * zip/gzip return in-memory children (fine for moderate sizes); payload writes
 * to a temp dir and returns file-backed nodes (head + lazy read) so multi-GB
 * payloads don't sit in memory.
 */

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";

import { resolveBinary, bundledBinDir } from "../bin.js";
import type { ExtractNode, ExtractorPlugin } from "./extract.js";
import { readFull } from "./extract.js";
import { readZipEntries } from "./unzip.js";

const execFileAsync = promisify(execFile);

export const zipPlugin: ExtractorPlugin = {
  kind: "zip",
  async expand(node) {
    const full = Buffer.from(await readFull(node));
    return readZipEntries(full).map((e) => ({ name: e.name, bytes: e.data }));
  },
};

export const gzipPlugin: ExtractorPlugin = {
  kind: "gzip",
  async expand(node) {
    const out = gunzipSync(Buffer.from(await readFull(node)));
    return [{ name: stripSuffix(node.name, ".gz"), bytes: new Uint8Array(out) }];
  },
};

/**
 * Extract boot/init_boot from an Android OTA payload.bin via payload-dumper-go.
 * Requires the payload on disk (uses node.path, else spills bytes to a temp
 * file) and the bundled binary; thin IO, not unit-tested.
 */
export function payloadPlugin(): ExtractorPlugin {
  return {
    kind: "payload",
    async expand(node: ExtractNode) {
      const dumper = resolveBinary("payload-dumper-go", {
        override: process.env["ANDROIDCONTROL_PAYLOAD_DUMPER"],
        bundledDir: bundledBinDir(),
      });
      const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "androidcontrol-payload-"));
      const payloadPath = node.path ?? (await spill(node, outDir));

      await execFileAsync(dumper, ["-p", "boot,init_boot", "-o", outDir, payloadPath], {
        timeout: 600_000,
        windowsHide: true,
      });

      const children: ExtractNode[] = [];
      for (const name of ["boot.img", "init_boot.img"]) {
        const fp = path.join(outDir, name);
        const head = await readHead(fp);
        if (head) children.push(fileNode(name, fp, head));
      }
      return children;
    },
  };
}

/** The plugin set the runtime extractor uses. */
export function defaultPlugins(): ExtractorPlugin[] {
  return [zipPlugin, gzipPlugin, payloadPlugin()];
}

function fileNode(name: string, filePath: string, head: Uint8Array): ExtractNode {
  return {
    name,
    bytes: head,
    path: filePath,
    read: () => fs.readFile(filePath).then((b) => new Uint8Array(b)),
  };
}

async function spill(node: ExtractNode, dir: string): Promise<string> {
  const fp = path.join(dir, node.name);
  await fs.writeFile(fp, await readFull(node));
  return fp;
}

/** Read up to 512 bytes of a file, or null if it doesn't exist. */
async function readHead(filePath: string, n = 512): Promise<Uint8Array | null> {
  let fd: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    fd = await fs.open(filePath, "r");
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fd.read(buf, 0, n, 0);
    return new Uint8Array(buf.subarray(0, bytesRead));
  } catch {
    return null;
  } finally {
    await fd?.close();
  }
}

function stripSuffix(name: string, suffix: string): string {
  return name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}
