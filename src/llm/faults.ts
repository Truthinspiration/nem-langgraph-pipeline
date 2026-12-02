import type { Role } from "@/pipeline/types";
import type { CallOptions, LLM, WorkerCall } from "./types";
import { sleep } from "./types";

export const FAILURE_KINDS = ["error", "timeout", "malformed"] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/**
 * What to break, expressed in terms of model calls. Nothing here knows about
 * graph nodes or events: the pipeline only ever sees a model that threw, hung,
 * or returned something that does not match the schema.
 */
export interface FaultPlan {
  role: Role;
  kind: FailureKind;
  /** Which of the worker's main calls fail. */
  primary: "none" | "first" | "always";
  /** Whether the fallback call fails too. */
  fallback: "none" | "always";
  /** Whether the worker returns a valid but thin answer. */
  thin: "none" | "first-draft" | "always";
}

export const NO_FAULTS: Omit<FaultPlan, "role" | "kind"> = {
  primary: "none",
  fallback: "none",
  thin: "none",
};

/** Simulated latency before an injected error surfaces. */
const ERROR_LATENCY_MS = 320;

async function fail(kind: FailureKind, role: Role, options: CallOptions, latencyScale: number): Promise<unknown> {
  if (kind === "timeout") {
    // Never answers. Only the caller's timeout (via the abort signal) ends this.
    await sleep(2 ** 30, options.signal);
  }
  await sleep(ERROR_LATENCY_MS * latencyScale, options.signal);
  if (kind === "malformed") {
    // Wrong shape on purpose: `findings` must be an array, `stance` is missing.
    return { summary: `Partial ${role} answer`, findings: "see attached", recommendation: 42 };
  }
  throw new Error(`503 upstream unavailable (injected fault on ${role} model call)`);
}

/** Keeps one bare finding and drops the recommendation. Still schema-valid. */
function thin(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const output = value as { findings?: unknown };
  const findings = Array.isArray(output.findings) ? output.findings.slice(0, 1) : output.findings;
  return {
    ...output,
    findings: Array.isArray(findings)
      ? findings.map((f) => (typeof f === "object" && f !== null ? { ...f, evidence: "" } : f))
      : findings,
    recommendation: "",
  };
}

/** Wraps a model so that calls for one role fail according to the plan. */
export function withFaults(inner: LLM, plan: FaultPlan | null, latencyScale = 1): LLM {
  if (!plan) return inner;
  let primaryCalls = 0;

  return {
    info: inner.info,
    plan: (input, options) => inner.plan(input, options),
    judge: (input, options) => inner.judge(input, options),

    async work(input: WorkerCall, options: CallOptions) {
      if (input.role !== plan.role) return inner.work(input, options);
      primaryCalls += 1;
      if (plan.primary === "always" || (plan.primary === "first" && primaryCalls === 1)) {
        return fail(plan.kind, plan.role, options, latencyScale);
      }
      const output = await inner.work(input, options);
      const isFirstDraft = input.feedback === null;
      if (plan.thin === "always" || (plan.thin === "first-draft" && isFirstDraft)) return thin(output);
      return output;
    },

    async quickTake(input: WorkerCall, options: CallOptions) {
      if (input.role === plan.role && plan.fallback === "always") {
        return fail(plan.kind, plan.role, options, latencyScale);
      }
      return inner.quickTake(input, options);
    },
  };
}
