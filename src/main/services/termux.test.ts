import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { AdbClient } from "../adb/AdbClient.js";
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
  runTermuxScript,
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

  it("adds an artifact staging step when host-pushed resources are requested", () => {
    const plan = buildRunPlan(
      runSpec({
        artifacts: [
          {
            url: "https://example.com/hermes-agent-main.tar.gz",
            remotePath: "/data/local/tmp/hermes-agent-main.tar.gz",
          },
        ],
      }),
    );

    expect(plan.map((s) => s.id)).toEqual(["push", "chmod", "artifacts", "launch", "wait", "inject"]);
    expect(plan.find((s) => s.id === "artifacts")!.label).toContain("1");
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

describe("runTermuxScript artifact staging", () => {
  it("continues to launch the script when optional artifact prefetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const exec = vi.fn(async (..._args: unknown[]) => ({ code: 0, stdout: "", stderr: "" }));
    const shell = vi.fn(async (_serial: string, _command: string) => ({ code: 0, stdout: "", stderr: "" }));
    const adb = { exec, shell } as unknown as AdbClient;

    try {
      const steps = await runTermuxScript(
        adb,
        {
          serial: "abc",
          script: "echo hi",
          launchWaitSec: 0,
          artifacts: [
            {
              url: "https://example.com/hermes-agent-main.tar.gz",
              remotePath: "/data/local/tmp/hermes-agent-main.tar.gz",
            },
          ],
        },
        () => {},
      );

      expect(steps.map((s) => s.status)).toEqual([
        "success",
        "success",
        "success",
        "success",
        "success",
        "success",
      ]);
      expect(steps.find((s) => s.id === "artifacts")!.detail).toContain("继续执行");
      expect(
        shell.mock.calls.some(
          ([serial, command]) => serial === "abc" && String(command).startsWith("monkey -p com.termux"),
        ),
      ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("removes the host-side temporary script after pushing it", async () => {
    const localScript = path.join(os.tmpdir(), path.basename(REMOTE_SCRIPT));
    await fs.rm(localScript, { force: true });
    const exec = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));
    const shell = vi.fn(async (_serial: string, _command: string) => ({ code: 0, stdout: "", stderr: "" }));
    const adb = { exec, shell } as unknown as AdbClient;

    await runTermuxScript(adb, { serial: "abc", script: "echo secret", launchWaitSec: 0 }, () => {});

    await expect(fs.access(localScript)).rejects.toThrow();
  });
});
