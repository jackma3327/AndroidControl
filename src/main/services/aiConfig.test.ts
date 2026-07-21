import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AiConfigStore, DEFAULT_AI_CONFIG, DEFAULT_DECISION_CONFIG, toAiConfigStatus } from "./aiConfig.js";

describe("AiConfigStore", () => {
  let dir: string;
  let store: AiConfigStore;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-config-test-"));
    store = new AiConfigStore(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("returns DeepSeek defaults (visionCapable: false, mode: single) when no file exists yet", async () => {
    expect(await store.get()).toEqual(DEFAULT_AI_CONFIG);
  });

  it("round-trips a saved config, including visionCapable and decision", async () => {
    const saved = await store.set({
      mode: "twoStage",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o",
      maxSteps: 10,
      visionCapable: true,
      decision: { baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-deep", model: "deepseek-chat", visionCapable: false },
    });
    expect(saved.visionCapable).toBe(true);
    expect(saved.mode).toBe("twoStage");
    expect(saved.decision).toEqual({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-deep",
      model: "deepseek-chat",
      visionCapable: false,
    });
    expect(await store.get()).toEqual(saved);
  });

  it("defaults mode to 'single' for a saved config that predates twoStage", async () => {
    await fs.writeFile(
      path.join(dir, "ai-config.json"),
      JSON.stringify({ baseUrl: "https://api.openai.com/v1", apiKey: "sk-old", model: "gpt-4o", maxSteps: 20 }),
      "utf8",
    );
    const cfg = await store.get();
    expect(cfg.mode).toBe("single");
    expect(cfg.decision).toEqual(DEFAULT_DECISION_CONFIG);
  });

  it("ignores an unknown mode string and falls back to 'single'", async () => {
    const saved = await store.set({
      mode: "bogus" as never,
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "",
      model: "deepseek-chat",
      maxSteps: 20,
      visionCapable: false,
      decision: DEFAULT_DECISION_CONFIG,
    });
    expect(saved.mode).toBe("single");
  });

  it("defaults visionCapable to true for a pre-M8.2 file that predates the field", async () => {
    // Simulate an old saved config written before visionCapable existed.
    await fs.writeFile(
      path.join(dir, "ai-config.json"),
      JSON.stringify({ baseUrl: "https://api.openai.com/v1", apiKey: "sk-old", model: "gpt-4o", maxSteps: 20 }),
      "utf8",
    );
    const cfg = await store.get();
    expect(cfg.visionCapable).toBe(true); // must not silently go blind on upgrade
  });

  it("defaults visionCapable to false for a pre-M8.2 file pointed at a known text-only endpoint", async () => {
    // Regression test: a DeepSeek config saved before visionCapable existed
    // must not keep sending images and hitting DeepSeek's 400 every step.
    await fs.writeFile(
      path.join(dir, "ai-config.json"),
      JSON.stringify({ baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-old", model: "deepseek-chat", maxSteps: 20 }),
      "utf8",
    );
    const cfg = await store.get();
    expect(cfg.visionCapable).toBe(false);
  });

  it("normalizes a partial/missing decision object to the DeepSeek default", async () => {
    await fs.writeFile(
      path.join(dir, "ai-config.json"),
      JSON.stringify({
        mode: "twoStage",
        baseUrl: "https://api.siliconflow.cn/v1",
        apiKey: "sk-vl",
        model: "Qwen/Qwen2.5-VL-72B-Instruct",
        maxSteps: 20,
        visionCapable: true,
        decision: { apiKey: "sk-deep" },
      }),
      "utf8",
    );
    const cfg = await store.get();
    expect(cfg.decision).toEqual({ ...DEFAULT_DECISION_CONFIG, apiKey: "sk-deep" });
  });

  it("clamps maxSteps into [1, 100] and trims a trailing slash off baseUrl", async () => {
    const saved = await store.set({
      mode: "single",
      baseUrl: "https://example.com/v1/",
      apiKey: "",
      model: "x",
      maxSteps: 999,
      visionCapable: false,
      decision: DEFAULT_DECISION_CONFIG,
    });
    expect(saved.baseUrl).toBe("https://example.com/v1");
    expect(saved.maxSteps).toBe(100);
  });

  it("redacts apiKey (both stages) when building renderer status", () => {
    const status = toAiConfigStatus({
      mode: "twoStage",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-secret",
      model: "deepseek-chat",
      maxSteps: 20,
      visionCapable: false,
      decision: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-decision-secret", model: "deepseek-chat", visionCapable: false },
    });

    expect(status).toEqual({
      mode: "twoStage",
      baseUrl: "https://api.deepseek.com/v1",
      hasApiKey: true,
      model: "deepseek-chat",
      maxSteps: 20,
      visionCapable: false,
      decision: {
        baseUrl: "https://api.siliconflow.cn/v1",
        hasApiKey: true,
        model: "deepseek-chat",
        visionCapable: false,
      },
    });
    expect(JSON.stringify(status)).not.toContain("sk-secret");
    expect(JSON.stringify(status)).not.toContain("sk-decision-secret");
  });
});
