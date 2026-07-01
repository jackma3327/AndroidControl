import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiConfig, AiStepRequest, PortalNode } from "../../shared/types.js";
import {
  buildChatBody,
  historyText,
  parseDecision,
  requestDecision,
  systemPrompt,
  testConnection,
  validateAction,
} from "./aiAgent.js";

describe("parseDecision", () => {
  it("parses a clean JSON object", () => {
    const d = parseDecision('{"thought":"tap login","action":{"type":"tap","x":100,"y":200}}');
    expect(d.thought).toBe("tap login");
    expect(d.action).toEqual({ type: "tap", x: 100, y: 200 });
  });

  it("tolerates ```json fences and surrounding prose", () => {
    const raw = 'Sure!\n```json\n{"thought":"go back","action":{"type":"key","keycode":4}}\n```';
    expect(parseDecision(raw).action).toEqual({ type: "key", keycode: 4 });
  });

  it("ignores braces inside string values when scanning", () => {
    const d = parseDecision('{"thought":"type {x}","action":{"type":"text","text":"a{b}c"}}');
    expect(d.action).toEqual({ type: "text", text: "a{b}c" });
  });

  it("rounds float coordinates to ints", () => {
    const d = parseDecision('{"thought":"","action":{"type":"swipe","x1":10.4,"y1":20.6,"x2":30,"y2":40}}');
    expect(d.action).toEqual({ type: "swipe", x1: 10, y1: 21, x2: 30, y2: 40, durationMs: undefined });
  });

  it("throws on unknown action types", () => {
    expect(() => parseDecision('{"action":{"type":"fly"}}')).toThrow();
  });

  it("throws when no JSON object is present", () => {
    expect(() => parseDecision("I cannot help with that.")).toThrow();
  });
});

describe("validateAction", () => {
  it("accepts a done action with reason", () => {
    expect(validateAction({ type: "done", success: true, reason: "ok" })).toEqual({
      type: "done",
      success: true,
      reason: "ok",
    });
  });

  it("rejects tap with non-numeric coordinates", () => {
    expect(() => validateAction({ type: "tap", x: "left", y: 5 })).toThrow();
  });

  it("accepts tapElement with a numeric index", () => {
    expect(validateAction({ type: "tapElement", index: 7 })).toEqual({ type: "tapElement", index: 7 });
  });

  it("rejects tapElement with a non-numeric index", () => {
    expect(() => validateAction({ type: "tapElement", index: "seven" })).toThrow();
  });
});

const NODE: PortalNode = {
  index: 5,
  text: "Settings",
  className: "ImageButton",
  resourceId: "com.example:id/settings",
  bounds: { left: 600, top: 122, right: 688, bottom: 210 },
  clickable: true,
};

const TEXT_ONLY_CONFIG: AiConfig = {
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "k",
  model: "deepseek-chat",
  maxSteps: 20,
  visionCapable: false,
};
const VISION_CONFIG: AiConfig = { ...TEXT_ONLY_CONFIG, baseUrl: "https://api.openai.com/v1", model: "gpt-4o", visionCapable: true };

function baseRequest(overrides: Partial<AiStepRequest> = {}): AiStepRequest {
  return {
    goal: "open settings",
    width: 1080,
    height: 2400,
    history: [],
    screenshot: "data:image/png;base64,AAAA",
    ...overrides,
  };
}

describe("systemPrompt", () => {
  it("omits tapElement guidance when there's no tree", () => {
    expect(systemPrompt(1080, 2400, false, true)).not.toContain("tapElement");
  });

  it("advertises tapElement as preferred when a tree is available", () => {
    const prompt = systemPrompt(1080, 2400, true, true);
    expect(prompt).toContain('"type":"tapElement"');
    expect(prompt).toContain("PREFERRED");
  });

  it("tells a text-only model it gets no screenshot and must rely on the element list", () => {
    const prompt = systemPrompt(1080, 2400, true, false);
    expect(prompt).toContain("do NOT receive a screenshot");
    expect(prompt).not.toContain("You see a screenshot");
  });
});

