export const REMOTE_AGENT_PROTOCOL_VERSION = 1 as const;

export type RemoteAgentCapability =
  | "heartbeat"
  | "commandPolling"
  | "screenCapture"
  | "gestureControl"
  | "fileTransfer"
  | "logUpload";

export interface RemoteAgentDeviceProfile {
  brand?: string;
  model?: string;
  androidVersion?: string;
  sdk?: number;
}

export interface RemoteAgentPermissions {
  accessibility: boolean;
  screenCapture: boolean;
  foregroundService: boolean;
  batteryOptimizationIgnored: boolean;
}

export interface RemoteAgentReadinessInput {
  online: boolean;
  permissions: RemoteAgentPermissions;
}

export interface RemoteAgentReadiness {
  ready: boolean;
  missing: string[];
}

export type RemoteAgentCommand =
  | {
      kind: "ping";
    }
  | {
      kind: "tap";
      x: number;
      y: number;
      displayWidth: number;
      displayHeight: number;
    }
  | {
      kind: "swipe";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      durationMs: number;
      displayWidth: number;
      displayHeight: number;
    }
  | {
      kind: "key";
      keycode: "back" | "home" | "recents";
    }
  | {
      kind: "startScreen";
    }
  | {
      kind: "stopScreen";
    };

export interface QueuedRemoteAgentCommand {
  id: string;
  sequence: number;
  createdAt: number;
  command: RemoteAgentCommand;
}

export function normalizeRelayUrl(input: string): string {
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid relay URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Remote Agent relay URL must use http or https.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Remote Agent relay URL must not include credentials, query, or hash.");
  }

  const path = url.pathname.replace(/\/+$/, "");
  return path ? `${url.origin}${path}` : url.origin;
}

export function normalizePairingCode(input: string): string {
  const code = input.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(code)) {
    throw new Error("Remote Agent pairing code must be 6-64 characters: A-Z, 0-9, or hyphen.");
  }
  return code;
}

export function summarizeRemoteAgentReadiness(input: RemoteAgentReadinessInput): RemoteAgentReadiness {
  const missing: string[] = [];
  if (!input.online) missing.push("online");
  if (!input.permissions.accessibility) missing.push("accessibility");
  if (!input.permissions.screenCapture) missing.push("screenCapture");
  if (!input.permissions.foregroundService) missing.push("foregroundService");
  if (!input.permissions.batteryOptimizationIgnored) missing.push("batteryOptimizationIgnored");
  return { ready: missing.length === 0, missing };
}
