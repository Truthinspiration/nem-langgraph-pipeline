import type { NodeName, PipelineEvent } from "./events";
import type { AttemptKind, AttemptRecord, FinalOutput, JudgeDecision, Limits, Plan, Role, WorkerResult } from "./types";
import { ROLE_LABEL, ROLES } from "./types";

export type Status = "idle" | "running" | "retrying" | "fallback" | "succeeded" | "degraded" | "failed" | "skipped";
export type Tone = "neutral" | "ok" | "warn" | "fail" | "info";

export interface WorkerView {
  role: Role;
  status: Status;
  /** The inner node executing right now. */
  active: "attempt" | "backoff" | "fallback" | null;
  attempts: AttemptRecord[];
  live: { attempt: number; kind: AttemptKind; round: number; startedAt: number } | null;
  backoff: { startedAt: number; delayMs: number; nextAttempt: number } | null;
  backoffs: { startedAt: number; delayMs: number; round: number }[];
  /** Latest result; earlier rounds are in `history`. */
  result: WorkerResult | null;
  history: WorkerResult[];
  /** Inner edges traversed, as "source->target". */
  edges: Set<string>;
}

export interface CoordinatorView {
  status: Status;
  runs: { round: number; startedAt: number; durationMs: number | null }[];
}

export interface TimelineEntry {
  t: number;
  tone: Tone;
  who: string;
  text: string;
}

export interface RunView {
  phase: "idle" | "running" | "done";
  outcome: "approved" | "rejected" | "error" | null;
  mode: "scripted" | "live" | null;
  model: string | null;
  brief: string | null;
  limits: Limits | null;
  plan: Plan | null;
  coordinators: Record<Exclude<NodeName, Role>, CoordinatorView>;
  workers: Record<Role, WorkerView>;
  decisions: JudgeDecision[];
  final: FinalOutput | null;
  error: string | null;
  /** Top-level edges traversed, as "source->target". */
  edges: Set<string>;
  timeline: TimelineEntry[];
  /** Time of the last event, ms since the run started. */
  lastT: number;
  durationMs: number | null;
}

const emptyWorker = (role: Role): WorkerView => ({
  role,
  status: "idle",
  active: null,
  attempts: [],
  live: null,
  backoff: null,
  backoffs: [],
  result: null,
  history: [],
  edges: new Set(),
});
const emptyCoordinator = (): CoordinatorView => ({ status: "idle", runs: [] });

export function emptyView(): RunView {
  return {
    phase: "idle",
    outcome: null,
    mode: null,
    model: null,
    brief: null,
    limits: null,
    plan: null,
    coordinators: { planner: emptyCoordinator(), judge: emptyCoordinator(), finalize: emptyCoordinator(), reject: emptyCoordinator() },
    workers: { research: emptyWorker("research"), risk: emptyWorker("risk"), cost: emptyWorker("cost") },
    decisions: [],
    final: null,
    error: null,
    edges: new Set(),
    timeline: [],
    lastT: 0,
    durationMs: null,
  };
}

const isRole = (node: NodeName): node is Role => (ROLES as readonly string[]).includes(node);
const OUTCOME_TEXT = { ok: "succeeded", error: "failed", timeout: "timed out", invalid: "returned malformed output" } as const;

