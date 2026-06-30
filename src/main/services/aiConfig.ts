/**
 * Persistence for the AI agent's connection settings — a single JSON file in
 * userData. The API key lives here in plaintext: this is a local desktop tool,
 * same trust model as a `.env`. Missing/corrupt files fall back to defaults so
 * the settings UI always has something to render.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { AiConfig } from "../../shared/types.js";

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o",
  maxSteps: 20,
};

export class AiConfigStore {
  private readonly file: string;

  constructor(dir: string) {
    this.file = path.join(dir, "ai-config.json");
  }

  async get(): Promise<AiConfig> {
    try {
      const text = await fs.readFile(this.file, "utf8");
      return normalize(JSON.parse(text));
    } catch {
      return { ...DEFAULT_AI_CONFIG };
    }
  }

  async set(config: AiConfig): Promise<AiConfig> {
    const valid = normalize(config);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(valid, null, 2), "utf8");
    return valid;
  }
}

/** Coerce partial/foreign input onto the AiConfig shape with sane bounds. */
function normalize(raw: unknown): AiConfig {
  const o = (raw ?? {}) as Partial<AiConfig>;
  const maxSteps = Number(o.maxSteps);
  return {
    baseUrl: (o.baseUrl ?? DEFAULT_AI_CONFIG.baseUrl).toString().trim().replace(/\/+$/, ""),
    apiKey: (o.apiKey ?? "").toString().trim(),
    model: (o.model ?? DEFAULT_AI_CONFIG.model).toString().trim(),
    maxSteps: Number.isFinite(maxSteps) ? Math.min(100, Math.max(1, Math.round(maxSteps))) : DEFAULT_AI_CONFIG.maxSteps,
  };
}
