import { describe, expect, it } from "vitest";

import type { TermuxDeploySpec, TermuxRunSpec } from "../../shared/types.js";
import {
  DEFAULT_PACKAGE,
  DEFAULT_RUN_WAIT_SEC,
  REMOTE_SCRIPT,
  buildPlan,
  buildRunPlan,
  injectLine,
  launchCommand,
  normalizeScript,
  termuxPackage,
  toInputText,
} from "./termux.js";

function spec(over: Partial<TermuxDeploySpec> = {}): TermuxDeploySpec {
  return { serial: "abc", apkPath: "/tmp/termux.apk", script: "echo hi", ...over };
}

describe("termuxPackage", () => {
  it("defaults to com.termux and trims overrides", () => {
    expect(termuxPackage(spec())).toBe(DEFAULT_PACKAGE);
    expect(termuxPackage(spec({ packageName: "  com.termux.fork " }))).toBe("com.termux.fork");
  });
});

describe("launchCommand / injectLine", () => {
  it("launches via the launcher category, not a hardcoded activity", () => {
    expect(launchCommand("com.termux")).toBe(
      "monkey -p com.termux -c android.intent.category.LAUNCHER 1",
    );
  });

  it("injects a bash invocation of the staged script", () => {
    expect(injectLine()).toBe(`bash ${REMOTE_SCRIPT}`);
  });
});

describe("toInputText", () => {
  it("encodes spaces as %s for the on-device input tool", () => {
    expect(toInputText("bash /data/local/tmp/x.sh")).toBe("bash%s/data/local/tmp/x.sh");
  });

  it("leaves a space-free line untouched", () => {
    expect(toInputText("ls")).toBe("ls");
  });
});

describe("buildPlan", () => {
  it("lays out the six phases in order, all pending", () => {
    const plan = buildPlan(spec());
    expect(plan.map((s) => s.id)).toEqual(["install", "push", "chmod", "launch", "wait", "inject"]);
    expect(plan.every((s) => s.status === "pending")).toBe(true);
  });

  it("reflects the configured bootstrap wait in the wait label", () => {
    const plan = buildPlan(spec({ launchWaitSec: 90 }));
    expect(plan.find((s) => s.id === "wait")!.label).toContain("90s");
  });
});

describe("buildRunPlan", () => {
  const runSpec = (over: Partial<TermuxRunSpec> = {}): TermuxRunSpec => ({
    serial: "abc",
    script: "echo hi",
    ...over,
  });

  it("omits the install step the deploy plan has", () => {
    const plan = buildRunPlan(runSpec());
    expect(plan.map((s) => s.id)).toEqual(["push", "chmod", "launch", "wait", "inject"]);
    expect(plan.every((s) => s.status === "pending")).toBe(true);
  });

  it("defaults the wait to DEFAULT_RUN_WAIT_SEC and honors overrides", () => {
    expect(buildRunPlan(runSpec()).find((s) => s.id === "wait")!.label).toContain(
      `${DEFAULT_RUN_WAIT_SEC}s`,
    );
    expect(buildRunPlan(runSpec({ launchWaitSec: 12 })).find((s) => s.id === "wait")!.label).toContain(
      "12s",
    );
  });
});

describe("normalizeScript", () => {
  it("forces a single trailing newline and normalizes CRLF", () => {
    expect(normalizeScript("a\r\nb")).toBe("a\nb\n");
    expect(normalizeScript("a\n\n\n")).toBe("a\n");
  });

  it("returns a bare newline for an empty body", () => {
    expect(normalizeScript("   ")).toBe("\n");
  });
});
