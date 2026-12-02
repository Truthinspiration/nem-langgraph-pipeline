import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ROLE_REMIT, ROLES, RUBRIC_HELP, STANCES } from "@/pipeline/types";
import type { CallOptions, JudgeCall, LLM, WorkerCall } from "./types";

export const DEFAULT_MODEL = "claude-opus-5-5";

/* Wire schemas: the shape Claude is constrained to. They carry types and enums only.
 * Length and count limits are enforced afterwards by the pipeline's own schemas, the
 * same ones the scripted model's output goes through. */
const PlanWire = z.object({
  restatement: z.string(),
  tasks: z.array(z.object({ role: z.enum(ROLES), question: z.string(), focus: z.array(z.string()) })),
});
const WorkerWire = z.object({
  summary: z.string(),
  findings: z.array(z.object({ claim: z.string(), evidence: z.string() })),
  recommendation: z.string(),
  stance: z.enum(STANCES),
});
const criteria = { coverage: z.number(), evidence: z.number(), consistency: z.number(), actionability: z.number() };
const reasons = { coverage: z.string(), evidence: z.string(), consistency: z.string(), actionability: z.string() };
const JudgeWire = z.object({
  scores: z.object(criteria),
  reasoning: z.object(reasons),
  sections: z.array(z.object({ role: z.enum(ROLES), adequate: z.boolean(), feedback: z.string() })),
  bottomLine: z.string(),
});

/** The one SDK call this module makes, injected so tests can run without a network. */
export type ParseFn = (
  params: Anthropic.Messages.MessageCreateParamsNonStreaming,
  options: { signal: AbortSignal },
) => Promise<{ parsed_output: unknown; stop_reason: string | null }>;

const SHARED = "Write plainly and specifically for an engineering lead. Do not pad. State assumptions as assumptions; do not invent sources or statistics.";

const PLANNER_SYSTEM = `You plan a decision brief. Restate the question in one or two sentences, then write exactly three tasks, one for each role: ${ROLES.map((r) => `"${r}" (${ROLE_REMIT[r]})`).join("; ")}. Each task has one question (under 400 characters) and one to five short focus points. ${SHARED}`;

const workerSystem = (input: WorkerCall, quick: boolean) =>
  `You are the ${input.role} specialist on a decision brief. Your remit: ${ROLE_REMIT[input.role]} ` +
  (quick
    ? "Give a quick take: a summary of one or two sentences, two short findings, and a one-sentence recommendation. "
    : "Give a summary (under 700 characters), three to five findings, and a concrete recommendation (under 600 characters). For each finding give the claim and, separately, the evidence or reasoning that supports it (each under 500 characters). ") +
  'Set stance to "favour", "against" or "conditional" with respect to making the change the brief asks about. ' +
  SHARED;

const JUDGE_SYSTEM =
  `You judge a decision brief assembled from three specialist sections. Score each criterion as an integer from 0 to 5: ${Object.entries(RUBRIC_HELP)
    .map(([k, v]) => `${k} (${v})`)
    .join("; ")}. ` +
  "Give one or two sentences of reasoning per criterion. For each of the three roles say whether its section is adequate, and if not give specific feedback the specialist can act on (empty string when adequate). " +
  "A section marked degraded came from a fallback path and is expected to be shorter; a section marked missing has no analysis and must lower coverage. " +
  "Finally write bottomLine: one paragraph (under 900 characters) answering the brief on the strength of the sections. Be a strict, fair reviewer. " +
  SHARED;

function workerPrompt(input: WorkerCall): string {
  return [
    `Brief: ${input.brief}`,
    `Your task: ${input.task.question}`,
    `Focus on: ${input.task.focus.join("; ")}`,
    input.feedback ? `This is a revision. The reviewer said: ${input.feedback}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function judgePrompt(input: JudgeCall): string {
  const sections = input.sections
    .map((s) => {
      const status = s.output === null ? "missing" : s.degraded ? "degraded (fallback)" : "full";
      return `## ${s.role} [${status}]\n${s.output ? JSON.stringify(s.output, null, 1) : "(no analysis was produced)"}`;
    })
    .join("\n\n");
  const tasks = input.plan.tasks.map((t) => `- ${t.role}: ${t.question}`).join("\n");
  return `Brief: ${input.brief}\n\nPlanned tasks:\n${tasks}\n\nSections (revision round ${input.round}):\n\n${sections}`;
}

export function defaultParse(client: Anthropic = new Anthropic()): ParseFn {
  return (params, options) => client.messages.parse(params, options);
}

/** The model used when ANTHROPIC_API_KEY is set. Structured outputs keep every reply to a schema. */
export function createClaudeModel(parse: ParseFn = defaultParse(), model: string = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL): LLM {
  async function ask(system: string, user: string, wire: z.ZodType, effort: "low" | "medium", options: CallOptions): Promise<unknown> {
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
  }

  return {
    info: { mode: "live", model },
    plan: (input, options) => ask(PLANNER_SYSTEM, `Brief: ${input.brief}`, PlanWire, "low", options),
    work: (input, options) => ask(workerSystem(input, false), workerPrompt(input), WorkerWire, "medium", options),
    quickTake: (input, options) => ask(workerSystem(input, true), workerPrompt(input), WorkerWire, "low", options),
    judge: (input, options) => ask(JUDGE_SYSTEM, judgePrompt(input), JudgeWire, "medium", options),
  };
}
