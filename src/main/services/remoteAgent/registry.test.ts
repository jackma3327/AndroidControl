import { describe, expect, it } from "vitest";

import { RemoteAgentRegistry } from "./registry.js";

const hello = {
  protocolVersion: 1,
  pairingCode: "AC-PAIR-01",
  device: {
    brand: "Google",
    model: "Pixel 8",
    androidVersion: "15",
    sdk: 35,
  },
  permissions: {
    accessibility: false,
    screenCapture: false,
    foregroundService: true,
    batteryOptimizationIgnored: false,
  },
  capabilities: ["heartbeat", "commandPolling", "screenCapture", "gestureControl"] as const,
};

describe("RemoteAgentRegistry", () => {
  it("registers an owned device with a pairing secret and updates heartbeat state", () => {
    const registry = new RemoteAgentRegistry({
      enrollmentSecret: "owner-secret",
      now: () => 1000,
      token: () => "token-1",
    });

    const registered = registry.register({
      ...hello,
      enrollmentSecret: "owner-secret",
      agentId: "agent-1",
    });

    expect(registered).toEqual({
      agentId: "agent-1",
      token: "token-1",
      accepted: true,
    });

    registry.heartbeat({
      agentId: "agent-1",
      token: "token-1",
      at: 2500,
      batteryLevel: 83,
      networkType: "wifi",
      permissions: {
        accessibility: true,
        screenCapture: true,
        foregroundService: true,
        batteryOptimizationIgnored: true,
      },
    });

    expect(registry.list()).toEqual([
      expect.objectContaining({
        agentId: "agent-1",
        online: true,
        lastSeenAt: 2500,
        batteryLevel: 83,
        networkType: "wifi",
      }),
    ]);
  });

  it("rejects enrollment with the wrong secret", () => {
    const registry = new RemoteAgentRegistry({
      enrollmentSecret: "owner-secret",
      now: () => 1000,
      token: () => "token-1",
    });

    expect(() =>
      registry.register({
        ...hello,
        agentId: "agent-1",
        enrollmentSecret: "wrong-secret",
      }),
    ).toThrow(/enrollment secret/i);
  });

  it("queues controller commands and lets the matching agent poll them once", () => {
    const registry = new RemoteAgentRegistry({
      enrollmentSecret: "owner-secret",
      now: () => 1000,
      token: () => "token-1",
      commandId: () => "cmd-1",
    });

    registry.register({
      ...hello,
      agentId: "agent-1",
      enrollmentSecret: "owner-secret",
    });

    const queued = registry.enqueueCommand("agent-1", {
      kind: "tap",
      x: 120,
      y: 340,
      displayWidth: 1080,
      displayHeight: 2400,
    });

    expect(queued.id).toBe("cmd-1");
    expect(registry.pollCommands("agent-1", "token-1", 0)).toEqual([queued]);
    expect(registry.pollCommands("agent-1", "token-1", queued.sequence)).toEqual([]);
  });
});
