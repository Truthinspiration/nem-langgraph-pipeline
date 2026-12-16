import { z } from "zod";
import { createLiveModel } from "./live";
import type { LLM } from "./types";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";

interface Interaction {
  status?: string;
  steps?: { type: string; content?: { type: string; text?: string }[] }[];
}

/** The model used when GEMINI_API_KEY is set. `send` is injected so tests can run without a network. */
export function createGeminiModel(
  apiKey: string = process.env.GEMINI_API_KEY ?? "",
  model: string = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  send: typeof fetch = fetch,
): LLM {
  return createLiveModel(model, async (system, user, wire, effort, options) => {
    const schema = { ...z.toJSONSchema(wire), $schema: undefined };
    const response = await send(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      signal: options.signal,
      body: JSON.stringify({
        model,
        system_instruction: system,
        input: user,
        store: false,
        generation_config: { thinking_level: effort, max_output_tokens: 8000 },
        response_format: { type: "text", mime_type: "application/json", schema },
      }),
    });
    // Status only: this message reaches the browser, and the provider's own text can name the project.
    if (!response.ok) throw new Error(`Gemini returned ${response.status}`);
    const reply = (await response.json()) as Interaction;
    if (reply.status !== "completed") throw new Error(`Gemini stopped early (${reply.status ?? "no status"})`);
    const text = (reply.steps ?? [])
      .filter((step) => step.type === "model_output")
      .flatMap((step) => step.content ?? [])
      .map((part) => part.text ?? "")
      .join("");
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("Gemini did not return valid JSON");
    }
  });
}
