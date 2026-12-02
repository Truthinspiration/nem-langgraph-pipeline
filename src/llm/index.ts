import { DEFAULT_LIMITS, type Limits } from "@/pipeline/types";
import { createClaudeModel, DEFAULT_MODEL } from "./claude";
import { createScriptedModel } from "./scripted";
import type { LLM } from "./types";

export interface ModeInfo {
  mode: "scripted" | "live";
  model: string;
}

export function currentMode(env: NodeJS.ProcessEnv = process.env): ModeInfo {
  return env.ANTHROPIC_API_KEY ? { mode: "live", model: env.ANTHROPIC_MODEL || DEFAULT_MODEL } : { mode: "scripted", model: "scripted" };
}

/** A real model needs real deadlines. The scripted timings would abort every call. */
export const LIVE_LIMITS: Limits = { ...DEFAULT_LIMITS, workerTimeoutMs: 45_000, backoffBaseMs: 800 };

export function limitsFor(mode: ModeInfo["mode"]): Limits {
  return mode === "live" ? LIVE_LIMITS : DEFAULT_LIMITS;
}

export function createModel(env: NodeJS.ProcessEnv = process.env): LLM {
  return currentMode(env).mode === "live" ? createClaudeModel() : createScriptedModel();
}
