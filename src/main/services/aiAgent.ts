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
  AiModelConfig,
  AiStepRequest,
} from "../../shared/types.js";
import { describeXiangqiBoard } from "../../shared/xiangqiBoard.js";
import { linearizeTree } from "./portal/linearize.js";

export const AI_REQUEST_TIMEOUT_MS = 60_000;

/**
 * Transient connection-level failures (fetch itself throwing — DNS hiccup,
 * reset connection, proxy blip) are common with the multi-MB screenshot
 * payloads these requests carry, and previously killed the whole run on the
 * first blip. Retry a couple of times before giving up; HTTP-level errors
 * (4xx/5xx, a real response) are NOT retried here — those are meaningful.
 */
const NETWORK_RETRY_COUNT = 2;
const NETWORK_RETRY_DELAY_MS = 500;

async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (attempt >= NETWORK_RETRY_COUNT) throw e;
      await new Promise((r) => setTimeout(r, NETWORK_RETRY_DELAY_MS * (attempt + 1)));
    }
  }
}

/**
 * System prompt: the agent's contract with the model. `hasTree` toggles the
 * `tapElement` action and steers the model toward it — element indices are
 * a much more reliable target than pixel-guessing from the screenshot alone.
 * `visionCapable` reflects the configured model: text-only models (e.g.
 * DeepSeek's hosted chat API) never receive a screenshot, so the prompt is
 * worded to make the element list the *only* source of truth for them.
 */
export function systemPrompt(
  width: number,
  height: number,
  hasTree: boolean,
  visionCapable: boolean,
  hasDescription = false,
  hasXiangqiBoard = false,
): string {
  return [
    "You are an Android phone automation agent.",
    visionCapable
      ? `You see a screenshot of the device screen, which is ${width}x${height} pixels (origin top-left, x right, y down).` +
        (hasTree
          ? " Interactive elements are outlined on the screenshot with numbered boxes matching the element list indices."
          : "")
      : hasDescription
        ? `You do NOT receive a screenshot directly, but a separate vision model has described the current screen for you ` +
          `below. The described screen coordinate space is ${width}x${height} pixels (origin top-left, x right, y down) — combine that ` +
          "description with the interactive elements list (when present) to decide."
        : `You do NOT receive a screenshot (text-only model). The action coordinate space is ${width}x${height} pixels ` +
          "(origin top-left, x right, y down) — rely entirely on the interactive elements list below.",
    "Each turn you choose exactly ONE action to make progress toward the user's goal.",
    "",
    "Reply with a single JSON object and nothing else (no markdown fences):",
    '{"thought": "<short reasoning>", "action": { ... }}',
    "",
    "Allowed actions (coordinates are in the coordinate space stated above):",
    ...(hasTree
      ? ['- {"type":"tapElement","index":<int>}  // PREFERRED: tap the numbered element from the element list below']
      : []),
    ...(hasXiangqiBoard
      ? [
          '- {"type":"xiangqiMove","from":{"col":<0-8>,"row":<0-9>},"to":{"col":<0-8>,"row":<0-9>}}  // PREFERRED for a complete Chinese chess move; the executor taps source then target',
          '- {"type":"xiangqiTap","col":<0-8>,"row":<0-9>}  // PREFERRED for Chinese chess board intersections; col is left-to-right, row is top-to-bottom',
        ]
      : []),
    `- {"type":"tap","x":<int>,"y":<int>}` +
      (hasTree ? "  // only when the target isn't in the element list" : ""),
    '- {"type":"longPress","x":<int>,"y":<int>}  // touch and hold (context menus, delete modes)',
    '- {"type":"scroll","direction":"up"|"down"|"left"|"right"}  // PREFERRED for scrolling; "down" reveals content below',
    '- {"type":"swipe","x1":<int>,"y1":<int>,"x2":<int>,"y2":<int>,"durationMs":<int optional>}  // only for precise gestures scroll cannot express',
    '- {"type":"key","keycode":<int>}  // Android KeyEvent: 3=HOME 4=BACK 66=ENTER 67=DEL 187=APP_SWITCH',
    '- {"type":"text","text":"<string>"}  // type into the focused field; any language/charset is fine',
    '- {"type":"wait","ms":<int>}  // let the UI settle / animations finish',
    '- {"type":"done","success":<bool>,"reason":"<why you are stopping>"}',
    "",
    "Guidance: act in small verifiable steps; after an action that changes the screen,",
    visionCapable ? "the next screenshot reflects the result." : "the next element list reflects the result.",
    "Prefer tapping visible UI over guessing.",
    "If a 'Keyboard visible' line is given below: 'yes' means a field already has focus — use the text action",
    "directly instead of tapping it again. Never tap the same element more than twice in a row; if it isn't",
    "working, try a different element or a done action explaining why you're stuck.",
    "Many games and drag/reorder UIs use a select-then-target pattern: tapping an item first selects/highlights it",
    "(a border, color change, or 'selected' badge appears), and a SEPARATE second tap on the destination completes",
    "the move — it is not one atomic action. If your last action just selected something (visibly highlighted, but",
    "nothing else on screen changed), your next action should be tapping the destination, not re-tapping the same item.",
    visionCapable
      ? "For a board or grid game, convert row/column or chess notation into an actual pixel coordinate in the screenshot before tapping. Never reuse abstract coordinates like (2,1) as pixels; estimate the board corners/grid intersections and tap the computed pixel coordinate."
      : "",
    hasXiangqiBoard
      ? "For Xiangqi, prefer one xiangqiMove with source and target board coordinates instead of separate raw pixel taps."
      : "",
    visionCapable
      ? "If a blue coordinate guide or ruler is visible on the screenshot, it is only a pixel reference, not a tappable UI element; do not tap the guide itself."
      : "",
    "When the goal is achieved, or it is clearly impossible, return a done action.",
  ].join("\n");
}

