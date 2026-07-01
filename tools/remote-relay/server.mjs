#!/usr/bin/env node
import http from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.env.ANDROIDCONTROL_RELAY_PORT || 8787);
const enrollmentSecret = process.env.ANDROIDCONTROL_RELAY_SECRET;
const controllerToken = process.env.ANDROIDCONTROL_CONTROLLER_TOKEN;

if (!enrollmentSecret || !controllerToken) {
  console.error("Set ANDROIDCONTROL_RELAY_SECRET and ANDROIDCONTROL_CONTROLLER_TOKEN before starting the relay.");
  process.exit(1);
}

const agents = new Map();
const commands = new Map();
let sequence = 0;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

    if (req.method === "POST" && url.pathname === "/api/agent/register") {
      const body = await readJson(req);
      if (body.enrollmentSecret !== enrollmentSecret) return json(res, 403, { error: "invalid enrollment secret" });
      const token = randomUUID();
      const agent = {
        agentId: String(body.agentId || randomUUID()),
        token,
        pairingCode: String(body.pairingCode || ""),
        protocolVersion: Number(body.protocolVersion || 1),
        device: body.device || {},
        permissions: body.permissions || {},
        capabilities: Array.isArray(body.capabilities) ? body.capabilities : [],
        registeredAt: Date.now(),
        lastSeenAt: Date.now(),
        online: true,
      };
      agents.set(agent.agentId, agent);
      if (!commands.has(agent.agentId)) commands.set(agent.agentId, []);
      return json(res, 200, { agentId: agent.agentId, token, accepted: true });
    }

    if (req.method === "POST" && url.pathname === "/api/agent/heartbeat") {
      const body = await readJson(req);
      const agent = requireAgent(body.agentId, body.token);
      agent.lastSeenAt = Date.now();
      agent.permissions = body.permissions || agent.permissions;
      agent.batteryLevel = body.batteryLevel;
      agent.networkType = body.networkType;
      agent.online = true;
      return json(res, 200, { ok: true });
    }

    const commandPoll = url.pathname.match(/^\/api\/agent\/([^/]+)\/commands$/);
    if (req.method === "GET" && commandPoll) {
      const agentId = decodeURIComponent(commandPoll[1]);
      requireAgent(agentId, url.searchParams.get("token"));
      const after = Number(url.searchParams.get("after") || 0);
      return json(res, 200, (commands.get(agentId) || []).filter((cmd) => cmd.sequence > after));
    }

    if (req.method === "GET" && url.pathname === "/api/controller/devices") {
      requireController(url);
      const now = Date.now();
      return json(res, 200, [...agents.values()].map(({ token: _token, ...agent }) => ({
        ...agent,
        online: now - agent.lastSeenAt <= 90000,
      })));
    }

    const commandPost = url.pathname.match(/^\/api\/controller\/([^/]+)\/commands$/);
    if (req.method === "POST" && commandPost) {
      requireController(url);
      const agentId = decodeURIComponent(commandPost[1]);
      if (!agents.has(agentId)) return json(res, 404, { error: "agent not found" });
      const body = await readJson(req);
      const queued = {
        id: randomUUID(),
        sequence: ++sequence,
        createdAt: Date.now(),
        command: body.command || body,
      };
      const queue = commands.get(agentId) || [];
      queue.push(queued);
      commands.set(agentId, queue);
      return json(res, 200, queued);
    }

    return json(res, 404, { error: "not found" });
  } catch (error) {
    return json(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(port, () => {
  console.log(`AndroidControl remote relay listening on http://0.0.0.0:${port}`);
});

function requireController(url) {
  if (url.searchParams.get("token") !== controllerToken) throw new Error("invalid controller token");
}

function requireAgent(agentId, token) {
  const agent = agents.get(String(agentId || ""));
  if (!agent || agent.token !== token) throw new Error("invalid agent token");
  return agent;
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function json(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}
