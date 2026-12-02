"use client";

import type { GraphShape, Topology } from "@/pipeline/topology";
import { ROLES, type Limits, type Role } from "@/pipeline/types";
import type { RunView, Status, WorkerView } from "@/pipeline/view";
import { isBusy, seconds, STATUS_COLOR, STATUS_TEXT } from "./status";

/* Coordinates only. Which nodes and edges exist comes from the compiled graph
 * (the `topology` prop); this file decides where to put them. */
const W = 760;
const H = 580;
const GROUP = { y: 96, h: 256, w: 224 };
const groupX = (i: number) => 22 + i * 246;
const centre = (i: number) => groupX(i) + GROUP.w / 2;
const BOTTOM = GROUP.y + GROUP.h;

interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
}
const OUTER: Record<string, Box> = {
  planner: { cx: 380, cy: 40, w: 150, h: 40 },
  judge: { cx: 380, cy: 432, w: 150, h: 40 },
  finalize: { cx: 250, cy: 536, w: 132, h: 38 },
  reject: { cx: 510, cy: 536, w: 132, h: 38 },
};
const inner = (cx: number): Record<string, Box> => ({
  attempt: { cx, cy: 168, w: 104, h: 34 },
  backoff: { cx: cx + 64, cy: 238, w: 80, h: 30 },
  fallback: { cx: cx - 62, cy: 298, w: 84, h: 30 },
});

function outerPath(source: string, target: string): string | null {
  const si = ROLES.indexOf(source as Role);
  const ti = ROLES.indexOf(target as Role);
  if (source === "planner" && ti >= 0) return `M380,60 C380,80 ${centre(ti)},74 ${centre(ti)},${GROUP.y}`;
  if (si >= 0 && target === "judge") {
    const x = 380 + (si - 1) * 34 - 8;
    return `M${centre(si) - 5},${BOTTOM} C${centre(si) - 5},${BOTTOM + 36} ${x},${BOTTOM + 28} ${x},412`;
  }
  if (source === "judge" && ti >= 0) {
    const x = 380 + (ti - 1) * 34 + 8;
    return `M${x},412 C${x},${BOTTOM + 28} ${centre(ti) + 14},${BOTTOM + 36} ${centre(ti) + 14},${BOTTOM}`;
  }
  if (source === "judge" && target === "finalize") return "M350,452 C350,486 250,484 250,517";
  if (source === "judge" && target === "reject") return "M410,452 C410,486 510,484 510,517";
  const a = OUTER[source];
  const b = OUTER[target];
  return a && b ? `M${a.cx},${a.cy + a.h / 2} L${b.cx},${b.cy - b.h / 2}` : null;
}

function innerPath(cx: number, source: string, target: string): string | null {
  const key = `${source}->${target}`;
  switch (key) {
    case "__start__->attempt":
      return `M${cx},${GROUP.y} L${cx},151`;
    case "attempt->backoff":
      return `M${cx + 34},185 C${cx + 50},196 ${cx + 58},206 ${cx + 58},223`;
    case "backoff->attempt":
      return `M${cx + 84},223 C${cx + 92},192 ${cx + 80},170 ${cx + 52},168`;
    case "attempt->fallback":
      return `M${cx - 36},185 C${cx - 62},200 ${cx - 62},250 ${cx - 62},283`;
    case "attempt->__end__":
      return `M${cx},185 L${cx},${BOTTOM}`;
    case "fallback->__end__":
      return `M${cx - 62},313 C${cx - 62},338 ${cx - 5},330 ${cx - 5},${BOTTOM}`;
    default: {
      const boxes = inner(cx);
      const a = boxes[source];
      const b = boxes[target];
      return a && b ? `M${a.cx},${a.cy} L${b.cx},${b.cy}` : null;
    }
  }
}

type EdgeKind = "normal" | "retry" | "fallback" | "revision" | "reject";
function edgeKind(source: string, target: string, innerEdge: boolean): EdgeKind {
  if (innerEdge) {
    if (source === "backoff" || target === "backoff") return "retry";
    if (source === "fallback" || target === "fallback") return "fallback";
    return "normal";
  }
  if (source === "judge" && ROLES.includes(target as Role)) return "revision";
  if (target === "reject" || source === "reject") return "reject";
  return "normal";
}
const EDGE_COLOR: Record<EdgeKind, string> = {
  normal: "var(--color-acid)",
  retry: "var(--color-warn)",
  fallback: "var(--color-warn)",
  revision: "var(--color-info)",
  reject: "var(--color-fail)",
};

