import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiConfig, AiStepRequest, PortalNode } from "../../shared/types.js";
import {
  buildChatBody,
  buildDescribeChatBody,
  decisionFromResponse,
  describeSystemPrompt,
  historyText,
  parseDecision,
  requestDecision,
  resetToolSupportCache,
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

  it("accepts longPress with coordinates", () => {
    expect(validateAction({ type: "longPress", x: 10, y: 20 })).toEqual({ type: "longPress", x: 10, y: 20 });
  });

  it("accepts a structured Xiangqi board tap", () => {
    expect(validateAction({ type: "xiangqiTap", col: 1, row: 5 })).toEqual({ type: "xiangqiTap", col: 1, row: 5 });
  });

  it("accepts a structured Xiangqi move", () => {
    expect(validateAction({ type: "xiangqiMove", from: { col: 6, row: 4 }, to: { col: 4, row: 4 } })).toEqual({
      type: "xiangqiMove",
      from: { col: 6, row: 4 },
      to: { col: 4, row: 4 },
    });
  });

  it("accepts scroll with a known direction and rejects unknown ones", () => {
    expect(validateAction({ type: "scroll", direction: "down" })).toEqual({ type: "scroll", direction: "down" });
    expect(() => validateAction({ type: "scroll", direction: "sideways" })).toThrow(/滚动方向/);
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
  mode: "single",
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "k",
  model: "deepseek-chat",
  maxSteps: 20,
  visionCapable: false,
  decision: { baseUrl: "https://api.deepseek.com/v1", apiKey: "", model: "deepseek-chat", visionCapable: false },
};
const VISION_CONFIG: AiConfig = { ...TEXT_ONLY_CONFIG, baseUrl: "https://api.openai.com/v1", model: "gpt-4o", visionCapable: true };
const TWO_STAGE_CONFIG: AiConfig = {
  ...VISION_CONFIG,
  mode: "twoStage",
  decision: { baseUrl: "https://api.deepseek.com/v1", apiKey: "k2", model: "deepseek-chat", visionCapable: false },
};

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

  it("offers longPress and semantic scroll actions", () => {
    const prompt = systemPrompt(1080, 2400, true, true);
    expect(prompt).toContain('"type":"longPress"');
    expect(prompt).toContain('"type":"scroll"');
  });

  it("mentions the numbered screenshot boxes only for vision models with a tree", () => {
    expect(systemPrompt(1080, 2400, true, true)).toContain("numbered boxes");
    expect(systemPrompt(1080, 2400, false, true)).not.toContain("numbered boxes");
    expect(systemPrompt(1080, 2400, true, false)).not.toContain("numbered boxes");
  });

  it("tells a text-only model with a vision-stage description to combine it with the element list", () => {
    const prompt = systemPrompt(1080, 2400, true, false, true);
    expect(prompt).toContain("a separate vision model has described");
    expect(prompt).not.toContain("rely entirely on the interactive elements list");
  });

  it("warns about select-then-tap-target UIs (games, drag/reorder) so a highlighted item isn't re-tapped", () => {
    const prompt = systemPrompt(1080, 2400, true, true);
    expect(prompt).toContain("select-then-target");
    expect(prompt).toContain("highlighted");
  });

  it("forces vision models to convert board/grid positions into screenshot pixel coordinates", () => {
    const prompt = systemPrompt(461, 1024, false, true);
    expect(prompt).toContain("board or grid");
    expect(prompt).toContain("convert row/column");
    expect(prompt).toContain("pixel coordinate");
    expect(prompt).toContain("coordinate guide");
    expect(prompt).toContain("not a tappable UI element");
  });
});

describe("describeSystemPrompt", () => {
  it("instructs plain-text description, not JSON or a decision", () => {
    const prompt = describeSystemPrompt(1080, 2400);
    expect(prompt).toContain("1080x2400");
    expect(prompt).toContain("Do not decide on an action");
    expect(prompt).not.toContain('"thought"');
  });

  it("demands pixel coordinates for every position, not abstract grid indices", () => {
    const prompt = describeSystemPrompt(1080, 2400);
    expect(prompt).toContain("PIXEL coordinates");
    expect(prompt).toContain("never");
    expect(prompt).toContain("board corners");
  });

  it("asks the vision model to flag selected/highlighted items for the decision model", () => {
    const prompt = describeSystemPrompt(1080, 2400);
    expect(prompt).toContain("selected/highlighted");
    expect(prompt).toContain("select-then-tap-destination");
  });
});