/** Render prior steps as compact text so we don't resend old screenshots. */
export function historyText(history: AiHistoryEntry[]): string {
  if (history.length === 0) return "(no actions yet)";
  return history
    .map((h, i) => {
      const outcome = h.outcome ? `\noutcome: ${h.outcome}` : "";
      return `${i + 1}. ${h.thought} -> ${JSON.stringify(h.action)}${outcome}`;
    })
    .join("\n");
}

/**
 * Native tool-calling definition for the decision. One tool whose arguments
 * mirror the JSON contract exactly, so both reply paths (tool_calls and plain
 * content) parse through the same validator. The `action` schema is kept loose
 * on purpose — strict provider-side validation of a discriminated union is
 * flaky across vendors; validateAction remains the real gate.
 */
export const PHONE_ACTION_TOOL = {
  type: "function",
  function: {
    name: "phone_action",
    description:
      "Report your next single action on the Android device. Call this exactly once per turn.",
    parameters: {
      type: "object",
      properties: {
        thought: { type: "string", description: "Short reasoning for this step." },
        action: {
          type: "object",
          description:
            'One action object, e.g. {"type":"tapElement","index":3} — same shape as described in the system prompt.',
        },
      },
      required: ["action"],
    },
  },
} as const;

/** Build the OpenAI-compatible chat payload for one step. */
export function buildChatBody(config: AiModelConfig, req: AiStepRequest, useTools = false): unknown {
  const hasTree = Boolean(req.uiTree && req.uiTree.length > 0);
  const hasXiangqiBoard = Boolean(req.xiangqiBoard);
  const textPart = {
    type: "text",
    text:
      `Goal: ${req.goal}\n\n` +
      `Steps so far:\n${historyText(req.history)}\n\n` +
      (req.screenDescription ? `Screen description (from a vision model):\n${req.screenDescription}\n\n` : "") +
      (req.xiangqiBoard ? `${describeXiangqiBoard(req.xiangqiBoard)}\n\n` : "") +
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
    // response_format and tools are mutually exclusive here: some providers
    // reject the combination, and with a forced tool call the arguments are
    // already guaranteed to be JSON.
    ...(useTools
      ? { tools: [PHONE_ACTION_TOOL], tool_choice: { type: "function", function: { name: "phone_action" } } }
      : { response_format: { type: "json_object" } }),
    // Generous headroom: some providers' models run a hidden "thinking" pass
    // that eats tokens before ever writing the JSON answer (confirmed with
    // DeepSeek's v4-flash — a small budget here truncates mid-JSON, see
    // requestDecision's finish_reason==="length" check below).
    max_tokens: 2000,
    messages: [
      {
        role: "system",
        content: systemPrompt(
          req.width,
          req.height,
          hasTree,
          config.visionCapable,
          Boolean(req.screenDescription),
          hasXiangqiBoard,
        ),
      },
      { role: "user", content: userContent },
    ],
  };
}

