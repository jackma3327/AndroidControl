/**
 * Pure logic for the device farm scheduler (M7): template guardrails, param
 * substitution, device health scoring, and trigger timing. No IO, no timers —
 * main's FarmScheduler and the renderer's template editor both close over
 * these so the rules stay unit-testable and can't silently drift apart (see
 * farm.test.ts).
 */

import type { BatteryInfo, FarmJob, FarmRunStatus, FarmTrigger, StorageInfo } from "./types.js";

// --- template guardrail -----------------------------------------------------

/**
 * Keyword-level tripwire for the task categories this tool refuses to help
 * automate (crypto mining, click/like farms, bandwidth-proxy renting — see
 * docs/DEVICE_FARM_SCHEDULER.md §0.2). It cannot catch obfuscated scripts;
 * it exists to stop the obvious case from being saved by mistake, not to be
 * a complete defense.
 */
const DENY_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /xmrig|cpuminer|nheqminer|\bminerd\b|stratum\+tcp/i, reason: "疑似加密货币挖矿程序" },
  { pattern: /click[ _-]?farm|点击农场|批量点击|养号|刷单|刷量|薅羊毛/i, reason: "疑似点击农场/刷量/养号脚本" },
  { pattern: /honeygain|proxyrack|packetstream|带宽出租|ip代理出租/i, reason: "疑似带宽/IP 代理出租" },
];

export type GuardResult = { ok: true } | { ok: false; reason: string };

/** Reject a template body that matches a known-bad task category. */
export function guardTemplateBody(body: string): GuardResult {
  for (const { pattern, reason } of DENY_PATTERNS) {
    if (pattern.test(body)) return { ok: false, reason };
  }
  return { ok: true };
}

// --- template params ---------------------------------------------------------

/** Replace `{{name}}` placeholders with `params[name]`; unknown names pass through untouched. */
export function renderTemplate(body: string, params: Record<string, string>): string {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? params[name]! : match,
  );
}

// --- device health ------------------------------------------------------------

export type FarmHealth = "ok" | "warn" | "bad";

/** Coarse go/no-go signal so the scheduler skips devices too low to trust with a task. */
export function healthScore(info: { battery?: BatteryInfo; storage?: StorageInfo }): FarmHealth {
  const temp = info.battery?.temperatureC;
  if (temp !== undefined && temp > 45) return "bad";
  const level = info.battery?.level;
  if (level !== undefined && level < 15) return "warn";
  const free = info.storage?.freeBytes;
  if (free !== undefined && free < 500 * 1024 * 1024) return "warn";
  return "ok";
}

// --- trigger timing -------------------------------------------------------

/** Next run time for a trigger anchored at `from`; manual triggers never auto-fire. */
export function computeNextRunAt(trigger: FarmTrigger, from: number): number | undefined {
  if (trigger.kind !== "interval") return undefined;
  return from + Math.max(1000, trigger.everyMs);
}

/** Whether a job's schedule has come due as of `now`. */
export function isDue(job: Pick<FarmJob, "enabled" | "trigger" | "nextRunAt">, now: number): boolean {
  if (!job.enabled || job.trigger.kind !== "interval") return false;
  return job.nextRunAt !== undefined && job.nextRunAt <= now;
}

// --- run summary ------------------------------------------------------------

/** Roll per-device outcomes + skips into one run-level status. */
export function summarizeRunStatus(
  tasks: { status: string }[],
  skipped: { serial: string }[],
): FarmRunStatus {
  if (tasks.length === 0) return skipped.length > 0 ? "error" : "success";
  const ok = tasks.filter((t) => t.status === "success").length;
  if (ok === tasks.length) return "success";
  if (ok === 0) return "error";
  return "partial";
}