/** Folds the event stream into what the UI shows. Pure, so the same events always draw the same screen. */
export function deriveView(events: PipelineEvent[]): RunView {
  const view = emptyView();
  const log = (t: number, tone: Tone, who: string, text: string) => view.timeline.push({ t, tone, who, text });

  for (const event of events) {
    if ("t" in event) view.lastT = Math.max(view.lastT, event.t);
    switch (event.type) {
      case "run_started":
        view.phase = "running";
        view.mode = event.mode;
        view.model = event.model;
        view.brief = event.brief;
        view.limits = event.limits;
        log(0, "neutral", "run", `Run started with the ${event.mode === "live" ? event.model : "scripted"} model.`);
        break;

      case "node_started": {
        if (isRole(event.node)) break;
        const c = view.coordinators[event.node];
        c.status = "running";
        c.runs.push({ round: event.round, startedAt: event.t, durationMs: null });
        if (event.node === "planner") view.edges.add("__start__->planner");
        if (event.node === "judge") for (const role of ROLES) if (view.workers[role].result) view.edges.add(`${role}->judge`);
        if (event.node === "finalize" || event.node === "reject") view.edges.add(`judge->${event.node}`);
        log(event.t, "info", event.node, event.node === "judge" && event.round > 0 ? "Judging the revised work." : `${label(event.node)} started.`);
        break;
      }
      case "node_finished": {
        if (isRole(event.node)) break;
        const c = view.coordinators[event.node];
        c.status = "succeeded";
        const run = c.runs.at(-1);
        if (run) run.durationMs = event.durationMs;
        if (event.node === "finalize" || event.node === "reject") view.edges.add(`${event.node}->__end__`);
        break;
      }
      case "plan":
        view.plan = event.plan;
        log(event.t, "ok", "planner", `Plan ready: ${event.plan.tasks.length} tasks, dispatched in parallel.`);
        break;

      case "attempt_started": {
        const w = view.workers[event.role];
        w.live = { attempt: event.attempt, kind: event.kind, round: event.round, startedAt: event.t };
        w.backoff = null;
        if (event.kind === "fallback") {
          w.status = "fallback";
          w.active = "fallback";
          w.edges.add("attempt->fallback");
          log(event.t, "warn", event.role, "Retries exhausted. Taking the fallback path.");
        } else {
          w.active = "attempt";
          w.status = event.attempt > 1 ? "retrying" : "running";
          if (event.attempt === 1) {
            w.edges.clear();
            w.edges.add("__start__->attempt");
            view.edges.add(`${event.round === 0 ? "planner" : "judge"}->${event.role}`);
            log(event.t, "info", event.role, event.round === 0 ? "Started." : `Revision ${event.round} started with the judge's feedback.`);
          } else {
            w.edges.add("backoff->attempt");
            log(event.t, "warn", event.role, `Retry: attempt ${event.attempt}.`);
          }
        }
        break;
      }
      case "attempt_finished": {
        const w = view.workers[event.record.role];
        w.attempts.push(event.record);
        w.live = null;
        const { record } = event;
        const what = record.kind === "fallback" ? "Fallback call" : `Attempt ${record.attempt}`;
        log(event.t, record.outcome === "ok" ? "ok" : "fail", record.role, `${what} ${OUTCOME_TEXT[record.outcome]} in ${record.durationMs} ms${record.error ? `: ${record.error}` : "."}`);
        break;
      }
      case "backoff": {
        const w = view.workers[event.role];
        w.status = "retrying";
        w.active = "backoff";
        w.backoff = { startedAt: event.t, delayMs: event.delayMs, nextAttempt: event.nextAttempt };
        w.backoffs.push({ startedAt: event.t, delayMs: event.delayMs, round: event.round });
        w.edges.add("attempt->backoff");
        log(event.t, "warn", event.role, `Backing off ${event.delayMs} ms before attempt ${event.nextAttempt}.`);
        break;
      }
      case "worker_result": {
        const w = view.workers[event.result.role];
        if (w.result) w.history.push(w.result);
        w.result = event.result;
        w.active = null;
        w.status = event.result.quality === "full" ? "succeeded" : event.result.quality === "fallback" ? "degraded" : "failed";
        w.edges.add(event.result.quality === "full" ? "attempt->__end__" : "fallback->__end__");
        if (event.result.quality === "fallback") log(event.t, "warn", event.result.role, "Finished with a degraded fallback answer.");
        if (event.result.quality === "stub") log(event.t, "fail", event.result.role, "Fallback failed too. No analysis produced.");
        break;
      }
      case "decision": {
        view.decisions.push(event.decision);
        const d = event.decision;
        const tone: Tone = d.verdict === "approve" ? "ok" : d.verdict === "revise" ? "warn" : "fail";
        const what = d.verdict === "approve" ? "Approved" : d.verdict === "revise" ? `Revision requested from ${d.revise.map((r) => ROLE_LABEL[r]).join(", ")}` : "Rejected";
        log(event.t, tone, "judge", `${what}. Score ${d.total}/20, threshold ${d.threshold}.`);
        break;
      }
      case "final":
        view.final = event.final;
        break;
      case "error":
        view.error = event.message;
        log(event.t, "fail", "run", event.message);
        break;
      case "run_finished":
        view.phase = "done";
        view.outcome = event.status;
        view.durationMs = event.durationMs;
        view.lastT = Math.max(view.lastT, event.durationMs);
        for (const key of ["planner", "judge", "finalize", "reject"] as const) {
          const c = view.coordinators[key];
          if (c.status === "idle") c.status = "skipped";
          if (c.status === "running") c.status = "failed";
        }
        for (const role of ROLES) {
          const w = view.workers[role];
          if (w.status === "idle") w.status = "skipped";
          if (w.status === "running" || w.status === "retrying" || w.status === "fallback") w.status = "failed";
          w.active = null;
          w.live = null;
        }
        log(event.durationMs, event.status === "approved" ? "ok" : "fail", "run", `Run finished: ${event.status} in ${(event.durationMs / 1000).toFixed(1)} s.`);
        break;
    }
  }
  return view;
}

function label(node: Exclude<NodeName, Role>): string {
  return { planner: "Planner", judge: "Judge", finalize: "Finalize", reject: "Reject" }[node];
}
