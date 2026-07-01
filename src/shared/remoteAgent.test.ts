import { describe, expect, it } from "vitest";

import {
  normalizePairingCode,
  normalizeRelayUrl,
  summarizeRemoteAgentReadiness,
} from "./remoteAgent.js";

describe("remote agent protocol helpers", () => {
  it("normalizes relay URLs and pairing codes for manual enrollment", () => {
    expect(normalizeRelayUrl(" https://relay.example.com/// ")).toBe("https://relay.example.com");
    expect(normalizeRelayUrl("http://10.0.0.2:8787/api/")).toBe("http://10.0.0.2:8787/api");

    expect(normalizePairingCode(" ac-123-xyz ")).toBe("AC-123-XYZ");
  });

  it("rejects unsafe relay URLs and malformed pairing codes", () => {
    expect(() => normalizeRelayUrl("ftp://relay.example.com")).toThrow(/http or https/i);
    expect(() => normalizeRelayUrl("not a url")).toThrow(/valid relay url/i);

    expect(() => normalizePairingCode("")).toThrow(/pairing code/i);
    expect(() => normalizePairingCode("abc def")).toThrow(/pairing code/i);
    expect(() => normalizePairingCode("abc")).toThrow(/pairing code/i);
  });

  it("summarizes whether an owned device is ready for remote assistance", () => {
    expect(
      summarizeRemoteAgentReadiness({
        online: true,
        permissions: {
          accessibility: true,
          screenCapture: true,
          foregroundService: true,
          batteryOptimizationIgnored: true,
        },
      }),
    ).toEqual({ ready: true, missing: [] });

    expect(
      summarizeRemoteAgentReadiness({
        online: true,
        permissions: {
          accessibility: false,
          screenCapture: true,
          foregroundService: false,
          batteryOptimizationIgnored: false,
        },
      }),
    ).toEqual({
      ready: false,
      missing: ["accessibility", "foregroundService", "batteryOptimizationIgnored"],
    });
  });
});
