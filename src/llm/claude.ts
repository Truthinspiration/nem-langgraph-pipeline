import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { createLiveModel } from "./live";
import type { LLM } from "./types";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** The one SDK call this module makes, injected so tests can run without a network. */
export type ParseFn = (
  params: Anthropic.Messages.MessageCreateParamsNonStreaming,
  options: { signal: AbortSignal },
) => Promise<{ parsed_output: unknown; stop_reason: string | null }>;

export function defaultParse(client: Anthropic = new Anthropic()): ParseFn {
  return (params, options) => client.messages.parse(params, options);
}

/** The model used when ANTHROPIC_API_KEY is set. Structured outputs keep every reply to a schema. */
export function createClaudeModel(parse: ParseFn = defaultParse(), model: string = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL): LLM {
  return createLiveModel(model, async (system, user, wire, effort, options) => {
    const response = await parse(
      {
        model,
        max_tokens: 8000,
        system,
        messages: [{ role: "user", content: user }],
        output_config: { effort, format: zodOutputFormat(wire) },
      },
      { signal: options.signal },
    );
    if (response.stop_reason === "refusal") throw new Error("the model declined this request");
    if (response.stop_reason === "max_tokens") throw new Error("the model ran out of output tokens");
    // Still `unknown` to the pipeline, which validates it against its own schema.
    return response.parsed_output;
  });
}
