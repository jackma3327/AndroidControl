/**
 * Concrete RootCapabilities — the real side effects the orchestrator drives,
 * assembled from FastbootService + the boot-image pipeline (download → extract
 * → verify → cache) + an adb root check.
 *
 * Honest limits (so nothing pretends to work that doesn't):
 *  - `acquireBoot` needs a firmware source for the device; BUILTIN_FIRMWARE is
 *    empty, so it throws a clear "未配置固件源" until sources are populated.
 *  - `MagiskService.patchBoot` is not automated host-side; it throws guidance to
 *    patch via the on-device Magisk app (or a future magiskboot integration).
 * The orchestrator therefore halts *before* flashing on a stock setup.
 */

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AdbClient } from "../adb/AdbClient.js";
import type { RootProfile } from "../../shared/types.js";
import type { RootCapabilities } from "./orchestrator.js";
import { FastbootService } from "./fastboot.js";
import { ContentCache } from "../boot/cache.js";
import { downloadWithResume } from "../boot/download.js";
import { extractBootImages, readFull, type ExtractNode } from "../boot/extract.js";
import { defaultPlugins } from "../boot/plugins.js";
import { bestFirmware, type FirmwareSource } from "../boot/firmwareIndex.js";
import { verifyImage } from "../boot/verify.js";

/** Firmware sources — empty until populated; keeps acquire honest. */
export const BUILTIN_FIRMWARE: FirmwareSource[] = [];

export class MagiskService {
  constructor(private readonly adb: AdbClient) {}

  async patchBoot(_serial: string, _bootImagePath: string): Promise<string> {
    void this.adb;
    throw new Error(
      "Magisk 修补尚未接入:请在设备的 Magisk App 中手动修补该 boot 镜像," +
        "再把修补结果放回流程(后续可接入 magiskboot 做主机端自动修补)。",
    );
  }
}

/** Check whether `su` grants uid 0 on the device. */
export async function verifyRoot(adb: AdbClient, serial: string): Promise<boolean> {
  const res = await adb.shell(serial, "su -c id");
  return /uid=0/.test(res.stdout);
}

export interface AcquireDeps {
  cache: ContentCache;
  /** Scratch dir for the downloaded archive. */
  workDir: string;
  plugins?: ReturnType<typeof defaultPlugins>;
  sources?: FirmwareSource[];
}

/**
 * Acquire the stock boot/init_boot image for a profile: pick a firmware source,
 * download (resumable), extract the target partition, verify the boot magic
 * (+ archive sha when known), and cache it. Returns the cached image path.
 */
export async function acquireStockBoot(profile: RootProfile, deps: AcquireDeps): Promise<string> {
  const sources = deps.sources ?? BUILTIN_FIRMWARE;
  const source = bestFirmware(
    { device: profile.device ?? "", fingerprint: profile.buildFingerprint },
    sources,
  );
  if (!source) {
    throw new Error(
      `未配置 ${profile.device ?? "该机型"} 的固件源,无法自动获取 boot 镜像;` +
        "请手动提供 stock boot/init_boot 镜像。",
    );
  }

  await fs.mkdir(deps.workDir, { recursive: true });
  const archive = path.join(deps.workDir, "firmware.bin");
  await downloadWithResume(source.url, archive);

  const head = await readHead(archive);
  const root: ExtractNode = {
    name: path.basename(source.url),
    bytes: head,
    path: archive,
    read: () => fs.readFile(archive).then((b) => new Uint8Array(b)),
  };
  const targets = [profile.bootPartition ?? "boot"];
  const found = await extractBootImages(root, deps.plugins ?? defaultPlugins(), { targets });
  const image = found[0];
  if (!image) throw new Error(`固件中未找到目标分区 ${targets.join("/")}`);

  const bytes = await readFull(image);
  const result = verifyImage(bytes, { requireBootMagic: true });
  if (!result.ok) throw new Error(`boot 镜像校验失败:${result.reason}`);

  const sha = await deps.cache.put(bytes);
  return deps.cache.path(sha);
}

/** Assemble the full capability set used by a real root run. */
export function createRootCapabilities(adb: AdbClient, cacheBaseDir: string): RootCapabilities {
  const fastboot = new FastbootService();
  const magisk = new MagiskService(adb);
  const cache = new ContentCache(cacheBaseDir);

  return {
    fastboot: {
      rebootBootloader: (s) => fastboot.rebootBootloader(s),
      unlock: (s) => fastboot.unlock(s),
      flashBoot: (s, p, img) => fastboot.flashBoot(s, p, img),
      reboot: (s) => fastboot.reboot(s),
    },
    magisk: { patchBoot: (s, img) => magisk.patchBoot(s, img) },
    images: {
      acquireBoot: (profile) =>
        acquireStockBoot(profile, {
          cache,
          workDir: path.join(os.tmpdir(), "androidcontrol-firmware"),
        }),
    },
    verifyRoot: (s) => verifyRoot(adb, s),
  };
}

async function readHead(filePath: string, n = 512): Promise<Uint8Array> {
  const fd = await fs.open(filePath, "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fd.read(buf, 0, n, 0);
    return new Uint8Array(buf.subarray(0, bytesRead));
  } finally {
    await fd.close();
  }
}
