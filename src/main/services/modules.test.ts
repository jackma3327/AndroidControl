import { describe, expect, it } from "vitest";

import { installCommand, parseDetect, parseModules } from "./modules.js";

describe("parseDetect", () => {
  it("parses magisk with version", () => {
    expect(parseDetect("magisk 27000")).toEqual({ solution: "magisk", version: "27000" });
  });
  it("parses kernelsu", () => {
    expect(parseDetect("kernelsu 11985")).toEqual({ solution: "kernelsu", version: "11985" });
  });
  it("treats su-not-found stderr as no root", () => {
    expect(parseDetect("", "/system/bin/sh: su: not found")).toEqual({ solution: "none" });
  });
  it("treats 'none' output as no root", () => {
    expect(parseDetect("none")).toEqual({ solution: "none" });
  });
});

describe("parseModules", () => {
  const dump = [
    "===ANDROIDCONTROL_MOD===",
    "dir=/data/adb/modules/zygisk_next/",
    "disabled=1",
    "webui=1",
    "id=zygisk_next",
    "name=Zygisk Next",
    "version=v1.0",
    "versionCode=100",
    "author=Dr-TSNG",
    "description=Standalone Zygisk",
    "===ANDROIDCONTROL_MOD===",
    "dir=/data/adb/modules/busybox/",
    "remove=1",
    "id=busybox-ndk",
    "name=BusyBox",
  ].join("\n");

  it("parses fields, markers and sorts by name", () => {
    const mods = parseModules(dump);
    expect(mods.map((m) => m.name)).toEqual(["BusyBox", "Zygisk Next"]);
    const zn = mods.find((m) => m.id === "zygisk_next")!;
    expect(zn).toMatchObject({
      disabled: true,
      hasWebui: true,
      willRemove: false,
      version: "v1.0",
      author: "Dr-TSNG",
    });
    expect(mods.find((m) => m.id === "busybox-ndk")?.willRemove).toBe(true);
  });

  it("falls back to dir name when id missing", () => {
    const out = parseModules("===ANDROIDCONTROL_MOD===\ndir=/data/adb/modules/foo/\nname=Foo");
    expect(out[0]?.id).toBe("foo");
  });
});

describe("installCommand", () => {
  it("maps each solution to its CLI", () => {
    expect(installCommand("magisk", "/x.zip")).toBe("magisk --install-module /x.zip");
    expect(installCommand("kernelsu", "/x.zip")).toBe("ksud module install /x.zip");
    expect(installCommand("apatch", "/x.zip")).toBe("apd module install /x.zip");
  });
  it("throws without root", () => {
    expect(() => installCommand("none", "/x.zip")).toThrow();
  });
});
