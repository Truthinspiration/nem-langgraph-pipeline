import type { FailureKind } from "@/llm/faults";
import { createScriptedModel } from "@/llm/scripted";
import type { LLM } from "@/llm/types";
import type { PipelineEvent } from "@/pipeline/events";
import { collectRun } from "@/pipeline/run";
import { faultPlanFor, type ScenarioId } from "@/pipeline/scenarios";
import { DEFAULT_LIMITS, type Limits, type Role } from "@/pipeline/types";

/** Real graph, real timers, just scaled down so a scenario takes tens of milliseconds. */
export const SCALE = 0.04;
export const FAST_LIMITS: Limits = { ...DEFAULT_LIMITS, backoffBaseMs: 4, workerTimeoutMs: 120 };

export interface RunOverrides {
  scenario?: ScenarioId;
  role?: Role;
  kind?: FailureKind;
  briefId?: string | null;
  llm?: LLM;
  limits?: Partial<Limits>;
  signal?: AbortSignal;
}

export function run(o: RunOverrides = {}): Promise<PipelineEvent[]> {
  return collectRun({
    runId: "test",
    brief: "Should a 12-person team move its self-hosted Postgres to a managed service?",
    briefId: o.briefId === undefined ? "managed-postgres" : o.briefId,
    llm: o.llm ?? createScriptedModel(SCALE),
    limits: { ...FAST_LIMITS, ...o.limits },
    faults: faultPlanFor(o.scenario ?? "happy", o.role ?? "risk", o.kind ?? "error"),
    latencyScale: SCALE,
    signal: o.signal,
  });
}

export const of = <T extends PipelineEvent["type"]>(events: PipelineEvent[], type: T) =>
  events.filter((e): e is Extract<PipelineEvent, { type: T }> => e.type === type);

export const attemptsOf = (events: PipelineEvent[], role: Role) => of(events, "attempt_finished").map((e) => e.record).filter((r) => r.role === role);
export const lastStatus = (events: PipelineEvent[]) => of(events, "run_finished")[0]?.status;
export const nodesRun = (events: PipelineEvent[]) => of(events, "node_started").map((e) => e.node);
