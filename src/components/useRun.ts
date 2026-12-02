"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FailureKind } from "@/llm/faults";
import type { PipelineEvent } from "@/pipeline/events";
import type { ScenarioId } from "@/pipeline/scenarios";
import type { Topology } from "@/pipeline/topology";
import type { Limits, Role } from "@/pipeline/types";
import { deriveView } from "@/pipeline/view";

export interface ServerInfo {
  mode: "scripted" | "live";
  model: string;
  limits: Limits;
  topology: Topology;
}

export interface RunOptions {
  briefId: string | null;
  brief: string | null;
  scenario: ScenarioId;
  role: Role;
  kind: FailureKind;
}

/** Loads the graph topology once, then streams runs from /api/run as NDJSON. */
export function useRun() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch("/api/graph")
      .then((r) => (r.ok ? (r.json() as Promise<ServerInfo>) : Promise.reject(new Error(`status ${r.status}`))))
      .then(setInfo)
      .catch(() => setInfoError("Could not load the graph from the server."));
  }, []);

  // A clock for in-flight bars and counters. It only ticks while a run is streaming.
  useEffect(() => {
    if (!running) return;
    const started = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - started), 80);
    return () => clearInterval(timer);
  }, [running]);

  const start = useCallback(async (options: RunOptions) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setEvents([]);
    setRequestError(null);
    setElapsed(0);
    setRunning(true);
    try {
      const response = await fetch("/api/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(options),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `The run could not start (status ${response.status}).`);
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        const batch = lines.filter(Boolean).map((line) => JSON.parse(line) as PipelineEvent);
        if (batch.length) setEvents((current) => current.concat(batch));
      }
    } catch (error) {
      if (!controller.signal.aborted) setRequestError(error instanceof Error ? error.message : "The run failed.");
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setRunning(false);
      }
    }
  }, []);

  const cancel = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setRunning(false);
  }, []);

  const view = useMemo(() => deriveView(events), [events]);
  /** Milliseconds since the run started, for drawing in-flight work. */
  const now = view.phase === "done" ? (view.durationMs ?? view.lastT) : Math.max(elapsed, view.lastT);

  return { info, infoError, view, running, requestError, start, cancel, now, hasRun: events.length > 0 };
}
