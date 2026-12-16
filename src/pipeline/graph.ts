import { END, Send, START, StateGraph, type LangGraphRunnableConfig } from "@langchain/langgraph";
import type { z } from "zod";
import type { LLM } from "@/llm/types";
import { sleep } from "@/llm/types";
import type { NodeName, PipelineEvent } from "./events";
import { decide, sectionsFor } from "./judge";
import { PipelineState, WorkerState, type PipelineStateType, type WorkerJob, type WorkerStateType } from "./state";
import {
  JudgeAssessmentSchema,
  PlanSchema,
  ROLE_LABEL,
  ROLES,
  WorkerOutputSchema,
  type AttemptKind,
  type AttemptOutcome,
  type AttemptRecord,
  type FinalOutput,
  type Limits,
  type WorkerOutput,
  type WorkerResult,
} from "./types";

export interface PipelineDeps {
  llm: LLM;
  limits: Limits;
  /** Milliseconds since the run started. */
  now: () => number;
}

class CallTimeout extends Error {
  constructor(ms: number) {
    super(`timed out after ${ms} ms`);
    this.name = "CallTimeout";
  }
}
class InvalidOutput extends Error {
  constructor(detail: string) {
    super(`output failed schema validation: ${detail}`);
    this.name = "InvalidOutput";
  }
}

/** Events go out on LangGraph's custom stream channel. */
function emit(config: LangGraphRunnableConfig, event: PipelineEvent) {
  config.writer?.(event);
}

/**
 * One model call with a deadline, then schema validation. The model's return value
 * is `unknown` until it parses. The caller's signal (run cancelled) and the deadline
 * both abort the call.
 */
async function callModel<T>(
  schema: z.ZodType<T>,
  timeoutMs: number,
  parent: AbortSignal | undefined,
  call: (signal: AbortSignal) => Promise<unknown>,
): Promise<T> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parent?.reason);
  if (parent?.aborted) onParentAbort();
  parent?.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new CallTimeout(timeoutMs)), timeoutMs);
  try {
    const raw = await Promise.race([
      call(controller.signal),
      new Promise<never>((_, reject) =>
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true }),
      ),
    ]);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new InvalidOutput(issue ? `${issue.path.join(".") || "(root)"}: ${issue.message}` : "unknown issue");
    }
    return parsed.data;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", onParentAbort);
  }
}

function classify(error: unknown): { outcome: AttemptOutcome; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof CallTimeout) return { outcome: "timeout", message };
  if (error instanceof InvalidOutput) return { outcome: "invalid", message };
  return { outcome: "error", message };
}

/* ------------------------------------------------------------------ */
/* Worker subgraph: attempt -> (retry with backoff)* -> fallback        */
/* ------------------------------------------------------------------ */

export type WorkerRoute = "done" | "retry" | "fallback";

/** After an attempt: finished, try again, or give up on the main model. */
export function routeAfterAttempt(state: WorkerStateType, limits: Limits): WorkerRoute {
  if (state.results[state.job.role]) return "done";
  return state.attemptNo < limits.maxAttempts ? "retry" : "fallback";
}

export function backoffDelay(nextAttempt: number, limits: Limits): number {
  return limits.backoffBaseMs * 2 ** (nextAttempt - 2);
}

