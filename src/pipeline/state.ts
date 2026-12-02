import { Annotation } from "@langchain/langgraph";
import type {
  AttemptRecord,
  FinalOutput,
  JudgeDecision,
  Plan,
  Role,
  WorkerResult,
  WorkerTask,
} from "./types";

/* Reducers. Three workers write to the same state keys in one superstep, so
 * these keys need a rule for merging concurrent writes. Without a reducer
 * LangGraph raises InvalidUpdateError on the second write. */

/** Later rounds replace a role's earlier result; other roles are untouched. */
export function mergeResults(
  current: Partial<Record<Role, WorkerResult>>,
  update: Partial<Record<Role, WorkerResult>>,
): Partial<Record<Role, WorkerResult>> {
  return { ...current, ...update };
}

/** Append-only log. Nothing is ever dropped, including failed attempts. */
export function appendAll<T>(current: T[], update: T[]): T[] {
  return update.length === 0 ? current : current.concat(update);
}

/** State of the top-level graph. */
export const PipelineState = Annotation.Root({
  brief: Annotation<string>(),
  /** Set for preset briefs; lets the scripted model find its content. */
  briefId: Annotation<string | null>({ reducer: (_, next) => next, default: () => null }),
  plan: Annotation<Plan | null>({ reducer: (_, next) => next, default: () => null }),
  results: Annotation<Partial<Record<Role, WorkerResult>>>({
    reducer: mergeResults,
    default: () => ({}),
  }),
  attempts: Annotation<AttemptRecord[]>({ reducer: appendAll, default: () => [] }),
  decisions: Annotation<JudgeDecision[]>({ reducer: appendAll, default: () => [] }),
  /** Revision rounds completed so far. */
  round: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  final: Annotation<FinalOutput | null>({ reducer: (_, next) => next, default: () => null }),
});
export type PipelineStateType = typeof PipelineState.State;

/** What a worker is asked to do. Delivered by `Send`, private to the worker subgraph. */
export interface WorkerJob {
  role: Role;
  brief: string;
  briefId: string | null;
  task: WorkerTask;
  round: number;
  /** The judge's feedback, on a revision round. */
  feedback: string | null;
}

/**
 * State of one worker subgraph. `attempts` and `results` share their names and
 * reducers with the parent, so they flow back up when the subgraph finishes.
 * Everything else is private to the worker.
 */
export const WorkerState = Annotation.Root({
  job: Annotation<WorkerJob>(),
  attemptNo: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  lastError: Annotation<string | null>({ reducer: (_, next) => next, default: () => null }),
  attempts: Annotation<AttemptRecord[]>({ reducer: appendAll, default: () => [] }),
  results: Annotation<Partial<Record<Role, WorkerResult>>>({
    reducer: mergeResults,
    default: () => ({}),
  }),
});
export type WorkerStateType = typeof WorkerState.State;
