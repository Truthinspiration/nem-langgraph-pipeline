"use client";

import { ROLES } from "@/pipeline/types";
import type { RunView } from "@/pipeline/view";
import { seconds } from "./status";

interface Bar {
  start: number;
  end: number;
  color: string;
  title: string;
  hollow?: boolean;
  live?: boolean;
}

const OUTCOME_COLOR = { ok: "var(--color-acid)", error: "var(--color-fail)", timeout: "var(--color-fail)", invalid: "var(--color-fail)" } as const;

/** One lane per agent on a shared time axis. Overlapping bars are work happening at the same time. */
export function Timing({ view, now }: { view: RunView; now: number }) {
  const total = Math.max(now, view.lastT, 1);
  const lanes: { name: string; bars: Bar[] }[] = [];

  const coordinator = (name: "planner" | "judge") =>
    view.coordinators[name].runs.map<Bar>((run) => ({
      start: run.startedAt,
      end: run.durationMs === null ? now : run.startedAt + run.durationMs,
      color: "var(--color-bone)",
      title: `${name}: ${seconds((run.durationMs ?? now - run.startedAt))}`,
      live: run.durationMs === null,
    }));

  lanes.push({ name: "planner", bars: coordinator("planner") });
  for (const role of ROLES) {
    const w = view.workers[role];
    const bars: Bar[] = w.attempts.map((a) => ({
      start: a.startedAt,
      end: a.startedAt + a.durationMs,
      color: a.kind === "fallback" && a.outcome === "ok" ? "var(--color-warn)" : OUTCOME_COLOR[a.outcome],
      title: `${role} ${a.kind === "fallback" ? "fallback call" : `attempt ${a.attempt}`}: ${a.outcome}, ${a.durationMs} ms`,
    }));
    for (const b of w.backoffs) {
      bars.push({ start: b.startedAt, end: Math.min(b.startedAt + b.delayMs, total), color: "var(--color-warn)", title: `${role} backoff: ${b.delayMs} ms`, hollow: true });
    }
    if (w.live) bars.push({ start: w.live.startedAt, end: now, color: "var(--color-info)", title: `${role}: in progress`, live: true });
    lanes.push({ name: role, bars });
  }
  lanes.push({ name: "judge", bars: coordinator("judge") });

  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div>
      <div className="space-y-1.5">
        {lanes.map((lane) => (
          <div key={lane.name} className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
            <span className="font-mono text-xs text-dim">{lane.name}</span>
            <div className="relative h-4 rounded-sm bg-ink-2">
              {lane.bars.map((bar, i) => (
                <span
                  key={i}
                  title={bar.title}
                  className={`absolute top-0 h-full rounded-sm ${bar.live ? "pulse" : ""}`}
                  style={{
                    left: `${(bar.start / total) * 100}%`,
                    width: `${Math.max(0.6, ((bar.end - bar.start) / total) * 100)}%`,
                    background: bar.hollow ? "transparent" : bar.color,
                    border: bar.hollow ? `1px dashed ${bar.color}` : undefined,
                    opacity: bar.hollow ? 0.9 : 0.85,
                  }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-[4.5rem_1fr] gap-2">
        <span />
        <div className="relative h-4 font-mono text-[10px] text-dim">
          {ticks.map((f) => (
            <span key={f} className="absolute" style={f === 1 ? { right: 0 } : { left: `${f * 100}%` }}>
              {seconds(total * f)}
            </span>
          ))}
        </div>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-dim">
        <Key color="var(--color-acid)" text="call succeeded" />
        <Key color="var(--color-fail)" text="call failed" />
        <Key color="var(--color-warn)" text="fallback call" />
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm border border-dashed border-warn" /> backoff
        </span>
      </p>
    </div>
  );
}

function Key({ color, text }: { color: string; text: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-4 rounded-sm" style={{ background: color }} /> {text}
    </span>
  );
}
