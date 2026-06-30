import { describe, expect, it } from "vitest";

import { resolveBinary, resolveServerJarPath } from "./bin.js";

describe("resolveBinary", () => {
  it("prefers an explicit env override over everything", () => {
    expect(
      resolveBinary("adb", { override: " /opt/adb ", bundledDir: "/res/bin", exists: () => true }),
    ).toBe("/opt/adb");
  });

  it("uses the bundled binary when present", () => {
    expect(
      resolveBinary("adb", { bundledDir: "/res/bin", platform: "linux", exists: () => true }),
    ).toBe("/res/bin/adb");
  });

  it("appends .exe for the bundled binary on Windows", () => {
    expect(
      resolveBinary("fastboot", { bundledDir: "C:/res/bin", platform: "win32", exists: () => true }),
    ).toBe("C:/res/bin/fastboot.exe");
  });

  it("falls back to the bare name on PATH when no bundle exists", () => {
    expect(resolveBinary("adb", { bundledDir: "/res/bin", exists: () => false })).toBe("adb");
    expect(resolveBinary("adb")).toBe("adb");
  });

  it("ignores a blank override", () => {
    expect(resolveBinary("adb", { override: "   " })).toBe("adb");
  });
});

describe("resolveServerJarPath", () => {
  it("falls back to the dev resource server when Electron resources do not include one", () => {
    expect(
      resolveServerJarPath({
        bundledDir: "/electron/resources/bin",
        devDir: "/repo/resources/bin/mac",
        exists: (p) => p === "/repo/resources/bin/mac/scrcpy-server",
      }),
    ).toBe("/repo/resources/bin/mac/scrcpy-server");
  });
});