function Edge({ d, taken, flowing, kind, conditional }: { d: string; taken: boolean; flowing: boolean; kind: EdgeKind; conditional: boolean }) {
  return (
    <path
      d={d}
      fill="none"
      stroke={taken ? EDGE_COLOR[kind] : "var(--color-line)"}
      strokeWidth={taken ? 1.75 : 1}
      strokeDasharray={!taken && conditional ? "3 4" : undefined}
      className={flowing ? "flow" : undefined}
      markerEnd="url(#arrow)"
    />
  );
}

function NodeBox({ box, name, status, sub, small }: { box: Box; name: string; status: Status; sub?: string; small?: boolean }) {
  const busy = isBusy(status);
  return (
    <g opacity={status === "skipped" ? 0.45 : 1}>
      <rect
        x={box.cx - box.w / 2}
        y={box.cy - box.h / 2}
        width={box.w}
        height={box.h}
        rx={8}
        fill="var(--color-ink-2)"
        stroke={STATUS_COLOR[status]}
        strokeWidth={status === "idle" || status === "skipped" ? 1 : 1.75}
        className={busy ? "pulse" : undefined}
      />
      <text x={box.cx} y={box.cy + (sub ? -2 : 4)} textAnchor="middle" fill="var(--color-bone)" fontSize={small ? 11.5 : 13} fontFamily="var(--font-mono)">
        {name}
      </text>
      {sub && (
        <text x={box.cx} y={box.cy + 12} textAnchor="middle" fill={status === "idle" ? "var(--color-dim)" : STATUS_COLOR[status]} fontSize={10} fontFamily="var(--font-mono)">
          {sub}
        </text>
      )}
    </g>
  );
}

function innerStatus(worker: WorkerView, node: string): Status {
  if (worker.active === node) return node === "attempt" ? (worker.status === "retrying" ? "retrying" : "running") : node === "backoff" ? "retrying" : "fallback";
  if (node === "attempt") {
    const last = worker.attempts.filter((a) => a.kind === "primary").at(-1);
    if (!last) return "idle";
    return last.outcome === "ok" ? "succeeded" : "failed";
  }
  if (node === "backoff") return worker.edges.has("attempt->backoff") ? "degraded" : "idle";
  if (node === "fallback") {
    const call = worker.attempts.find((a) => a.kind === "fallback" && a.round === (worker.result?.round ?? a.round));
    if (!call || !worker.edges.has("attempt->fallback")) return "idle";
    return call.outcome === "ok" ? "degraded" : "failed";
  }
  return "idle";
}

function workerSub(worker: WorkerView, limits: Limits | null, now: number): string {
  const max = limits?.maxAttempts ?? 3;
  // Kept short: the label shares the top-left corner of the group with an edge.
  if (worker.active === "backoff" && worker.backoff) return `backoff ${worker.backoff.delayMs} ms`;
  if (worker.live) return worker.live.kind === "fallback" ? "fallback call" : `try ${worker.live.attempt}/${max} · ${seconds(Math.max(0, now - worker.live.startedAt))}`;
  if (worker.result) {
    const n = worker.result.attempts;
    return `${worker.result.quality === "full" ? "ok" : worker.result.quality} · ${n} call${n === 1 ? "" : "s"}`;
  }
  return STATUS_TEXT[worker.status];
}

