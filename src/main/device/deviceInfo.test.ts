import { describe, expect, it } from "vitest";

import {
  parseBattery,
  parseDf,
  parseGetprop,
  parseMeminfo,
  parseScreen,
} from "./deviceInfo.js";

describe("parseGetprop", () => {
  it("parses [key]: [value] lines", () => {
    const m = parseGetprop(
      "[ro.product.brand]: [google]\n[ro.build.version.sdk]: [34]\n[empty]: []",
    );
    expect(m.get("ro.product.brand")).toBe("google");
    expect(m.get("ro.build.version.sdk")).toBe("34");
    expect(m.get("empty")).toBe("");
  });
});

describe("parseBattery", () => {
  it("maps status/health codes and scales temperature", () => {
    const b = parseBattery("  level: 87\n  status: 2\n  health: 2\n  temperature: 305");
    expect(b.level).toBe(87);
    expect(b.status).toBe("charging");
    expect(b.health).toBe("good");
    expect(b.temperatureC).toBeCloseTo(30.5);
  });
});

describe("parseDf", () => {
  it("converts 1K-blocks to bytes from the data row", () => {
    const out = [
      "Filesystem     1K-blocks      Used Available Use% Mounted on",
      "/dev/block/dm-5 110000000  40000000  70000000  37% /data",
    ].join("\n");
    const s = parseDf(out);
    expect(s.totalBytes).toBe(110000000 * 1024);
    expect(s.usedBytes).toBe(40000000 * 1024);
    expect(s.freeBytes).toBe(70000000 * 1024);
  });
});

describe("parseMeminfo", () => {
  it("reads MemTotal and MemAvailable", () => {
    const m = parseMeminfo("MemTotal:        7891234 kB\nMemAvailable:    3456789 kB\nFoo: 1 kB");
    expect(m.totalKb).toBe(7891234);
    expect(m.availableKb).toBe(3456789);
  });
});

describe("parseScreen", () => {
  it("parses wm size and density", () => {
    const s = parseScreen("Physical size: 1440x3120", "Physical density: 560");
    expect(s).toEqual({ width: 1440, height: 3120, density: 560 });
  });
});
