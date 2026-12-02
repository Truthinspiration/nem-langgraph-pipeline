"use client";

import { ROLES } from "@/pipeline/types";
import { Controls } from "./Controls";
import { GraphView } from "./GraphView";
import { FinalCard, JudgeCard, PlannerCard, Timeline, WorkerCard } from "./Panels";
import { seconds } from "./status";
import { Timing } from "./Timing";
import { useRun } from "./useRun";

export function Workspace() {
  const { info, infoError, view, running, requestError, start, cancel, now, hasRun } = useRun();

  const badge = !info
    ? { dot: "bg-dim", text: infoError ?? "Connecting to the pipeline" }
    : info.mode === "live"
      ? { dot: "bg-acid", text: `Live model (${info.model}): every agent calls Claude; the graph, retries and judging are LangGraph execution.` }
      : { dot: "bg-info", text: "Scripted model (no API key): the graph, parallelism, retries and judging are real LangGraph execution; the planner and worker text is pre-authored." };

  const state = running ? "running" : view.outcome ?? "idle";

  return (
    <div>
      <p className="chip max-w-full whitespace-normal py-1 text-dim" role="status">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${badge.dot}`} />
        {badge.text}
      </p>

      <div className="mt-6 grid gap-5 lg:grid-cols-[19rem_1fr]">
        <div className="lg:sticky lg:top-4 lg:self-start">
          <Controls mode={info?.mode ?? null} running={running} onRun={start} onCancel={cancel} />
        </div>

        <div className="min-w-0 space-y-5">
          {requestError && (
            <div className="panel border-fail/50 p-4 text-sm text-fail" role="alert">
              {requestError}
            </div>
          )}
          {view.error && view.phase === "done" && (
            <div className="panel border-fail/50 p-4 text-sm text-fail" role="alert">
              The run stopped with an error: {view.error}
            </div>
          )}

          <section className="panel p-4" aria-label="Graph">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="label">Graph, read from the compiled LangGraph</h2>
              <span className="font-mono text-xs tabular-nums text-dim" data-testid="run-state" data-state={state}>
                {state}
                {hasRun ? ` · ${seconds(now)}` : ""}
              </span>
            </div>
            {info ? (
              <GraphView topology={info.topology} view={view} now={now} />
            ) : (
              <div className="flex h-64 items-center justify-center text-sm text-dim">{infoError ?? "Loading the graph"}</div>
            )}
          </section>

          {view.final && <FinalCard final={view.final} durationMs={view.durationMs} />}

          <section className="panel p-4" aria-label="Timing">
            <h2 className="label mb-3">Timing, one lane per agent</h2>
            {hasRun ? (
              <Timing view={view} now={now} />
            ) : (
              <p className="text-sm text-dim">Run the pipeline to see the three workers overlap in time, with each retry and backoff on its own lane.</p>
            )}
          </section>

          <div className="grid gap-5 xl:grid-cols-2">
            <PlannerCard view={view} />
            <JudgeCard view={view} />
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            {ROLES.map((role) => (
              <WorkerCard key={role} worker={view.workers[role]} view={view} />
            ))}
          </div>

          <section className="panel p-4" aria-label="Timeline">
            <h2 className="label mb-3">Timeline</h2>
            <Timeline entries={view.timeline} />
          </section>
        </div>
      </div>
    </div>
  );
}