export function buildWorkerGraph(deps: PipelineDeps) {
  const { llm, limits, now } = deps;

  /** Runs one model call for the job and records it, whatever happens. */
  async function tryCall(
    job: WorkerJob,
    attempt: number,
    kind: AttemptKind,
    config: LangGraphRunnableConfig,
  ): Promise<{ record: AttemptRecord; output: WorkerOutput | null }> {
    const startedAt = now();
    emit(config, { type: "attempt_started", role: job.role, round: job.round, attempt, kind, t: startedAt });
    const input = { role: job.role, brief: job.brief, briefId: job.briefId, task: job.task, round: job.round, feedback: job.feedback };
    let output: WorkerOutput | null = null;
    let outcome: AttemptOutcome = "ok";
    let error: string | null = null;
    try {
      output = await callModel(WorkerOutputSchema, limits.workerTimeoutMs, config.signal, (signal) =>
        kind === "primary" ? llm.work(input, { signal }) : llm.quickTake(input, { signal }),
      );
    } catch (e) {
      if (config.signal?.aborted) throw e;
      ({ outcome, message: error } = classify(e));
    }
    const record: AttemptRecord = { role: job.role, round: job.round, attempt, kind, outcome, error, startedAt, durationMs: now() - startedAt };
    emit(config, { type: "attempt_finished", record, t: now() });
    return { record, output };
  }

  const finish = (config: LangGraphRunnableConfig, result: WorkerResult) => {
    emit(config, { type: "worker_result", result, t: now() });
    return { [result.role]: result };
  };

  const attempt = async (state: WorkerStateType, config: LangGraphRunnableConfig) => {
    const { job } = state;
    const attemptNo = state.attemptNo + 1;
    const { record, output } = await tryCall(job, attemptNo, "primary", config);
    if (!output) return { attemptNo, lastError: record.error, attempts: [record] };
    const result: WorkerResult = { role: job.role, round: job.round, quality: "full", degraded: false, output, attempts: attemptNo, note: null };
    return { attemptNo, lastError: null, attempts: [record], results: finish(config, result) };
  };

  const backoff = async (state: WorkerStateType, config: LangGraphRunnableConfig) => {
    const nextAttempt = state.attemptNo + 1;
    const delayMs = backoffDelay(nextAttempt, limits);
    emit(config, { type: "backoff", role: state.job.role, round: state.job.round, nextAttempt, delayMs, t: now() });
    await sleep(delayMs, config.signal);
    return {};
  };

  const fallback = async (state: WorkerStateType, config: LangGraphRunnableConfig) => {
    const { job } = state;
    const attemptNo = state.attemptNo + 1;
    const { record, output } = await tryCall(job, attemptNo, "fallback", config);
    const why = `${limits.maxAttempts} attempts failed (last: ${state.lastError ?? "unknown error"})`;
    const result: WorkerResult = output
      ? { role: job.role, round: job.round, quality: "fallback", degraded: true, output, attempts: attemptNo, note: `${why}. This is the shorter fallback answer.` }
      : { role: job.role, round: job.round, quality: "stub", degraded: true, output: null, attempts: attemptNo, note: `${why}, and the fallback call failed too (${record.error}). No analysis was produced.` };
    return { attemptNo, attempts: [record], results: finish(config, result) };
  };

  return new StateGraph(WorkerState)
    .addNode("attempt", attempt)
    .addNode("backoff", backoff)
    .addNode("fallback", fallback)
    .addEdge(START, "attempt")
    .addConditionalEdges("attempt", (state) => routeAfterAttempt(state, limits), { done: END, retry: "backoff", fallback: "fallback" })
    .addEdge("backoff", "attempt")
    .addEdge("fallback", END)
    .compile();
}

/* ------------------------------------------------------------------ */
/* Top-level graph: planner -> three workers in parallel -> judge       */
/* ------------------------------------------------------------------ */

/** Fan out one `Send` per planned task. Each carries its own private job. */
export function dispatchPlan(state: PipelineStateType): Send[] {
  if (!state.plan) throw new Error("planner produced no plan");
  return state.plan.tasks.map(
    (task) => new Send(task.role, { job: { role: task.role, brief: state.brief, briefId: state.briefId, task, round: 0, feedback: null } satisfies WorkerJob }),
  );
}

/** After the judge: finish, reject, or send specific workers back for a revision. */
export function routeAfterJudge(state: PipelineStateType): "finalize" | "reject" | Send[] {
  const decision = state.decisions.at(-1);
  if (!decision || !state.plan) throw new Error("judge produced no decision");
  if (decision.verdict === "approve") return "finalize";
  if (decision.verdict === "reject") return "reject";
  return decision.revise.map((role) => {
    const task = state.plan!.tasks.find((t) => t.role === role)!;
    const feedback = decision.sections.find((s) => s.role === role)?.feedback || "Strengthen this section.";
    return new Send(role, { job: { role, brief: state.brief, briefId: state.briefId, task, round: state.round, feedback } satisfies WorkerJob });
  });
}

/** Tries for the planner and judge. More than a worker gets, because nothing can stand in for them. */
export const COORDINATOR_ATTEMPTS = 5;

