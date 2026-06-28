/**
 * DeviceProfiler: gathers the root-relevant facts the wizard branches on
 * (bootloader lock, A/B slot, init_boot vs boot partition) before any
 * destructive step. Parsing is pure (buildRootProfile) and unit-tested;
 * collectRootProfile owns the adb round-trips.
 */

import type { AdbClient } from "../adb/AdbClient.js";
import type { RootProfile } from "../../shared/types.js";
import { parseGetprop } from "../device/deviceInfo.js";

const SEP = "===ANDROIDCONTROL_ROOT_SECTION===";

/**
 * Build a profile from raw getprop text + whether an init_boot partition
 * exists. Pure so the partition-selection logic is testable without a device.
 */
export function buildRootProfile(
  serial: string,
  getpropText: string,
  hasInitBoot: boolean,
): RootProfile {
  const props = parseGetprop(getpropText);
  const prop = (k: string): string | undefined => props.get(k) || undefined;

  const sdkRaw = prop("ro.build.version.sdk");
  const locked = prop("ro.boot.flash.locked");
  const slot = prop("ro.boot.slot_suffix");

  return {
    serial,
    brand: prop("ro.product.brand"),
    manufacturer: prop("ro.product.manufacturer"),
    device: prop("ro.product.device"),
    model: prop("ro.product.model"),
    androidVersion: prop("ro.build.version.release"),
    sdk: sdkRaw ? Number(sdkRaw) : undefined,
    buildFingerprint: prop("ro.build.fingerprint"),
    bootloaderLocked: locked === undefined ? undefined : locked === "1",
    slotSuffix: slot || undefined,
    hasInitBoot,
    // GKI devices (Android 13+) keep the ramdisk in init_boot; older ones in boot.
    bootPartition: hasInitBoot ? "init_boot" : "boot",
  };
}

/** Read getprop + probe for an init_boot partition in one device session. */
export async function collectRootProfile(
  adb: AdbClient,
  serial: string,
): Promise<RootProfile> {
  // Probe init_boot via the stable by-name symlink dir; print a sentinel so the
  // parse is robust regardless of shell error text.
  const command = [
    "getprop",
    `echo ${SEP}`,
    "ls /dev/block/by-name/ 2>/dev/null | grep -qi '^init_boot' && echo INIT_BOOT_YES || echo INIT_BOOT_NO",
  ].join("; ");

  const res = await adb.shell(serial, command, 15_000);
  const [getpropText = "", probe = ""] = res.stdout.split(SEP);
  const hasInitBoot = /INIT_BOOT_YES/.test(probe);
  return buildRootProfile(serial, getpropText, hasInitBoot);
}