describe("buildDescribeChatBody", () => {
  it("sends the goal and screenshot, and nothing else", () => {
    const body = buildDescribeChatBody(VISION_CONFIG, baseRequest()) as {
      messages: { role: string; content: unknown }[];
    };
    const userContent = body.messages[1]!.content as { type: string; text?: string }[];
    expect(userContent[0]!.text).toContain("open settings");
    expect(userContent[1]).toMatchObject({ type: "image_url" });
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
    expect(userText).toContain('[5] ImageButton "Settings" id=settings (644,166)');
  });

  it("offers xiangqiTap and board geometry when a Xiangqi board is detected", () => {
    const body = buildChatBody(
      VISION_CONFIG,
      baseRequest({
        xiangqiBoard: { left: 20, top: 30, right: 276, bottom: 318, cellWidth: 32, cellHeight: 32 },
      }),
    ) as {
      messages: { role: string; content: unknown }[];
    };
    expect(body.messages[0]!.content).toContain('"type":"xiangqiTap"');
    expect(body.messages[0]!.content).toContain('"type":"xiangqiMove"');
    const userText = (body.messages[1]!.content as { type: string; text?: string }[])[0]!.text!;
    expect(userText).toContain("Xiangqi board detected");
    expect(userText).toContain("col 0..8 left-to-right");
    expect(userText).toContain("source and target");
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

  it("asks compatible endpoints for a JSON object response", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest()) as { response_format?: { type?: string } };
    expect(body.response_format).toEqual({ type: "json_object" });
  });

  it("folds a screenDescription into the user text when present (twoStage decision stage)", () => {
    const body = buildChatBody(TEXT_ONLY_CONFIG, baseRequest({ screenDescription: "Red general at (4,0)." })) as {
      messages: { role: string; content: unknown[] }[];
    };
    const userText = (body.messages[1]!.content[0] as { text: string }).text;
    expect(userText).toContain("Screen description (from a vision model):");
    expect(userText).toContain("Red general at (4,0).");
  });

  it("switches to a forced tool call (and drops response_format) in tools mode", () => {
    const body = buildChatBody(VISION_CONFIG, baseRequest(), true) as {
      response_format?: unknown;
      tools?: { function: { name: string } }[];
      tool_choice?: { function?: { name?: string } };
    };
    expect(body.response_format).toBeUndefined();
    expect(body.tools?.[0]?.function.name).toBe("phone_action");
    expect(body.tool_choice?.function?.name).toBe("phone_action");
  });
});