export function buildPipeline(deps: PipelineDeps) {
  const { llm, limits, now } = deps;
  const worker = buildWorkerGraph(deps);
  /** The planner and judge get a longer deadline than a single worker call. */
  const coordinatorTimeoutMs = limits.workerTimeoutMs * 3;
  const retryPolicy = { maxAttempts: COORDINATOR_ATTEMPTS, initialInterval: limits.backoffBaseMs * 2, logWarning: false };

  const traced =
    <S, R>(node: NodeName, round: (state: S) => number, fn: (state: S, config: LangGraphRunnableConfig) => Promise<R>) =>
    async (state: S, config: LangGraphRunnableConfig): Promise<R> => {
      const startedAt = now();
      emit(config, { type: "node_started", node, round: round(state), t: startedAt });
      const out = await fn(state, config);
      emit(config, { type: "node_finished", node, round: round(state), t: now(), durationMs: now() - startedAt });
      return out;
    };

  const planner = traced("planner", () => 0, async (state: PipelineStateType, config) => {
    const plan = await callModel(PlanSchema, coordinatorTimeoutMs, config.signal, (signal) =>
      llm.plan({ brief: state.brief, briefId: state.briefId }, { signal }),
    );
    emit(config, { type: "plan", plan, t: now() });
    return { plan };
  });

  const judge = traced("judge", (s: PipelineStateType) => s.round, async (state: PipelineStateType, config) => {
    if (!state.plan) throw new Error("judge ran without a plan");
    const sections = sectionsFor(state.results);
    const assessment = await callModel(JudgeAssessmentSchema, coordinatorTimeoutMs, config.signal, (signal) =>
      llm.judge({ brief: state.brief, briefId: state.briefId, plan: state.plan!, round: state.round, sections }, { signal }),
    );
    const decision = decide(assessment, sections, state.round, limits);
    emit(config, { type: "decision", decision, t: now() });
    return { decisions: [decision], round: decision.verdict === "revise" ? state.round + 1 : state.round };
  });

  const finalize = traced("finalize", (s: PipelineStateType) => s.round, async (state: PipelineStateType, config) => {
    const decision = state.decisions.at(-1)!;
    const final: FinalOutput = {
      status: "approved",
      brief: state.brief,
      bottomLine: decision.bottomLine,
      sections: ROLES.flatMap((role) => {
        const r = state.results[role];
        return r?.output ? [{ role, quality: r.quality, summary: r.output.summary, findings: r.output.findings, recommendation: r.output.recommendation }] : [];
      }),
      caveats: ROLES.flatMap((role) => {
        const r = state.results[role];
        return r?.degraded ? [`${ROLE_LABEL[role]} is a fallback answer: ${r.note ?? "the main model call failed"}`] : [];
      }),
      scores: decision.scores,
      total: decision.total,
      threshold: decision.threshold,
      revisionRounds: state.round,
    };
    emit(config, { type: "final", final, t: now() });
    return { final };
  });

  const reject = traced("reject", (s: PipelineStateType) => s.round, async (state: PipelineStateType, config) => {
    const decision = state.decisions.at(-1)!;
    const stubbed = ROLES.filter((role) => state.results[role]?.quality === "stub");
    const final: FinalOutput = {
      status: "rejected",
      brief: state.brief,
      reasons: decision.reasons,
      sections: ROLES.map((role) => {
        const r = state.results[role];
        return { role, quality: r?.quality ?? "stub", attempts: r?.attempts ?? 0, note: r?.note ?? null };
      }),
      scores: decision.scores,
      total: decision.total,
      threshold: decision.threshold,
      revisionRounds: state.round,
      nextSteps: stubbed.length
        ? [`Check the model endpoint behind the ${stubbed.map((r) => ROLE_LABEL[r]).join(", ")} worker, then run again.`, "No brief was issued: a decision brief with a missing section is worse than none."]
        : ["Give the weak section more context or a narrower question, then run again.", "No brief was issued: the work did not meet the rubric after the allowed revision."],
    };
    emit(config, { type: "final", final, t: now() });
    return { final };
  });

  return new StateGraph(PipelineState)
    .addNode("planner", planner, { retryPolicy })
    // The same compiled subgraph is mounted once per role, so the three run as separate branches.
    .addNode("research", worker)
    .addNode("risk", worker)
    .addNode("cost", worker)
    .addNode("judge", judge, { retryPolicy })
    .addNode("finalize", finalize)
    .addNode("reject", reject)
    .addEdge(START, "planner")
    .addConditionalEdges("planner", dispatchPlan, [...ROLES])
    // Separate edges, not a join: on a revision round only some workers run, and the judge must still follow.
    .addEdge("research", "judge")
    .addEdge("risk", "judge")
    .addEdge("cost", "judge")
    .addConditionalEdges("judge", routeAfterJudge, ["finalize", "reject", ...ROLES])
    .addEdge("finalize", END)
    .addEdge("reject", END)
    .compile();
}

export type Pipeline = ReturnType<typeof buildPipeline>;
