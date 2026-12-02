"use client";

import { ROLE_LABEL, RUBRIC, RUBRIC_HELP, type AttemptRecord, type FinalOutput, type Finding, type JudgeDecision } from "@/pipeline/types";
import type { RunView, TimelineEntry, WorkerView } from "@/pipeline/view";
import { seconds, STATUS_CLASS, STATUS_TEXT, TONE_CLASS } from "./status";

export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  if (!entries.length) return <p className="text-sm text-dim">Events appear here as the graph executes.</p>;
  return (
    <ol className="max-h-80 space-y-1.5 overflow-y-auto pr-1" aria-label="Run timeline">
      {entries.map((e, i) => (
        <li key={i} className="grid grid-cols-[3.25rem_0.5rem_4.25rem_1fr] items-baseline gap-2 text-[13px]">
          <span className="text-right font-mono text-xs tabular-nums text-dim">{(e.t / 1000).toFixed(2)}</span>
          <span className={`h-1.5 w-1.5 translate-y-[-1px] rounded-full ${TONE_CLASS[e.tone]}`} />
          <span className="font-mono text-xs text-dim">{e.who}</span>
          <span className="break-words leading-snug">{e.text}</span>
        </li>
      ))}
    </ol>
  );
}

const OUTCOME_CLASS: Record<AttemptRecord["outcome"], string> = { ok: "text-acid", error: "text-fail", timeout: "text-fail", invalid: "text-fail" };

function Findings({ findings }: { findings: Finding[] }) {
  return (
    <ul className="mt-1.5 space-y-2">
      {findings.map((f, i) => (
        <li key={i} className="border-l border-line pl-3 text-[13px] leading-relaxed">
          <p>{f.claim}</p>
          {f.evidence ? <p className="mt-0.5 text-dim">{f.evidence}</p> : <p className="mt-0.5 text-warn/90">No supporting evidence given.</p>}
        </li>
      ))}
    </ul>
  );
}

