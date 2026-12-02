import { rubricAssessment } from "@/pipeline/judge";
import type { Role } from "@/pipeline/types";
import { SCRIPTED_BRIEFS, type ScriptedBrief } from "./scripted-content";
import type { LLM } from "./types";
import { sleep } from "./types";

/** Simulated latencies, in milliseconds. Different per role so the parallelism is visible. */
export const SCRIPTED_LATENCY = {
  plan: 550,
  work: { research: 950, risk: 700, cost: 1150 } satisfies Record<Role, number>,
  quickTake: 380,
  judge: 700,
};

function contentFor(briefId: string | null): ScriptedBrief {
  const content = briefId ? SCRIPTED_BRIEFS[briefId] : undefined;
  if (!content) throw new Error("The scripted model only has content for the preset briefs.");
  return content;
}

/**
 * The model used when no API key is configured. Planner and worker text is
 * pre-authored per preset brief and returned after a short delay. The judge is
 * not scripted: it scores whatever sections it is handed with a rule-based rubric.
 */
export function createScriptedModel(latencyScale = 1): LLM {
  const wait = (ms: number, signal: AbortSignal) => sleep(ms * latencyScale, signal);
  return {
    info: { mode: "scripted", model: "scripted" },
    async plan(input, { signal }) {
      await wait(SCRIPTED_LATENCY.plan, signal);
      return structuredClone(contentFor(input.briefId).plan);
    },
    async work(input, { signal }) {
      await wait(SCRIPTED_LATENCY.work[input.role], signal);
      return structuredClone(contentFor(input.briefId).work[input.role]);
    },
    async quickTake(input, { signal }) {
      await wait(SCRIPTED_LATENCY.quickTake, signal);
      return structuredClone(contentFor(input.briefId).quickTake[input.role]);
    },
    async judge(input, { signal }) {
      await wait(SCRIPTED_LATENCY.judge, signal);
      return rubricAssessment(input.sections, contentFor(input.briefId).bottomLine);
    },
  };
}
