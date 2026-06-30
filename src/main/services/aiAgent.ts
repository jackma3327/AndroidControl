/**
 * AI agent core: turn (goal + history + screenshot) into the next device
 * action by asking a vision LLM over an OpenAI-compatible chat endpoint.
 *
 * The prompt building and response parsing are pure and unit-tested; only
 * `requestDecision` touches the network. The model is constrained to emit a
 * single JSON object — one thought + one action — which we validate before it
 * ever reaches the control socket.
 */

import type {
  AiAction,
  AiConfig,
  AiDecision,
  AiHistoryEntry,
  AiStepRequest,
} from "../../shared/types.js";

/** System prompt: the agent's contract with the model. */
export function systemPrompt(width: number, height: number): string {
  return [
    "You are an Android phone automation agent. You see a screenshot of the device",
    `screen, which is ${width}x${height} pixels (origin top-left, x right, y down).`,
    "Each turn you choose exactly ONE action to make progress toward the user's goal.",
    "",
    "Reply with a single JSON object and nothing else (no markdown fences):",
    '{"thought": "<short reasoning>", "action": { ... }}',
    "",
    "Allowed actions (coordinates are in device pixels):",
    '- {"type":"tap","x":<int>,"y":<int>}',
    '- {"type":"swipe","x1":<int>,"y1":<int>,"x2":<int>,"y2":<int>,"durationMs":<int optional>}',
    '- {"type":"key","keycode":<int>}  // Android KeyEvent: 3=HOME 4=BACK 66=ENTER 67=DEL 187=APP_SWITCH',
    '- {"type":"text","text":"<string>"}  // type into the focused field',
    '- {"type":"wait","ms":<int>}  // let the UI settle / animations finish',
    '- {"type":"done","success":<bool>,"reason":"<why you are stopping>"}',
    "",
    "Guidance: act in small verifiable steps; after an action that changes the screen,",
    "the next screenshot reflects the result. Prefer tapping visible UI over guessing.",
    "When the goal is achieved, or it is clearly impossible, return a done action.",
  ].join("\n");
}

/** Render prior steps as compact text so we don't resend old screenshots. */
export function historyText(history: AiHistoryEntry[]): string {
  if (history.length === 0) return "(no actions yet)";
  return history
    .map((h, i) => `${i + 1}. ${h.thought} -> ${JSON.stringify(h.action)}`)
    .join("\n");
}

/** Build the OpenAI-compatible chat payload for one step. */
export function buildChatBody(config: AiConfig, req: AiStepRequest): unknown {
  const userContent = [
    {
      type: "text",
      text:
        `Goal: ${req.goal}\n\n` +
        `Steps so far:\n${historyText(req.history)}\n\n` +
        "Here is the current screen. Decide the next action.",
    },
    { type: "image_url", image_url: { url: req.screenshot } },
  ];
  return {
    model: config.model,
    temperature: 0,
    max_tokens: 600,
    messages: [
      { role: "system", content: systemPrompt(req.width, req.height) },
      { role: "user", content: userContent },
    ],
  };
}

/**
 * Extract the JSON decision from a model reply. Tolerates stray prose and
 * ```json fences by scanning for the first balanced top-level object.
 */
export function parseDecision(content: string): AiDecision {
  const json = extractJsonObject(content);
  if (!json) throw new Error(`AI 返回无法解析为 JSON:${truncate(content)}`);
  let obj: unknown;
  try {
    obj = JSON.parse(json);
  } catch {
    throw new Error(`AI 返回的 JSON 非法:${truncate(json)}`);
  }
  const o = obj as { thought?: unknown; action?: unknown };
  const action = validateAction(o.action);
  const thought = typeof o.thought === "string" ? o.thought : "";
  return { thought, action };
}

/** Validate and narrow an arbitrary value to a known AiAction, or throw. */
export function validateAction(raw: unknown): AiAction {
  const a = raw as { type?: unknown } & Record<string, unknown>;
  switch (a?.type) {
    case "tap":
      return { type: "tap", x: int(a.x), y: int(a.y) };
    case "swipe":
      return {
        type: "swipe",
        x1: int(a.x1),
        y1: int(a.y1),
        x2: int(a.x2),
        y2: int(a.y2),
        durationMs: a.durationMs == null ? undefined : int(a.durationMs),
      };
    case "key":
      return { type: "key", keycode: int(a.keycode) };
    case "text":
      return { type: "text", text: String(a.text ?? "") };
    case "wait":
      return { type: "wait", ms: int(a.ms) };
    case "done":
      return { type: "done", success: Boolean(a.success), reason: String(a.reason ?? "") };
    default:
      throw new Error(`AI 返回了未知动作:${JSON.stringify(raw)}`);
  }
}

/**
 * Call the chat endpoint and return the parsed decision. Network + provider
 * errors surface as readable messages for the run log.
 */
export async function requestDecision(
  config: AiConfig,
  req: AiStepRequest,
): Promise<AiDecision> {
  if (!config.apiKey) throw new Error("未配置 AI API Key(请在设置中填写)。");
  if (!config.baseUrl) throw new Error("未配置 AI 接口地址(baseUrl)。");

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify(buildChatBody(config, req)),
  });
  if (!res.ok) {
    const detail = truncate(await res.text().catch(() => ""));
    throw new Error(`AI 接口返回 ${res.status}:${detail}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("AI 接口未返回内容。");
  return parseDecision(content);
}

// --- helpers --------------------------------------------------------------

function int(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) throw new Error(`期望数字,得到:${JSON.stringify(v)}`);
  return n;
}

function truncate(s: string, max = 300): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Scan for the first balanced `{...}` object, skipping fences/prose. */
function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
