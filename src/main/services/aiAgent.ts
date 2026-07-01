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
  AiConnectionTestResult,
  AiDecision,
  AiHistoryEntry,
  AiStepRequest,
} from "../../shared/types.js";
import { linearizeTree } from "./portal/linearize.js";

/**
 * System prompt: the agent's contract with the model. `hasTree` toggles the
 * `tapElement` action and steers the model toward it — element indices are
 * a much more reliable target than pixel-guessing from the screenshot alone.
 * `visionCapable` reflects the configured model: text-only models (e.g.
 * DeepSeek's hosted chat API) never receive a screenshot, so the prompt is
 * worded to make the element list the *only* source of truth for them.
 */
export function systemPrompt(width: number, height: number, hasTree: boolean, visionCapable: boolean): string {
  return [
    "You are an Android phone automation agent.",
    visionCapable
      ? `You see a screenshot of the device screen, which is ${width}x${height} pixels (origin top-left, x right, y down).`
      : `You do NOT receive a screenshot (text-only model). The device screen is ${width}x${height} pixels ` +
        "(origin top-left, x right, y down) — rely entirely on the interactive elements list below.",
    "Each turn you choose exactly ONE action to make progress toward the user's goal.",
    "",
    "Reply with a single JSON object and nothing else (no markdown fences):",
    '{"thought": "<short reasoning>", "action": { ... }}',
    "",
    "Allowed actions (coordinates are in device pixels):",
    ...(hasTree
      ? ['- {"type":"tapElement","index":<int>}  // PREFERRED: tap the numbered element from the element list below']
      : []),
    `- {"type":"tap","x":<int>,"y":<int>}` +
      (hasTree ? "  // only when the target isn't in the element list" : ""),
    '- {"type":"swipe","x1":<int>,"y1":<int>,"x2":<int>,"y2":<int>,"durationMs":<int optional>}',
    '- {"type":"key","keycode":<int>}  // Android KeyEvent: 3=HOME 4=BACK 66=ENTER 67=DEL 187=APP_SWITCH',
    '- {"type":"text","text":"<string>"}  // type into the focused field',
    '- {"type":"wait","ms":<int>}  // let the UI settle / animations finish',
    '- {"type":"done","success":<bool>,"reason":"<why you are stopping>"}',
    "",
    "Guidance: act in small verifiable steps; after an action that changes the screen,",
    visionCapable ? "the next screenshot reflects the result." : "the next element list reflects the result.",
    "Prefer tapping visible UI over guessing.",
    "If a 'Keyboard visible' line is given below: 'yes' means a field already has focus — use the text action",
    "directly instead of tapping it again. Never tap the same element more than twice in a row; if it isn't",
    "working, try a different element or a done action explaining why you're stuck.",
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
  const hasTree = Boolean(req.uiTree && req.uiTree.length > 0);
  const textPart = {
    type: "text",
    text:
      `Goal: ${req.goal}\n\n` +
      `Steps so far:\n${historyText(req.history)}\n\n` +
      (hasTree
        ? `Interactive elements on screen (index, class, "text", center point):\n${linearizeTree(req.uiTree!)}\n\n`
        : "") +
      (req.keyboardVisible !== undefined ? `Keyboard visible: ${req.keyboardVisible ? "yes" : "no"}\n\n` : "") +
      (config.visionCapable ? "Here is the current screen. Decide the next action." : "Decide the next action."),
  };
  // Text-only models (visionCapable: false) never get the image part — some
  // providers error on an unrecognized content type rather than ignoring it.
  const userContent = config.visionCapable
    ? [textPart, { type: "image_url", image_url: { url: req.screenshot } }]
    : [textPart];
  return {
    model: config.model,
    temperature: 0,
    // Generous headroom: some providers' models run a hidden "thinking" pass
    // that eats tokens before ever writing the JSON answer (confirmed with
    // DeepSeek's v4-flash — a small budget here truncates mid-JSON, see
    // requestDecision's finish_reason==="length" check below).
    max_tokens: 2000,
    messages: [
      { role: "system", content: systemPrompt(req.width, req.height, hasTree, config.visionCapable) },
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
    case "tapElement":
      return { type: "tapElement", index: int(a.index) };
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
    choices?: { message?: { content?: string }; finish_reason?: string }[];
  };
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  if (!content) throw new Error("AI 接口未返回内容。");
  if (choice.finish_reason === "length") {
    throw new Error(
      "AI 响应被截断(finish_reason=length),没写完整就断了——常见于模型开了\"思考/推理\"模式,把 token 都花在" +
        "看不见的推理过程上。建议换成非思考版模型(如 deepseek-chat 而不是带推理的变体)。",
    );
  }
  return parseDecision(content);
}

/**
 * Live-check a config against its own endpoint via the OpenAI-compatible
 * `GET {baseUrl}/models` listing — doubles as the source for the model
 * dropdown in Settings, so a passing test always leaves you with a real,
 * current model list rather than a hand-typed guess.
 */
export async function testConnection(config: AiConfig): Promise<AiConnectionTestResult> {
  if (!config.baseUrl) return { ok: false, message: "请先填写接口地址(baseUrl)。" };
  if (!config.apiKey) return { ok: false, message: "请先填写 API Key。" };

  try {
    const res = await fetch(`${config.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
    });
    if (!res.ok) {
      const detail = truncate(await res.text().catch(() => ""));
      return { ok: false, message: `接口返回 ${res.status}:${detail}` };
    }
    const data = (await res.json()) as { data?: { id?: unknown }[] };
    const models = (data.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === "string")
      .sort();
    return {
      ok: true,
      message: models.length > 0 ? `连接成功,获取到 ${models.length} 个模型。` : "连接成功,但接口未返回模型列表。",
      models,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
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