describe("decisionFromResponse", () => {
  it("parses the tool_calls arguments when present", () => {
    const decision = decisionFromResponse({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              { function: { arguments: '{"thought":"tap it","action":{"type":"tapElement","index":3}}' } },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    });
    expect(decision.action).toEqual({ type: "tapElement", index: 3 });
  });

  it("falls back to message content when no tool call is present", () => {
    const decision = decisionFromResponse({
      choices: [{ message: { content: '{"thought":"","action":{"type":"wait","ms":50}}' }, finish_reason: "stop" }],
    });
    expect(decision.action).toEqual({ type: "wait", ms: 50 });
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
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "deepseek-reasoner" }, { id: "deepseek-chat" }] }),
    });
    vi.stubGlobal(
      "fetch",
      fetchMock,
    );
    const result = await testConnection(TEXT_ONLY_CONFIG);
    expect(result.ok).toBe(true);
    expect(result.models).toEqual(["deepseek-chat", "deepseek-reasoner"]);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ signal: expect.any(AbortSignal) });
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
    resetToolSupportCache();
  });

  it("parses a complete response into a decision", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"thought":"ok","action":{"type":"wait","ms":100}}' }, finish_reason: "stop" }],
      }),
    });
    vi.stubGlobal(
      "fetch",
      fetchMock,
    );
    const decision = await requestDecision(TEXT_ONLY_CONFIG, baseRequest());
    expect(decision.action).toEqual({ type: "wait", ms: 100 });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ signal: expect.any(AbortSignal) });
  });

  it("tries native tool calling first, falls back to JSON mode on a 4xx, and remembers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => "tools not supported" })
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            { message: { content: '{"thought":"ok","action":{"type":"wait","ms":100}}' }, finish_reason: "stop" },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const decision = await requestDecision(TEXT_ONLY_CONFIG, baseRequest());
    expect(decision.action).toEqual({ type: "wait", ms: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse((fetchMock.mock.calls[0]![1] as { body: string }).body);
    const secondBody = JSON.parse((fetchMock.mock.calls[1]![1] as { body: string }).body);
    expect(firstBody.tools).toBeDefined();
    expect(secondBody.tools).toBeUndefined();
    expect(secondBody.response_format).toEqual({ type: "json_object" });

    // The downgrade sticks: the next request skips tools entirely.
    await requestDecision(TEXT_ONLY_CONFIG, baseRequest());
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const thirdBody = JSON.parse((fetchMock.mock.calls[2]![1] as { body: string }).body);
    expect(thirdBody.tools).toBeUndefined();
  });

  it("does not retry non-4xx errors in JSON mode (server errors surface directly)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 500, text: async () => "internal" });
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestDecision(TEXT_ONLY_CONFIG, baseRequest())).rejects.toThrow(/500/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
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

  // Regression: a single transient connection blip (DNS hiccup, reset) used to
  // kill the whole run on step 1 — these should be retried before giving up.
  it("retries a thrown network error (fetch itself failing) and succeeds on the next attempt", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"thought":"ok","action":{"type":"wait","ms":100}}' }, finish_reason: "stop" }],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const decision = await requestDecision(TEXT_ONLY_CONFIG, baseRequest());
    expect(decision.action).toEqual({ type: "wait", ms: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("gives up and throws after exhausting network retries", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(requestDecision(TEXT_ONLY_CONFIG, baseRequest())).rejects.toThrow(/fetch failed/);
  }, 10_000);

  describe("twoStage mode", () => {
    it("describes the screenshot first, then decides from that description without resending the image", async () => {
      const fetchMock = vi
        .fn()
        // 1st call: vision stage description.
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ choices: [{ message: { content: "Red general at (4,0)." } }] }),
        })
        // 2nd call: decision stage (deepseek).
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: '{"thought":"move it","action":{"type":"wait","ms":10}}' }, finish_reason: "stop" }],
          }),
        });
      vi.stubGlobal("fetch", fetchMock);

      const decision = await requestDecision(TWO_STAGE_CONFIG, baseRequest());
      expect(decision.action).toEqual({ type: "wait", ms: 10 });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const [describeUrl, describeInit] = fetchMock.mock.calls[0]!;
      expect(describeUrl).toBe("https://api.openai.com/v1/chat/completions");
      expect((describeInit as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${VISION_CONFIG.apiKey}`);

      const [decideUrl, decideInit] = fetchMock.mock.calls[1]!;
      expect(decideUrl).toBe("https://api.deepseek.com/v1/chat/completions");
      expect((decideInit as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer k2");
      const decideBody = JSON.parse((decideInit as { body: string }).body);
      const decideUserText = (decideBody.messages[1].content[0] as { text: string }).text;
      expect(decideUserText).toContain("Red general at (4,0).");
      expect(decideBody.messages[1].content).toHaveLength(1); // no image sent to the decision stage
    });

    it("surfaces a vision-stage failure without ever calling the decision stage", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => "bad key" }));
      await expect(requestDecision(TWO_STAGE_CONFIG, baseRequest())).rejects.toThrow(/视觉阶段接口返回 401/);
    });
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

  it("includes compact post-action outcome feedback when present", () => {
    const text = historyText([
      {
        thought: "open",
        action: { type: "tap", x: 1, y: 2 },
        outcome: "App changed: Launcher -> Settings",
      },
    ]);
    expect(text).toContain("outcome: App changed: Launcher -> Settings");
  });
});
