import { withFaults, type FaultPlan } from "@/llm/faults";
import type { LLM } from "@/llm/types";
import type { PipelineEvent } from "./events";
import { buildPipeline } from "./graph";
import type { Limits } from "./types";

export interface RunInput {
  runId: string;
  brief: string;
  briefId: string | null;
  llm: LLM;
  limits: Limits;
  faults: FaultPlan | null;
  /** Scales injected-fault latency; tests set it to 0. */
  latencyScale?: number;
  signal?: AbortSignal;
}

/**
 * Runs the graph and yields its events in order. Every event except the first and
 * last is written by a graph node to LangGraph's custom stream; this function only
 * forwards them. A crash inside the graph ends the stream with an error event
 * instead of an exception.
 */
export async function* runPipeline(input: RunInput): AsyncGenerator<PipelineEvent> {
  const started = Date.now();
  const now = () => Date.now() - started;
  const llm = withFaults(input.llm, input.faults, input.latencyScale ?? 1);
  const graph = buildPipeline({ llm, limits: input.limits, now });

  yield { type: "run_started", runId: input.runId, mode: llm.info.mode, model: llm.info.model, brief: input.brief, limits: input.limits };

  let status: "approved" | "rejected" | "error" = "error";
  try {
    const stream = await graph.stream(
      { brief: input.brief, briefId: input.briefId },
      { streamMode: "custom", subgraphs: true, signal: input.signal, recursionLimit: 40 },
    );
    for await (const [, chunk] of stream) {
      const event = chunk as PipelineEvent;
      if (event.type === "final") status = event.final.status;
      yield event;
    }
  } catch (error) {
    status = "error";
    const message = input.signal?.aborted ? "The run was cancelled." : error instanceof Error ? error.message : String(error);
    yield { type: "error", message, t: now() };
  }
  yield { type: "run_finished", status, durationMs: now() };
}

/** Collects a whole run. Convenient for tests and scripts. */
export async function collectRun(input: RunInput): Promise<PipelineEvent[]> {
  const events: PipelineEvent[] = [];
  for await (const event of runPipeline(input)) events.push(event);
  return events;
}
