import { randomUUID } from "node:crypto";

import {
  normalizePairingCode,
  type QueuedRemoteAgentCommand,
  type RemoteAgentCapability,
  type RemoteAgentCommand,
  type RemoteAgentDeviceProfile,
  type RemoteAgentPermissions,
} from "../../../shared/remoteAgent.js";

export interface RemoteAgentRegistrationInput {
  agentId: string;
  enrollmentSecret: string;
  protocolVersion: number;
  pairingCode: string;
  device: RemoteAgentDeviceProfile;
  permissions: RemoteAgentPermissions;
  capabilities: readonly RemoteAgentCapability[];
}

export interface RemoteAgentRegistrationResult {
  agentId: string;
  token: string;
  accepted: true;
}

export interface RemoteAgentHeartbeatInput {
  agentId: string;
  token: string;
  at?: number;
  batteryLevel?: number;
  networkType?: string;
  permissions: RemoteAgentPermissions;
}

export interface RemoteAgentSummary {
  agentId: string;
  pairingCode: string;
  device: RemoteAgentDeviceProfile;
  permissions: RemoteAgentPermissions;
  capabilities: RemoteAgentCapability[];
  online: boolean;
  registeredAt: number;
  lastSeenAt: number;
  batteryLevel?: number;
  networkType?: string;
}

interface StoredRemoteAgent extends RemoteAgentSummary {
  token: string;
}

export interface RemoteAgentRegistryOptions {
  enrollmentSecret: string;
  onlineTtlMs?: number;
  now?: () => number;
  token?: () => string;
  commandId?: () => string;
}

export class RemoteAgentRegistry {
  private readonly agents = new Map<string, StoredRemoteAgent>();
  private readonly commands = new Map<string, QueuedRemoteAgentCommand[]>();
  private readonly now: () => number;
  private readonly token: () => string;
  private readonly commandId: () => string;
  private readonly onlineTtlMs: number;
  private sequence = 0;

  constructor(private readonly options: RemoteAgentRegistryOptions) {
    this.now = options.now ?? Date.now;
    this.token = options.token ?? randomUUID;
    this.commandId = options.commandId ?? randomUUID;
    this.onlineTtlMs = options.onlineTtlMs ?? 90_000;
  }

  register(input: RemoteAgentRegistrationInput): RemoteAgentRegistrationResult {
    if (input.enrollmentSecret !== this.options.enrollmentSecret) {
      throw new Error("Remote Agent enrollment secret is invalid.");
    }
    const at = this.now();
    const token = this.token();
    const pairingCode = normalizePairingCode(input.pairingCode);
    this.agents.set(input.agentId, {
      agentId: input.agentId,
      pairingCode,
      token,
      device: input.device,
      permissions: input.permissions,
      capabilities: [...input.capabilities],
      online: true,
      registeredAt: at,
      lastSeenAt: at,
    });
    if (!this.commands.has(input.agentId)) this.commands.set(input.agentId, []);
    return { agentId: input.agentId, token, accepted: true };
  }

  heartbeat(input: RemoteAgentHeartbeatInput): void {
    const agent = this.requireAgent(input.agentId, input.token);
    agent.lastSeenAt = input.at ?? this.now();
    agent.permissions = input.permissions;
    agent.batteryLevel = input.batteryLevel;
    agent.networkType = input.networkType;
    agent.online = true;
  }

  list(): RemoteAgentSummary[] {
    const at = this.now();
    return [...this.agents.values()].map(({ token: _token, ...agent }) => ({
      ...agent,
      capabilities: [...agent.capabilities],
      online: at - agent.lastSeenAt <= this.onlineTtlMs,
    }));
  }

  enqueueCommand(agentId: string, command: RemoteAgentCommand): QueuedRemoteAgentCommand {
    if (!this.agents.has(agentId)) {
      throw new Error(`Remote Agent ${agentId} is not registered.`);
    }
    const queued: QueuedRemoteAgentCommand = {
      id: this.commandId(),
      sequence: ++this.sequence,
      createdAt: this.now(),
      command,
    };
    const queue = this.commands.get(agentId) ?? [];
    queue.push(queued);
    this.commands.set(agentId, queue);
    return queued;
  }

  pollCommands(agentId: string, token: string, afterSequence: number): QueuedRemoteAgentCommand[] {
    this.requireAgent(agentId, token);
    return (this.commands.get(agentId) ?? []).filter((cmd) => cmd.sequence > afterSequence);
  }

  private requireAgent(agentId: string, token: string): StoredRemoteAgent {
    const agent = this.agents.get(agentId);
    if (!agent || agent.token !== token) {
      throw new Error("Remote Agent token is invalid.");
    }
    return agent;
  }
}
