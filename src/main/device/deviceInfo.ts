/**
 * Collects rich device info in a single batched shell round-trip, then parses
 * the sections. Batching matters for group control: N devices means N adb
 * round-trips, so we minimize per-device.
 */

import type { AdbClient } from "../adb/AdbClient.js";
import type {
  BatteryInfo,
  DeviceInfo,
  MemoryInfo,
  ScreenInfo,
  StorageInfo,
} from "../../shared/types.js";

const SEP = "===ANDROIDCONTROL_SECTION===";

/** Sections requested in one shell invocation, in order. */
const SECTIONS = ["getprop", "battery", "df", "mem", "wmsize", "wmdensity"] as const;
type Section = (typeof SECTIONS)[number];

const COMMAND = [
  "getprop",
  `echo ${SEP}`,
  "dumpsys battery",
  `echo ${SEP}`,
  "df /data",
  `echo ${SEP}`,
  "cat /proc/meminfo",
  `echo ${SEP}`,
  "wm size",
  `echo ${SEP}`,
  "wm density",
].join("; ");

export async function collectDeviceInfo(
  adb: AdbClient,
  serial: string,
): Promise<DeviceInfo> {
  const res = await adb.shell(serial, COMMAND, 15_000);
  const chunks = res.stdout.split(SEP);
  const get = (s: Section): string => {
    const idx = SECTIONS.indexOf(s);
    return chunks[idx]?.trim() ?? "";
  };

  const props = parseGetprop(get("getprop"));
  const prop = (k: string): string | undefined => props.get(k);

  const sdkRaw = prop("ro.build.version.sdk");
  const locked = prop("ro.boot.flash.locked");

  return {
    serial,
    brand: prop("ro.product.brand"),
    manufacturer: prop("ro.product.manufacturer"),
    model: prop("ro.product.model"),
    device: prop("ro.product.device"),
    androidVersion: prop("ro.build.version.release"),
    sdk: sdkRaw ? Number(sdkRaw) : undefined,
    buildFingerprint: prop("ro.build.fingerprint"),
    securityPatch: prop("ro.build.version.security_patch"),
    abi: prop("ro.product.cpu.abi"),
    bootloaderLocked: locked === undefined ? undefined : locked === "1",
    verifiedBootState: prop("ro.boot.verifiedbootstate"),
    battery: parseBattery(get("battery")),
    storage: parseDf(get("df")),
    memory: parseMeminfo(get("mem")),
    screen: parseScreen(get("wmsize"), get("wmdensity")),
  };
}

/** Parse `getprop` output lines of the form `[key]: [value]`. */
export function parseGetprop(text: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /^\[([^\]]+)\]:\s*\[([^\]]*)\]/;
  for (const line of text.split(/\r?\n/)) {
    const m = re.exec(line);
    if (m && m[1] !== undefined) map.set(m[1], m[2] ?? "");
  }
  return map;
}

const BATTERY_STATUS: Record<string, string> = {
  "1": "unknown",
  "2": "charging",
  "3": "discharging",
  "4": "not charging",
  "5": "full",
};
const BATTERY_HEALTH: Record<string, string> = {
  "2": "good",
  "3": "overheat",
  "4": "dead",
  "5": "over voltage",
  "7": "cold",
};

export function parseBattery(text: string): BatteryInfo {
  const fields = parseColonFields(text);
  const temp = fields.get("temperature");
  return {
    level: numOrUndef(fields.get("level")),
    status: mapCode(fields.get("status"), BATTERY_STATUS),
    health: mapCode(fields.get("health"), BATTERY_HEALTH),
    temperatureC: temp !== undefined ? Number(temp) / 10 : undefined,
  };
}

/** Parse `df /data` (toybox: 1K-blocks). Second line holds the data row. */
export function parseDf(text: string): StorageInfo {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const dataLine = lines.find((l, i) => i > 0 && /\d/.test(l));
  if (!dataLine) return {};
  // Filesystem 1K-blocks Used Available Use% Mounted
  const cols = dataLine.trim().split(/\s+/);
  // Columns may shift if Filesystem name has spaces; read from the right.
  const n = cols.length;
  const total = numOrUndef(cols[n - 5]);
  const used = numOrUndef(cols[n - 4]);
  const avail = numOrUndef(cols[n - 3]);
  const k = 1024;
  return {
    totalBytes: total !== undefined ? total * k : undefined,
    usedBytes: used !== undefined ? used * k : undefined,
    freeBytes: avail !== undefined ? avail * k : undefined,
  };
}

export function parseMeminfo(text: string): MemoryInfo {
  const fields = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\w+):\s+(\d+)\s*kB/.exec(line.trim());
    if (m && m[1]) fields.set(m[1], Number(m[2]));
  }
  return {
    totalKb: fields.get("MemTotal"),
    availableKb: fields.get("MemAvailable"),
  };
}

export function parseScreen(sizeText: string, densityText: string): ScreenInfo {
  const size = /(\d+)x(\d+)/.exec(sizeText);
  const density = /(\d+)/.exec(densityText.replace(/.*density:?/i, ""));
  return {
    width: size ? Number(size[1]) : undefined,
    height: size ? Number(size[2]) : undefined,
    density: density ? Number(density[1]) : undefined,
  };
}

// --- helpers ---

function parseColonFields(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx > 0) map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  return map;
}

function numOrUndef(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function mapCode(
  code: string | undefined,
  table: Record<string, string>,
): string | undefined {
  if (code === undefined) return undefined;
  return table[code] ?? code;
}
