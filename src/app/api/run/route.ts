import { randomUUID } from "node:crypto";
import { createModel, currentMode, limitsFor } from "@/llm";
import { createRateLimiter, createSlots } from "@/pipeline/guard";
import { resolveBrief, RunRequestSchema } from "@/pipeline/request";
import { runPipeline } from "@/pipeline/run";
import { faultPlanFor } from "@/pipeline/scenarios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const limiter = { scripted: createRateLimiter(20, 60_000), live: createRateLimiter(4, 60_000) };
const slots = { scripted: createSlots(6), live: createSlots(2) };

const refuse = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const { mode } = currentMode();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refuse(400, "Body must be JSON.");
  }
  const parsed = RunRequestSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "Invalid run request.");
  const brief = resolveBrief(parsed.data, mode);
  if (!brief.ok) return refuse(400, brief.error);
  if (mode === "live" && parsed.data.kind === "timeout" && faultPlanFor(parsed.data.scenario, parsed.data.role, parsed.data.kind)) {
    return refuse(400, "Timeout injection is only available with the scripted model, where a call's deadline is short.");
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!limiter[mode](ip)) return refuse(429, "Too many runs. Try again in a minute.");
  const release = slots[mode].acquire();
  if (!release) return refuse(503, "The pipeline is busy with other runs. Try again in a few seconds.");

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });
  const events = runPipeline({
    runId: randomUUID(),
    brief: brief.brief,
    briefId: brief.briefId,
    llm: createModel(),
    limits: limitsFor(mode),
    faults: faultPlanFor(parsed.data.scenario, parsed.data.role, parsed.data.kind),
    signal: abort.signal,
  });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of events) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      } catch {
        // The generator reports graph errors as events; reaching here means the client went away.
      } finally {
        release();
        try {
          controller.close();
        } catch {
          // already closed by a cancel
        }
      }
    },
    cancel() {
      abort.abort();
      release();
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