/** System prompt for the vision stage of a "twoStage" run: describe, don't decide. */
export function describeSystemPrompt(width: number, height: number): string {
  return [
    "You are a vision assistant supporting an Android automation agent. A SEPARATE model — which cannot see this " +
      "image at all — will read only the text you write and must decide the next tap/swipe purely from it.",
    `The screenshot is ${width}x${height} pixels (origin top-left, x right, y down).`,
    "Describe precisely and concisely everything on screen relevant to the stated goal: layout, key text/labels, and " +
      "any game/board state (e.g. whose turn it is).",
    "If any item visibly appears selected/highlighted (border, color change, glow, 'selected' badge, etc.), say so " +
      "explicitly and name which item — many games use select-then-tap-destination as two separate taps, and the " +
      "other model needs this signal to know a selection is already active instead of tapping the same item again.",
    "Critical: give every position as actual on-screen PIXEL coordinates in this image's coordinate system — never " +
      "abstract grid/row/column indices (like \"(1,2)\") on their own, since the other model has no way to convert " +
      "those to pixels and will just guess wrong. For a board game, report the pixel (x,y) of at least the four " +
      "board corners (or every grid line intersection if easy) AND the pixel (x,y) of every piece, e.g. " +
      '"Red cannon at pixel (312,540)". Prefer more precise, explicit pixel numbers over any shorthand.',
    "Do not decide on an action and do not use JSON — reply with plain descriptive text only.",
  ].join("\n");
}

