import { createScriptedModel } from "@/llm/scripted";
import { buildPipeline, buildWorkerGraph } from "./graph";
import { DEFAULT_LIMITS } from "./types";

export interface TopologyEdge {
  source: string;
  target: string;
  conditional: boolean;
  /** The routing key for a conditional edge, when LangGraph reports one. */
  label: string | null;
}
export interface GraphShape {
  nodes: string[];
  edges: TopologyEdge[];
}
export interface Topology {
  /** The top-level graph: planner, one node per worker, judge, finalize, reject. */
  pipeline: GraphShape;
  /** The subgraph mounted at each worker node. */
  worker: GraphShape;
  /** Mermaid source for the whole graph with subgraphs expanded. */
  mermaid: string;
}

type Drawable = { nodes: Record<string, unknown>; edges: { source: string; target: string; conditional?: boolean; data?: unknown }[] };

const shape = (g: Drawable): GraphShape => ({
  nodes: Object.keys(g.nodes),
  edges: g.edges.map((e) => ({ source: e.source, target: e.target, conditional: Boolean(e.conditional), label: typeof e.data === "string" ? e.data : null })),
});

/**
 * Reads the node and edge lists out of the compiled graphs. The UI draws from this,
 * so the picture cannot drift from the code: add a node or an edge in graph.ts and
 * it appears on screen.
 */
export async function readTopology(): Promise<Topology> {
  const deps = { llm: createScriptedModel(0), limits: DEFAULT_LIMITS, now: () => 0 };
  const pipeline = buildPipeline(deps);
  const worker = buildWorkerGraph(deps);
  return {
    pipeline: shape(await pipeline.getGraphAsync()),
    worker: shape(await worker.getGraphAsync()),
    mermaid: (await pipeline.getGraphAsync({ xray: true })).drawMermaid(),
  };
}