export function PlannerCard({ view }: { view: RunView }) {
  const c = view.coordinators.planner;
  return (
    <article className="panel p-4" aria-label="Planner">
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-mono text-sm">planner</h3>
        <span className={`chip ${STATUS_CLASS[c.status]}`}>{STATUS_TEXT[c.status]}</span>
      </header>
      {view.plan ? (
        <>
          <p className="mt-3 text-sm leading-relaxed">{view.plan.restatement}</p>
          <ul className="mt-3 space-y-2">
            {view.plan.tasks.map((t) => (
              <li key={t.role} className="grid grid-cols-[4.5rem_1fr] gap-2 text-[13px] leading-relaxed">
                <span className="font-mono text-xs leading-5 text-dim">{t.role}</span>
                <span>{t.question}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-3 text-sm text-dim">Breaks the brief into one task per specialist.</p>
      )}
    </article>
  );
}

export function WorkerCard({ worker, view }: { worker: WorkerView; view: RunView }) {
  const task = view.plan?.tasks.find((t) => t.role === worker.role);
  const output = worker.result?.output;
  const feedback = view.decisions.flatMap((d) => (d.verdict === "revise" && d.revise.includes(worker.role) ? [d.sections.find((s) => s.role === worker.role)?.feedback ?? ""] : [])).at(-1);
  return (
    <article className="panel p-4" aria-label={`${ROLE_LABEL[worker.role]} worker`}>
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-mono text-sm">{worker.role}</h3>
        <span className={`chip ${STATUS_CLASS[worker.status]}`}>{STATUS_TEXT[worker.status]}</span>
      </header>
      <p className="mt-3 text-[13px] leading-relaxed text-dim">{task ? task.question : "Waiting for the plan."}</p>

      {worker.attempts.length > 0 && (
        <div className="mt-3">
          <p className="label">Model calls</p>
          <ol className="mt-1.5 space-y-1">
            {worker.attempts.map((a, i) => (
              <li key={i} className="text-xs leading-relaxed">
                <div className="flex flex-wrap items-baseline gap-x-2 font-mono">
                  <span className="text-dim">{a.round > 0 ? `rev ${a.round} · ` : ""}{a.kind === "fallback" ? "fallback" : `attempt ${a.attempt}`}</span>
                  <span className={OUTCOME_CLASS[a.outcome]}>{a.outcome}</span>
                  <span className="tabular-nums text-dim">{a.durationMs} ms</span>
                </div>
                {a.error && <p className="break-words text-fail/90">{a.error}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}

      {feedback && (
        <div className="mt-3 rounded-md border border-info/40 p-2.5 text-xs leading-relaxed">
          <p className="label text-info">Judge feedback</p>
          <p className="mt-1">{feedback}</p>
        </div>
      )}

      {worker.result?.note && <p className={`mt-3 text-xs leading-relaxed ${worker.result.quality === "stub" ? "text-fail" : "text-warn"}`}>{worker.result.note}</p>}

      {output && (
        <details className="mt-3 group" open={worker.result?.quality !== "full"}>
          <summary className="cursor-pointer text-[13px] leading-relaxed">
            <span className="label mr-2">Output</span>
            {output.summary}
          </summary>
          <Findings findings={output.findings} />
          <p className="mt-2 text-[13px] leading-relaxed">
            <span className="label mr-2">Recommends</span>
            {output.recommendation || <span className="text-warn">No recommendation given.</span>}
          </p>
        </details>
      )}
    </article>
  );
}

function ScoreBars({ decision }: { decision: JudgeDecision }) {
  return (
    <dl className="space-y-2.5">
      {RUBRIC.map((c) => (
        <div key={c}>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-sm capitalize" title={RUBRIC_HELP[c]}>
              {c}
            </dt>
            <dd className={`font-mono text-sm tabular-nums ${decision.scores[c] < decision.floor ? "text-fail" : ""}`}>{decision.scores[c]}/5</dd>
          </div>
          <div className="mt-1 flex gap-0.5" aria-hidden>
            {[1, 2, 3, 4, 5].map((n) => (
              <span key={n} className={`h-1.5 flex-1 rounded-sm ${n <= decision.scores[c] ? (decision.scores[c] >= 4 ? "bg-acid" : decision.scores[c] >= decision.floor + 1 ? "bg-warn" : "bg-fail") : "bg-line"}`} />
            ))}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-dim">{decision.reasoning[c]}</p>
        </div>
      ))}
    </dl>
  );
}

const VERDICT_CLASS = { approve: "border-acid/50 text-acid", revise: "border-info/50 text-info", reject: "border-fail/50 text-fail" } as const;
const VERDICT_TEXT = { approve: "approved", revise: "revision requested", reject: "rejected" } as const;

export function JudgeCard({ view }: { view: RunView }) {
  const c = view.coordinators.judge;
  return (
    <article className="panel p-4" aria-label="Judge">
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-mono text-sm">judge</h3>
        <span className={`chip ${STATUS_CLASS[c.status]}`}>{STATUS_TEXT[c.status]}</span>
      </header>
      {view.decisions.length === 0 && (
        <p className="mt-3 text-sm text-dim">
          Scores the combined work on four criteria, 0 to 5 each. Approval needs {view.limits?.threshold ?? 16} of 20 with nothing below {view.limits?.floor ?? 2}.
        </p>
      )}
      <div className="mt-3 space-y-5">
        {view.decisions.map((d, i) => (
          <section key={i} className={i > 0 ? "border-t border-line pt-4" : ""}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="label">{d.round === 0 ? "First pass" : `After revision ${d.round}`}</span>
              <span className={`chip ${VERDICT_CLASS[d.verdict]}`}>{VERDICT_TEXT[d.verdict]}</span>
              <span className="ml-auto font-mono text-sm tabular-nums">
                {d.total}/20 <span className="text-dim">needs {d.threshold}</span>
              </span>
            </div>
            <div className="mt-3">
              <ScoreBars decision={d} />
            </div>
            <ul className="mt-3 space-y-1 text-[13px] leading-relaxed">
              {d.reasons.map((r, j) => (
                <li key={j}>{r}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </article>
  );
}

export function FinalCard({ final, durationMs }: { final: FinalOutput; durationMs: number | null }) {
  const approved = final.status === "approved";
  return (
    <article className={`panel p-5 ${approved ? "border-acid/50" : "border-fail/50"}`} aria-label="Outcome">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="label">{approved ? "Decision brief" : "Rejection report"}</h3>
        <span className={`chip ${approved ? "border-acid/50 text-acid" : "border-fail/50 text-fail"}`}>{final.status}</span>
        <span className="ml-auto font-mono text-xs tabular-nums text-dim">
          {final.total}/20 · {final.revisionRounds} revision{final.revisionRounds === 1 ? "" : "s"}
          {durationMs !== null ? ` · ${seconds(durationMs)}` : ""}
        </span>
      </header>
      <p className="mt-3 text-sm text-dim">{final.brief}</p>

      {final.status === "approved" ? (
        <>
          <p className="mt-3 text-[15px] leading-relaxed">{final.bottomLine}</p>
          {final.caveats.length > 0 && (
            <div className="mt-4 rounded-md border border-warn/40 p-3">
              <p className="label text-warn">Caveats</p>
              <ul className="mt-1 space-y-1 text-[13px] leading-relaxed">
                {final.caveats.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {final.sections.map((s) => (
              <section key={s.role}>
                <p className="label">
                  {ROLE_LABEL[s.role]}
                  {s.quality !== "full" && <span className="ml-2 text-warn">fallback</span>}
                </p>
                <p className="mt-1.5 text-[13px] leading-relaxed">{s.summary}</p>
                <p className="mt-2 text-[13px] leading-relaxed text-dim">{s.recommendation}</p>
              </section>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 text-[15px] leading-relaxed">No brief was issued. The judge did not accept the work.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <section>
              <p className="label">Why</p>
              <ul className="mt-1.5 space-y-1 text-[13px] leading-relaxed">
                {final.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </section>
            <section>
              <p className="label">Sections</p>
              <ul className="mt-1.5 space-y-1 text-[13px] leading-relaxed">
                {final.sections.map((s) => (
                  <li key={s.role}>
                    <span className="font-mono text-xs">{s.role}</span>{" "}
                    <span className={s.quality === "stub" ? "text-fail" : s.quality === "fallback" ? "text-warn" : "text-dim"}>
                      {s.quality === "stub" ? "no analysis" : s.quality} after {s.attempts} call{s.attempts === 1 ? "" : "s"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <p className="label">Next steps</p>
              <ul className="mt-1.5 space-y-1 text-[13px] leading-relaxed">
                {final.nextSteps.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </article>
  );
}