describe("buildChatBody", () => {
  it("omits the element list and uses the vision-only system prompt when uiTree is empty/absent", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest()) as { messages: { role: string; content: unknown }[] };
    expect(body.messages[0]!.content).not.toContain("tapElement");
    const userText = (body.messages[1]!.content as { type: string; text?: string }[])[0]!.text!;
    expect(userText).not.toContain("Interactive elements");
  });

  it("omits the Keyboard visible line when it wasn't provided", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest()) as { messages: { role: string; content: unknown[] }[] };
    const userText = (body.messages[1]!.content[0] as { text: string }).text;
    expect(userText).not.toContain("Keyboard visible");
  });

  it("tells the model whether a field already has focus via Keyboard visible", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest({ keyboardVisible: true })) as {
      messages: { role: string; content: unknown[] }[];
    };
    const userText = (body.messages[1]!.content[0] as { text: string }).text;
    expect(userText).toContain("Keyboard visible: yes");
  });

  it("includes a linearized element list in the user message when uiTree is present", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest({ uiTree: [NODE] })) as {
      messages: { role: string; content: unknown }[];
    };
    expect(body.messages[0]!.content).toContain('"type":"tapElement"');
    const userText = (body.messages[1]!.content as { type: string; text?: string }[])[0]!.text!;
    expect(userText).toContain("Interactive elements");
    expect(userText).toContain('[5] ImageButton "Settings" (644,166)');
  });

  it("includes the screenshot as image_url when the model is vision-capable", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest()) as { messages: { role: string; content: unknown[] }[] };
    const userContent = body.messages[1]!.content;
    expect(userContent).toHaveLength(2);
    expect(userContent[1]).toMatchObject({ type: "image_url" });
  });

  it("drops the screenshot entirely for a text-only model (e.g. DeepSeek)", () => {
    const body = buildChatBody(TEXT_ONLY_CONFIG, baseRequest({ uiTree: [NODE] })) as {
      messages: { role: string; content: unknown[] }[];
    };
    const userContent = body.messages[1]!.content;
    expect(userContent).toHaveLength(1); // text only, no image_url part
    expect(body.messages[0]!.content).toContain("do NOT receive a screenshot");
  });
});

describe("testConnection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requires baseUrl and apiKey before attempting a request", async () => {
    expect(await testConnection({ ...TEXT_ONLY_CONFIG, baseUrl: "" })).toMatchObject({ ok: false });
    expect(await testConnection({ ...TEXT_ONLY_CONFIG, apiKey: "" })).toMatchObject({ ok: false });
  });

  it("returns the sorted model list on success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: [{ id: "deepseek-reasoner" }, { id: "deepseek-chat" }] }),
      }),
    );
    const result = await testConnection(TEXT_ONLY_CONFIG);
    expect(result.ok).toBe(true);
    expect(result.models).toEqual(["deepseek-chat", "deepseek-reasoner"]);
  });

  it("surfaces a readable message on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => "invalid api key" }),
    );
    const result = await testConnection(TEXT_ONLY_CONFIG);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("401");
  });

  it("surfaces a readable message when fetch itself throws (network error)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const result = await testConnection(TEXT_ONLY_CONFIG);
    expect(result).toEqual({ ok: false, message: "ECONNREFUSED" });
  });
});

describe("requestDecision", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses a complete response into a decision", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"thought":"ok","action":{"type":"wait","ms":100}}' }, finish_reason: "stop" }],
        }),
      }),
    );
    const decision = await requestDecision(TEXT_ONLY_CONFIG, baseRequest());
    expect(decision.action).toEqual({ type: "wait", ms: 100 });
  });

  // Regression: DeepSeek's v4-flash burns tokens on a hidden "thinking" pass
  // before writing the JSON answer, truncating mid-object under a tight
  // max_tokens — this must surface as a clear, specific error, not a raw
  // JSON-parse failure the user can't act on.
  it("gives a specific, actionable error when the response was truncated (finish_reason=length)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"thought":"reasoning forever...' }, finish_reason: "length" }],
        }),
      }),
    );
    await expect(requestDecision(TEXT_ONLY_CONFIG, baseRequest())).rejects.toThrow(/被截断/);
  });
});

describe("historyText", () => {
  it("labels an empty history", () => {
    expect(historyText([])).toBe("(no actions yet)");
  });

  it("numbers entries with their action JSON", () => {
    const text = historyText([{ thought: "open", action: { type: "tap", x: 1, y: 2 } }]);
    expect(text).toContain("1. open ->");
    expect(text).toContain('"type":"tap"');
  });
});
