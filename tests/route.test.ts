import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as graphGET } from "@/app/api/graph/route";
import { POST } from "@/app/api/run/route";
import type { PipelineEvent } from "@/pipeline/events";
import { createRateLimiter, createSlots } from "@/pipeline/guard";
import { resolveBrief, RunRequestSchema } from "@/pipeline/request";
import { deriveView, emptyView } from "@/pipeline/view";
import { run } from "./helpers";

afterEach(() => vi.unstubAllEnvs());

const post = (body: unknown, ip = "10.0.0.1") =>
  POST(new Request("http://x/api/run", { method: "POST", headers: { "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));

async function readEvents(response: Response): Promise<PipelineEvent[]> {
  const text = await response.text();
  return text.trim().split("\n").map((line) => JSON.parse(line) as PipelineEvent);
}

describe("POST /api/run (scripted mode, real timings)", () => {
  it("streams a whole run as NDJSON, in a sensible order, and terminates", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    const response = await post({ briefId: "monorepo", scenario: "retry", role: "research", kind: "malformed" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    const events = await readEvents(response);
    const types = events.map((e) => e.type);
    expect(types[0]).toBe("run_started");
    expect(types.at(-1)).toBe("run_finished");
    const at = (type: PipelineEvent["type"]) => types.indexOf(type);
    expect(at("plan")).toBeLessThan(at("attempt_started"));
    expect(at("attempt_finished")).toBeLessThan(at("decision"));
    expect(at("decision")).toBeLessThan(at("final"));
    expect(at("final")).toBeLessThan(at("run_finished"));
    const times = events.flatMap((e) => ("t" in e ? [e.t] : []));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(events.at(-1)).toMatchObject({ type: "run_finished", status: "approved" });
    expect(events[0]).toMatchObject({ mode: "scripted", brief: expect.stringContaining("monorepo") });
  }, 20_000);

  it("rejects bad requests before starting a run", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    for (const body of ["nope", { briefId: "unknown" }, { scenario: "explode", briefId: "monorepo" }, { brief: "A free-text brief that is long enough" }, { briefId: "monorepo", role: "ceo" }]) {
      expect((await post(body, "10.0.0.2")).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("refuses invalid requests before they count against the rate limit; the limiter caps a key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) statuses.push((await post({ briefId: "unknown" }, "10.0.0.3")).status);
    // Invalid requests are refused before the limiter, so they never count against it.
    expect(new Set(statuses)).toEqual(new Set([400]));
    const limiter = createRateLimiter(2, 1000, () => 0);
    expect([limiter("a"), limiter("a"), limiter("a")]).toEqual([true, true, false]);
  });
});

describe("GET /api/graph", () => {
  it("returns the mode, limits and topology", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    const body = (await (await graphGET()).json()) as { mode: string; topology: { pipeline: { nodes: string[] } }; limits: { maxAttempts: number } };
    expect(body.mode).toBe("scripted");
    expect(body.limits.maxAttempts).toBe(3);
    expect(body.topology.pipeline.nodes).toContain("judge");
  });
});

describe("request rules", () => {
  const parse = (o: object) => RunRequestSchema.parse(o);
  it("presets work in both modes; free text only with a real model", () => {
    expect(resolveBrief(parse({ briefId: "buy-auth" }), "scripted")).toMatchObject({ ok: true, briefId: "buy-auth" });
    expect(resolveBrief(parse({ brief: "Should we adopt feature flags?" }), "scripted").ok).toBe(false);
    expect(resolveBrief(parse({ brief: "  Should we   adopt feature flags? " }), "live")).toEqual({ ok: true, brief: "Should we adopt feature flags?", briefId: null });
    expect(resolveBrief(parse({ brief: "too short" }), "live").ok).toBe(false);
  });
  it("caps brief length", () => {
    expect(RunRequestSchema.safeParse({ brief: "x".repeat(401) }).success).toBe(false);
  });
  it("slots cap concurrency and release once", () => {
    const slots = createSlots(1);
    const release = slots.acquire()!;
    expect(slots.acquire()).toBeNull();
    release();
    release();
    expect(slots.active).toBe(0);
    expect(slots.acquire()).not.toBeNull();
  });
});

describe("deriveView (what the UI draws)", () => {
  it("starts idle", () => {
    expect(emptyView().phase).toBe("idle");
    expect(deriveView([]).workers.risk.status).toBe("idle");
  });
  it("shows the fallback path for the failing worker and a skipped reject node", async () => {
    const view = deriveView(await run({ scenario: "fallback-approved", role: "risk" }));
    expect(view.outcome).toBe("approved");
    expect(view.workers.risk.status).toBe("degraded");
    expect(view.workers.research.status).toBe("succeeded");
    expect([...view.workers.risk.edges]).toEqual(expect.arrayContaining(["attempt->backoff", "backoff->attempt", "attempt->fallback", "fallback->__end__"]));
    expect(view.workers.research.edges.has("attempt->__end__")).toBe(true);
    expect(view.coordinators.reject.status).toBe("skipped");
    expect(view.edges.has("judge->finalize")).toBe(true);
    expect(view.edges.has("judge->reject")).toBe(false);
    expect(view.workers.risk.backoffs).toHaveLength(2);
  });
  it("shows the revision edge and keeps the first draft in history", async () => {
    const view = deriveView(await run({ scenario: "revision", role: "cost" }));
    expect(view.edges.has("judge->cost")).toBe(true);
    expect(view.edges.has("judge->risk")).toBe(false);
    expect(view.workers.cost.history).toHaveLength(1);
    expect(view.decisions).toHaveLength(2);
    expect(view.coordinators.judge.runs).toHaveLength(2);
  });
  it("shows a stub worker as failed and the run as rejected", async () => {
    const view = deriveView(await run({ scenario: "fallback-rejected", role: "research" }));
    expect(view.workers.research.status).toBe("failed");
    expect(view.outcome).toBe("rejected");
    expect(view.coordinators.finalize.status).toBe("skipped");
    expect(view.timeline.at(-1)!.text).toMatch(/rejected/);
  });
  it("mid-run, three workers are running at once", async () => {
    const events = await run();
    const cut = events.findIndex((e) => e.type === "attempt_finished");
    const view = deriveView(events.slice(0, cut));
    expect(view.phase).toBe("running");
    expect(Object.values(view.workers).map((w) => w.status)).toEqual(["running", "running", "running"]);
  });
});