function WorkerGroup({ index, worker, shape, limits, now }: { index: number; worker: WorkerView; shape: GraphShape; limits: Limits | null; now: number }) {
  const x = groupX(index);
  const cx = centre(index);
  const boxes = inner(cx);
  return (
    <g opacity={worker.status === "skipped" ? 0.45 : 1}>
      <rect x={x} y={GROUP.y} width={GROUP.w} height={GROUP.h} rx={10} fill="var(--color-panel)" stroke={STATUS_COLOR[worker.status]} strokeWidth={worker.status === "idle" ? 1 : 1.5} />
      <text x={x + 12} y={GROUP.y + 20} fill="var(--color-bone)" fontSize={13} fontFamily="var(--font-mono)">
        {worker.role}
      </text>
      <text x={x + 12} y={GROUP.y + 35} fill={worker.status === "idle" ? "var(--color-dim)" : STATUS_COLOR[worker.status]} fontSize={10} fontFamily="var(--font-mono)">
        {workerSub(worker, limits, now)}
      </text>
      {shape.edges.map((e) => {
        const d = innerPath(cx, e.source, e.target);
        if (!d) return null;
        const key = `${e.source}->${e.target}`;
        const taken = worker.edges.has(key);
        return <Edge key={key} d={d} taken={taken} flowing={taken && worker.active === e.target} kind={edgeKind(e.source, e.target, true)} conditional={e.conditional} />;
      })}
      {shape.nodes
        .filter((n) => !n.startsWith("__"))
        .map((n) => {
          const box = boxes[n] ?? { cx, cy: 320, w: 90, h: 28 };
          return <NodeBox key={n} box={box} name={n} status={innerStatus(worker, n)} small />;
        })}
      <circle cx={cx - 2} cy={BOTTOM} r={3} fill="var(--color-panel)" stroke={worker.result ? STATUS_COLOR[worker.status] : "var(--color-line)"} />
    </g>
  );
}

function coordinatorSub(view: RunView, node: "planner" | "judge" | "finalize" | "reject", now: number): string {
  const c = view.coordinators[node];
  const run = c.runs.at(-1);
  if (!run) return STATUS_TEXT[c.status];
  if (run.durationMs === null) return `running · ${seconds(Math.max(0, now - run.startedAt))}`;
  if (node === "judge") {
    const d = view.decisions.at(-1);
    return d ? `${d.verdict} · ${d.total}/20` : "done";
  }
  return seconds(run.durationMs);
}

export function GraphView({ topology, view, now }: { topology: Topology; view: RunView; now: number }) {
  const outerNodes = topology.pipeline.nodes.filter((n) => !n.startsWith("__"));
  const describe = `Pipeline graph. ${outerNodes.join(", ")}. Current state: ${ROLES.map((r) => `${r} ${view.workers[r].status}`).join(", ")}, judge ${view.coordinators.judge.status}.`;
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto block h-auto w-full min-w-[640px] max-w-[820px]" role="img" aria-label={describe}>
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0.5 L7.5,4 L0,7.5 z" fill="context-stroke" />
          </marker>
        </defs>

        {topology.pipeline.edges.map((e) => {
          const d = outerPath(e.source, e.target);
          if (!d || e.source.startsWith("__") || e.target.startsWith("__")) return null;
          const key = `${e.source}->${e.target}`;
          const taken = view.edges.has(key);
          const targetBusy = ROLES.includes(e.target as Role)
            ? isBusy(view.workers[e.target as Role].status)
            : view.coordinators[e.target as "judge"]?.status === "running";
          return <Edge key={key} d={d} taken={taken} flowing={taken && Boolean(targetBusy)} kind={edgeKind(e.source, e.target, false)} conditional={e.conditional} />;
        })}

        {outerNodes.map((n) => {
          const roleIndex = ROLES.indexOf(n as Role);
          if (roleIndex >= 0) return <WorkerGroup key={n} index={roleIndex} worker={view.workers[n as Role]} shape={topology.worker} limits={view.limits} now={now} />;
          const key = n as "planner" | "judge" | "finalize" | "reject";
          const box = OUTER[n];
          if (!box || !view.coordinators[key]) return null;
          const status: Status = n === "reject" && view.coordinators.reject.status === "succeeded" ? "failed" : view.coordinators[key].status;
          return <NodeBox key={n} box={box} name={n} status={status} sub={coordinatorSub(view, key, now)} />;
        })}
      </svg>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-dim" aria-label="Legend">
        {(
          [
            ["var(--color-acid)", "path taken"],
            ["var(--color-warn)", "retry or fallback"],
            ["var(--color-info)", "running, or sent back for revision"],
            ["var(--color-fail)", "failed or rejected"],
          ] as const
        ).map(([color, text]) => (
          <li key={text} className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4" style={{ background: color }} />
            {text}
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-dim" />
          conditional edge, not taken
        </li>
      </ul>
    </div>
  );
}
