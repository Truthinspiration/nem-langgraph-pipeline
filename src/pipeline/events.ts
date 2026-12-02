import type { AttemptKind, AttemptRecord, FinalOutput, JudgeDecision, Limits, Plan, Role, WorkerResult } from "./types";

/** Top-level graph nodes. The three worker nodes are named after their role. */
export type NodeName = "planner" | Role | "judge" | "finalize" | "reject";

/**
 * Everything the UI learns about a run. Nodes write these to LangGraph's custom
 * stream as they execute; the route forwards them as NDJSON. `t` is milliseconds
 * since the run started.
 */
export type PipelineEvent =
  | { type: "run_started"; runId: string; mode: "scripted" | "live"; model: string; brief: string; limits: Limits }
  | { type: "node_started"; node: NodeName; round: number; t: number }
  | { type: "node_finished"; node: NodeName; round: number; t: number; durationMs: number }
  | { type: "plan"; plan: Plan; t: number }
  | { type: "attempt_started"; role: Role; round: number; attempt: number; kind: AttemptKind; t: number }
  | { type: "attempt_finished"; record: AttemptRecord; t: number }
  | { type: "backoff"; role: Role; round: number; nextAttempt: number; delayMs: number; t: number }
  | { type: "worker_result"; result: WorkerResult; t: number }
  | { type: "decision"; decision: JudgeDecision; t: number }
  | { type: "final"; final: FinalOutput; t: number }
  | { type: "run_finished"; status: "approved" | "rejected" | "error"; durationMs: number }
  | { type: "error"; message: string; t: number };
