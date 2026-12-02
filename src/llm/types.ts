import type { Plan, ResultQuality, Role, WorkerOutput, WorkerTask } from "@/pipeline/types";

export interface CallOptions {
  /** Aborted on timeout or when the run is cancelled. Implementations must honour it. */
  signal: AbortSignal;
}

export interface PlanCall {
  brief: string;
  briefId: string | null;
}

export interface WorkerCall {
  role: Role;
  brief: string;
  briefId: string | null;
  task: WorkerTask;
  round: number;
  /** The judge's feedback when this is a revision. */
  feedback: string | null;
}

export interface JudgeCall {
  brief: string;
  briefId: string | null;
  plan: Plan;
  round: number;
  /** `degraded` tells the judge a section came from the fallback path. */
  sections: {
    role: Role;
    quality: ResultQuality;
    degraded: boolean;
    output: WorkerOutput | null;
  }[];
}

/**
 * The model boundary. Every method returns `unknown`: the pipeline validates
 * the value against a schema before trusting it, whichever implementation
 * produced it. Failures are injected by wrapping this interface (see faults.ts),
 * so an injected failure and a real one travel the same code path.
 */
export interface LLM {
  readonly info: { mode: "scripted" | "live"; model: string };
  plan(input: PlanCall, options: CallOptions): Promise<unknown>;
  work(input: WorkerCall, options: CallOptions): Promise<unknown>;
  /** A cheaper, shorter answer used by the fallback path. */
  quickTake(input: WorkerCall, options: CallOptions): Promise<unknown>;
  judge(input: JudgeCall, options: CallOptions): Promise<unknown>;
}

/** Resolves after `ms`, or rejects as soon as the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortReason(signal));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal!));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("aborted");
}
