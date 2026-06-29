import { describe, expect, it } from "vitest";

import type { FirmwareSource } from "./firmwareIndex.js";
import { bestFirmware, matchFirmware } from "./firmwareIndex.js";

const sources: FirmwareSource[] = [
  { device: "oriole", origin: "community", kind: "factory", url: "c://1" },
  { device: "oriole", origin: "google-official", kind: "factory", url: "g://1", sha256: "aa" },
  { device: "oriole", origin: "google-official", kind: "ota", url: "g://2", fingerprint: "FP-2" },
  { device: "munch", origin: "xiaomi-official", kind: "factory", url: "x://1" },
];

describe("matchFirmware", () => {
  it("filters by device codename (case-insensitive)", () => {
    expect(matchFirmware({ device: "ORIOLE" }, sources).every((s) => s.device === "oriole")).toBe(true);
    expect(matchFirmware({ device: "munch" }, sources)).toHaveLength(1);
  });

  it("prefers official sources over community", () => {
    expect(bestFirmware({ device: "oriole" }, sources)!.origin).toBe("google-official");
  });

  it("prefers an exact fingerprint match when the query has one", () => {
    expect(bestFirmware({ device: "oriole", fingerprint: "FP-2" }, sources)!.url).toBe("g://2");
  });

  it("excludes sources whose fingerprint differs from the query", () => {
    const got = matchFirmware({ device: "oriole", fingerprint: "FP-X" }, sources);
    // FP-2 source is excluded (different fp); fingerprint-less sources remain.
    expect(got.some((s) => s.fingerprint === "FP-2")).toBe(false);
    expect(got.length).toBe(2);
  });
});
