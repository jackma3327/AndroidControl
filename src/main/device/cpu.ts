/**
 * Reads per-core CPU frequency state from sysfs cpufreq in one shell round-trip.
 * Each core emits a pipe-delimited line; the parser is pure and unit-tested.
 * Frequencies are reported by the kernel in kHz.
 */

import type { AdbClient } from "../adb/AdbClient.js";
import type { CpuCore, CpuInfo } from "../../shared/types.js";

/**
 * For every core's cpufreq dir, print `core|cur|gov|min|max|avail`. The glob
 * matches only real cores (cpuidle and the top-level cpufreq dir have no nested
 * cpufreq); the parser still guards that the core index is numeric.
 */
const COMMAND =
  'for c in /sys/devices/system/cpu/cpu*/cpufreq; do ' +
  'd=${c%/cpufreq}; n=${d##*cpu}; ' +
  'printf "%s|%s|%s|%s|%s|%s\\n" "$n" ' +
  '"$(cat $c/scaling_cur_freq 2>/dev/null)" ' +
  '"$(cat $c/scaling_governor 2>/dev/null)" ' +
  '"$(cat $c/cpuinfo_min_freq 2>/dev/null)" ' +
  '"$(cat $c/cpuinfo_max_freq 2>/dev/null)" ' +
  '"$(cat $c/scaling_available_frequencies 2>/dev/null)"; ' +
  'done';

export async function collectCpuInfo(adb: AdbClient, serial: string): Promise<CpuInfo> {
  const res = await adb.shell(serial, COMMAND, 8_000);
  return parseCpuInfo(res.stdout);
}

/** Parse the per-core `core|cur|gov|min|max|avail` lines. Pure. */
export function parseCpuInfo(text: string): CpuInfo {
  const cores: CpuCore[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes("|")) continue;
    const [n, cur, gov, min, max, avail] = trimmed.split("|");
    const core = Number(n);
    if (!Number.isInteger(core) || core < 0) continue;
    const available = (avail ?? "")
      .trim()
      .split(/\s+/)
      .map((s) => Number(s))
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);
    cores.push({
      core,
      curKhz: num(cur),
      governor: gov?.trim() || undefined,
      minKhz: num(min),
      maxKhz: num(max),
      availableKhz: available.length ? available : undefined,
    });
  }
  cores.sort((a, b) => a.core - b.core);
  return { cores };
}

function num(s?: string): number | undefined {
  const v = Number((s ?? "").trim());
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
