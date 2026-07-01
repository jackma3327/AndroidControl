import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AiConfigStore, DEFAULT_AI_CONFIG } from "./aiConfig.js";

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

  it("returns DeepSeek defaults (visionCapable: false) when no file exists yet", async () => {
    expect(await store.get()).toEqual(DEFAULT_AI_CONFIG);
  });

  it("round-trips a saved config, including visionCapable", async () => {
    const saved = await store.set({
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o",
      maxSteps: 10,
      visionCapable: true,
    });
    expect(saved.visionCapable).toBe(true);
    expect(await store.get()).toEqual(saved);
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

  it("clamps maxSteps into [1, 100] and trims a trailing slash off baseUrl", async () => {
    const saved = await store.set({
      baseUrl: "https://example.com/v1/",
      apiKey: "",
      model: "x",
      maxSteps: 999,
      visionCapable: false,
    });
    expect(saved.baseUrl).toBe("https://example.com/v1");
    expect(saved.maxSteps).toBe(100);
  });
});
