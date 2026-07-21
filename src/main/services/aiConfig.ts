/**
 * Persistence for the AI agent's connection settings — a single JSON file in
 * userData. The API key lives here in plaintext: this is a local desktop tool,
 * same trust model as a `.env`. Missing/corrupt files fall back to defaults so
 * the settings UI always has something to render.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { AiConfig, AiConfigStatus, AiModelConfig } from "../../shared/types.js";

export const DEFAULT_DECISION_CONFIG: AiModelConfig = {
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  model: "deepseek-chat",
  visionCapable: false,
};

export const DEFAULT_AI_CONFIG: AiConfig = {
  mode: "single",
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  model: "deepseek-chat",
  maxSteps: 20,
  visionCapable: false,
  decision: DEFAULT_DECISION_CONFIG,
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

export function toAiConfigStatus(config: AiConfig): AiConfigStatus {
  return {
    mode: config.mode,
    baseUrl: config.baseUrl,
    hasApiKey: config.apiKey.trim().length > 0,
    model: config.model,
    maxSteps: config.maxSteps,
    visionCapable: config.visionCapable,
    decision: {
      baseUrl: config.decision.baseUrl,
      hasApiKey: config.decision.apiKey.trim().length > 0,
      model: config.decision.model,
      visionCapable: config.decision.visionCapable,
    },
  };
}

/**
 * Endpoints known to reject image content outright (confirmed: DeepSeek's
 * hosted API returns 400 "unknown variant `image_url`, expected `text`").
 * Used only to pick a sane default when a saved config predates the
 * visionCapable field — an explicit save always wins over this guess.
 */
const KNOWN_TEXT_ONLY_BASE_URLS = ["https://api.deepseek.com/v1"];

/** Coerce partial/foreign input onto the AiConfig shape with sane bounds. */
function normalize(raw: unknown): AiConfig {
  const o = (raw ?? {}) as Partial<AiConfig>;
  const maxSteps = Number(o.maxSteps);
  return {
    ...normalizeModelConfig(o, DEFAULT_AI_CONFIG),
    mode: o.mode === "twoStage" ? "twoStage" : "single",
    maxSteps: Number.isFinite(maxSteps) ? Math.min(100, Math.max(1, Math.round(maxSteps))) : DEFAULT_AI_CONFIG.maxSteps,
    // Pre-dating the twoStage mode: a saved config has no `decision` object at all.
    decision: normalizeModelConfig(o.decision, DEFAULT_DECISION_CONFIG),
  };
}

/** Coerce partial/foreign input onto one AiModelConfig endpoint, with a fallback default. */
function normalizeModelConfig(raw: unknown, fallback: AiModelConfig): AiModelConfig {
  const o = (raw ?? {}) as Partial<AiModelConfig>;
  const baseUrl = (o.baseUrl ?? fallback.baseUrl).toString().trim().replace(/\/+$/, "");
  return {
    baseUrl,
    apiKey: (o.apiKey ?? "").toString().trim(),
    model: (o.model ?? fallback.model).toString().trim(),
    // A pre-M8.2 saved config has no visionCapable field at all. Default to
    // true (preserve "always sent a screenshot") *unless* the baseUrl is a
    // known text-only endpoint — otherwise an old DeepSeek config would keep
    // sending images and hit the same 400 every single step.
    visionCapable:
      typeof o.visionCapable === "boolean" ? o.visionCapable : !KNOWN_TEXT_ONLY_BASE_URLS.includes(baseUrl),
  };
}
