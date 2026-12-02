import { currentMode, limitsFor } from "@/llm";
import { readTopology } from "@/pipeline/topology";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The graph as LangGraph reports it, plus which model is active. */
export async function GET() {
  const mode = currentMode();
  return Response.json({ ...mode, limits: limitsFor(mode.mode), topology: await readTopology() }, { headers: { "cache-control": "no-store" } });
}