/** Build the chat payload for the vision (description) stage of a "twoStage" run. */
export function buildDescribeChatBody(config: AiModelConfig, req: AiStepRequest): unknown {
  return {
    model: config.model,
    temperature: 0,
    max_tokens: 800,
    messages: [
      { role: "system", content: describeSystemPrompt(req.width, req.height) },
      {
        role: "user",
        content: [
          { type: "text", text: `Goal: ${req.goal}\n\nDescribe the current screen in detail.` },
          { type: "image_url", image_url: { url: req.screenshot } },
        ],
      },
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
    case "longPress":
      return { type: "longPress", x: int(a.x), y: int(a.y) };
    case "scroll": {
      const direction = a.direction;
      if (direction !== "up" && direction !== "down" && direction !== "left" && direction !== "right") {
        throw new Error(`滚动方向非法:${JSON.stringify(direction)}`);
      }
      return { type: "scroll", direction };
    }
    case "tapElement":
      return { type: "tapElement", index: int(a.index) };
    case "xiangqiTap":
      return { type: "xiangqiTap", col: int(a.col), row: int(a.row) };
    case "xiangqiMove":
      return {
        type: "xiangqiMove",
        from: xiangqiActionPoint(a.from),
        to: xiangqiActionPoint(a.to),
      };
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

function xiangqiActionPoint(raw: unknown): { col: number; row: number } {
  const p = raw as Record<string, unknown>;
  return { col: int(p?.col), row: int(p?.row) };
}

/**
 * Whether an endpoint+model accepts native tool calling. Learned at runtime:
 * we try tools first and fall back (and remember) when the provider rejects
 * the request. Keyed per endpoint+model since support varies per model.
 */
const toolSupportCache = new Map<string, boolean>();

export function resetToolSupportCache(): void {
  toolSupportCache.clear();
}

/** Extract the decision from a chat response, preferring the tool-call path. */
export function decisionFromResponse(data: {
  choices?: {
    message?: { content?: string | null; tool_calls?: { function?: { arguments?: string } }[] };
    finish_reason?: string;
  }[];
}): AiDecision {
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") {
    throw new Error(
      "AI 响应被截断(finish_reason=length),没写完整就断了——常见于模型开了\"思考/推理\"模式,把 token 都花在" +
        "看不见的推理过程上。建议换成非思考版模型(如 deepseek-chat 而不是带推理的变体)。",
    );
  }
  const args = choice?.message?.tool_calls?.[0]?.function?.arguments;
  if (args) return parseDecision(args);
  const content = choice?.message?.content;
  if (!content) throw new Error("AI 接口未返回内容。");
  return parseDecision(content);
}

/**
 * Ask the vision stage of a "twoStage" config to describe the current
 * screenshot in plain text. Thrown errors are prefixed so they're
 * distinguishable from decision-stage failures in the run log.
 */
export async function requestScreenDescription(config: AiModelConfig, req: AiStepRequest): Promise<string> {
  if (!config.apiKey) throw new Error("未配置视觉阶段的 AI API Key(请在设置中填写)。");
  if (!config.baseUrl) throw new Error("未配置视觉阶段的 AI 接口地址(baseUrl)。");
  if (!req.screenshot) throw new Error("双模型模式需要截图,但当前没有可用的截图。");

  const res = await fetchWithRetry(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
    body: JSON.stringify(buildDescribeChatBody(config, req)),
  });
  if (!res.ok) {
    const detail = truncate(await res.text().catch(() => ""));
    throw new Error(`视觉阶段接口返回 ${res.status}:${detail}`);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("视觉阶段模型未返回描述文本。");
  return content.trim();
}

/**
 * Call the chat endpoint and return the parsed decision. Network + provider
 * errors surface as readable messages for the run log. Tries native tool
 * calling first (structured, parse-proof); a provider that rejects it gets
 * one retry in JSON mode and is remembered for the rest of the session.
 */
export async function requestSingleDecision(
  config: AiModelConfig,
  req: AiStepRequest,
): Promise<AiDecision> {
  if (!config.apiKey) throw new Error("未配置 AI API Key(请在设置中填写)。");
  if (!config.baseUrl) throw new Error("未配置 AI 接口地址(baseUrl)。");

  const cacheKey = `${config.baseUrl}|${config.model}`;
  const useTools = toolSupportCache.get(cacheKey) ?? true;

  const post = async (withTools: boolean): Promise<Response> =>
    fetchWithRetry(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
      body: JSON.stringify(buildChatBody(config, req, withTools)),
    });

  let res = await post(useTools);
  // 4xx on a tools request usually means "tools not supported here" —
  // downgrade to JSON mode once and remember, instead of failing the run.
  if (!res.ok && useTools && res.status >= 400 && res.status < 500) {
    toolSupportCache.set(cacheKey, false);
    res = await post(false);
  }
  if (!res.ok) {
    const detail = truncate(await res.text().catch(() => ""));
    throw new Error(`AI 接口返回 ${res.status}:${detail}`);
  }
  if (useTools && toolSupportCache.get(cacheKey) === undefined) {
    toolSupportCache.set(cacheKey, true);
  }
  const data = (await res.json()) as Parameters<typeof decisionFromResponse>[0];
  return decisionFromResponse(data);
}

/**
 * Entry point used by the IPC handler. In "single" mode this is just
 * `requestSingleDecision`. In "twoStage" mode, `config` (the vision endpoint)
 * first describes the screenshot in text, then `config.decision` (typically a
 * cheaper/stronger text model) picks the action from that description +
 * history + element list — the screenshot itself is never sent to it.
 */
export async function requestDecision(config: AiConfig, req: AiStepRequest): Promise<AiDecision> {
  if (config.mode !== "twoStage") return requestSingleDecision(config, req);

  const description = await requestScreenDescription(config, req);
  const decisionReq: AiStepRequest = { ...req, screenshot: "", screenDescription: description };
  return requestSingleDecision({ ...config.decision, visionCapable: false }, decisionReq);
}

/**
 * Live-check a config against its own endpoint via the OpenAI-compatible
 * `GET {baseUrl}/models` listing — doubles as the source for the model
 * dropdown in Settings, so a passing test always leaves you with a real,
 * current model list rather than a hand-typed guess.
 */
export async function testConnection(config: AiModelConfig): Promise<AiConnectionTestResult> {
  if (!config.baseUrl) return { ok: false, message: "请先填写接口地址(baseUrl)。" };
  if (!config.apiKey) return { ok: false, message: "请先填写 API Key。" };

  try {
    const res = await fetch(`${config.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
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
