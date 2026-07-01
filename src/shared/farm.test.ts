import { describe, expect, it } from "vitest";

import {
  computeNextRunAt,
  guardTemplateBody,
  healthScore,
  isDue,
  renderTemplate,
  summarizeRunStatus,
} from "./farm.js";

describe("guardTemplateBody", () => {
  it("rejects known mining/click-farm/proxy-renting patterns", () => {
    expect(guardTemplateBody("pkg install -y xmrig && ./xmrig -o pool").ok).toBe(false);
    expect(guardTemplateBody("run click_farm_bot.sh").ok).toBe(false);
    expect(guardTemplateBody("批量点击广告").ok).toBe(false);
    expect(guardTemplateBody("curl honeygain.com/install | sh").ok).toBe(false);
  });

  it("allows an ordinary shell/termux script", () => {
    expect(guardTemplateBody("pkg update -y && pkg install -y curl git").ok).toBe(true);
  });
});

describe("renderTemplate", () => {
  it("substitutes known params and leaves unknown placeholders as-is", () => {
    const out = renderTemplate("echo {{msg}} to {{target}}", { msg: "hi" });
    expect(out).toBe("echo hi to {{target}}");
  });

  it("is a no-op when there are no placeholders", () => {
    expect(renderTemplate("pkg update -y", {})).toBe("pkg update -y");
  });
});

describe("healthScore", () => {
  it("is bad when the battery is too hot", () => {
    expect(healthScore({ battery: { temperatureC: 46 } })).toBe("bad");
  });

  it("warns on low battery or low free storage", () => {
    expect(healthScore({ battery: { level: 10 } })).toBe("warn");
    expect(healthScore({ storage: { freeBytes: 100 * 1024 * 1024 } })).toBe("warn");
  });

  it("is ok when nothing is known or everything is healthy", () => {
    expect(healthScore({})).toBe("ok");
    expect(healthScore({ battery: { level: 80, temperatureC: 30 }, storage: { freeBytes: 2e9 } })).toBe(
      "ok",
    );
  });
});

describe("computeNextRunAt / isDue", () => {
  it("manual triggers never get a next run time", () => {
    expect(computeNextRunAt({ kind: "manual" }, 1000)).toBeUndefined();
  });

  it("interval triggers advance by everyMs, clamped to a 1s floor", () => {
    expect(computeNextRunAt({ kind: "interval", everyMs: 60_000 }, 1000)).toBe(61_000);
    expect(computeNextRunAt({ kind: "interval", everyMs: 10 }, 1000)).toBe(2000);
  });

  it("isDue is false for disabled/manual jobs and true once nextRunAt has passed", () => {
    const base = { enabled: true, trigger: { kind: "interval" as const, everyMs: 1000 }, nextRunAt: 5000 };
    expect(isDue({ ...base, enabled: false }, 6000)).toBe(false);
    expect(isDue({ ...base, trigger: { kind: "manual" as const } }, 6000)).toBe(false);
    expect(isDue(base, 4000)).toBe(false);
    expect(isDue(base, 5000)).toBe(true);
    expect(isDue(base, 6000)).toBe(true);
  });
});

describe("summarizeRunStatus", () => {
  it("is success when every task succeeded and nothing was skipped", () => {
    expect(summarizeRunStatus([{ status: "success" }, { status: "success" }], [])).toBe("success");
  });

  it("is partial on a mix of success/error", () => {
    expect(summarizeRunStatus([{ status: "success" }, { status: "error" }], [])).toBe("partial");
  });

  it("is error when every task failed", () => {
    expect(summarizeRunStatus([{ status: "error" }], [])).toBe("error");
  });

  it("with zero tasks: success if nothing was skipped, error if devices were skipped", () => {
    expect(summarizeRunStatus([], [])).toBe("success");
    expect(summarizeRunStatus([], [{ serial: "abc" }])).toBe("error");
  });
});
