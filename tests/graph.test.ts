import { describe, expect, it } from "vitest";
import { FAILURE_KINDS } from "@/llm/faults";
import { createScriptedModel } from "@/llm/scripted";
import type { LLM } from "@/llm/types";
import { backoffDelay, COORDINATOR_ATTEMPTS, dispatchPlan, routeAfterAttempt, routeAfterJudge } from "@/pipeline/graph";
import { SCENARIOS } from "@/pipeline/scenarios";
import { appendAll, mergeResults, type PipelineStateType, type WorkerStateType } from "@/pipeline/state";
import { readTopology } from "@/pipeline/topology";
import { DEFAULT_LIMITS, ROLES, type JudgeDecision, type WorkerResult } from "@/pipeline/types";
import { attemptsOf, FAST_LIMITS, lastStatus, nodesRun, of, run, SCALE } from "./helpers";

describe("scenarios, end to end through the compiled graph", () => {
  it("happy path: one call per worker, approved on the first pass", async () => {
    const events = await run({ scenario: "happy" });
    expect(lastStatus(events)).toBe("approved");
    expect(nodesRun(events)).toEqual(["planner", "judge", "finalize"]);
    for (const role of ROLES) expect(attemptsOf(events, role).map((a) => a.outcome)).toEqual(["ok"]);
    const [decision] = of(events, "decision");
    expect(decision!.decision).toMatchObject({ verdict: "approve", total: 20, round: 0 });
    const final = of(events, "final")[0]!.final;
    expect(final.status === "approved" && final.sections.map((s) => s.quality)).toEqual(["full", "full", "full"]);
  });

  it("retry: the failing worker backs off once and succeeds on attempt 2", async () => {
    const events = await run({ scenario: "retry", role: "cost" });
    expect(lastStatus(events)).toBe("approved");
    expect(attemptsOf(events, "cost").map((a) => [a.attempt, a.kind, a.outcome])).toEqual([[1, "primary", "error"], [2, "primary", "ok"]]);
    expect(of(events, "backoff").map((b) => [b.role, b.nextAttempt, b.delayMs])).toEqual([["cost", 2, FAST_LIMITS.backoffBaseMs]]);
    expect(attemptsOf(events, "research")).toHaveLength(1);
    expect(of(events, "worker_result").find((r) => r.result.role === "cost")!.result).toMatchObject({ quality: "full", degraded: false, attempts: 2 });
  });

  it("fallback approved: retries run out, the degraded answer is flagged and still passes", async () => {
    const events = await run({ scenario: "fallback-approved", role: "risk" });
    expect(lastStatus(events)).toBe("approved");
    expect(attemptsOf(events, "risk").map((a) => `${a.kind}:${a.outcome}`)).toEqual(["primary:error", "primary:error", "primary:error", "fallback:ok"]);
    expect(of(events, "backoff").map((b) => b.delayMs)).toEqual([FAST_LIMITS.backoffBaseMs, FAST_LIMITS.backoffBaseMs * 2]);
    const result = of(events, "worker_result").find((r) => r.result.role === "risk")!.result;
    expect(result).toMatchObject({ quality: "fallback", degraded: true, attempts: 4 });
    const decision = of(events, "decision")[0]!.decision;
    expect(decision.verdict).toBe("approve");
    expect(decision.total).toBeLessThan(20);
    expect(decision.sections.find((s) => s.role === "risk")!.degraded).toBe(true);
    const final = of(events, "final")[0]!.final;
    expect(final.status === "approved" && final.caveats).toHaveLength(1);
  });

  it("fallback rejected: main model and fallback both fail, the judge rejects on an explicit path", async () => {
    const events = await run({ scenario: "fallback-rejected", role: "research" });
    expect(lastStatus(events)).toBe("rejected");
    expect(nodesRun(events)).toEqual(["planner", "judge", "reject"]);
    expect(of(events, "error")).toEqual([]);
    expect(of(events, "worker_result").find((r) => r.result.role === "research")!.result).toMatchObject({ quality: "stub", output: null });
    const decision = of(events, "decision")[0]!.decision;
    expect(decision.verdict).toBe("reject");
    expect(decision.total).toBeLessThan(decision.threshold);
    const final = of(events, "final")[0]!.final;
    expect(final.status).toBe("rejected");
    expect(final.status === "rejected" && final.reasons.join(" ")).toMatch(/Research produced no analysis/);
  });

  it("revision: the judge sends only the thin worker back, then approves", async () => {
    const events = await run({ scenario: "revision", role: "risk" });
    expect(lastStatus(events)).toBe("approved");
    expect(nodesRun(events)).toEqual(["planner", "judge", "judge", "finalize"]);
    const [first, second] = of(events, "decision").map((d) => d.decision);
    expect(first).toMatchObject({ verdict: "revise", revise: ["risk"], round: 0 });
    expect(second).toMatchObject({ verdict: "approve", round: 1, total: 20 });
    expect(attemptsOf(events, "risk").map((a) => a.round)).toEqual([0, 1]);
    expect(attemptsOf(events, "research").map((a) => a.round)).toEqual([0]);
    expect(attemptsOf(events, "cost").map((a) => a.round)).toEqual([0]);
    const final = of(events, "final")[0]!.final;
    expect(final.revisionRounds).toBe(1);
  });

  it("revision rejected: one revision is allowed, then the judge rejects", async () => {
    const events = await run({ scenario: "revision-rejected", role: "cost" });
    expect(lastStatus(events)).toBe("rejected");
    expect(of(events, "decision").map((d) => d.decision.verdict)).toEqual(["revise", "reject"]);
    expect(nodesRun(events).filter((n) => n === "judge")).toHaveLength(2);
    expect(attemptsOf(events, "cost")).toHaveLength(2);
  });

  it("every scenario declares the status it actually produces, for every worker", async () => {
    for (const scenario of SCENARIOS) {
      for (const role of scenario.usesWorker ? ROLES : (["risk"] as const)) {
        expect(lastStatus(await run({ scenario: scenario.id, role })), `${scenario.id}/${role}`).toBe(scenario.expectedStatus);
      }
    }
  });
});

describe("failure kinds travel the same path", () => {
  it.each(FAILURE_KINDS)("%s is recorded with the right outcome and retried", async (kind) => {
    const events = await run({ scenario: "retry", role: "risk", kind });
    const [first, second] = attemptsOf(events, "risk");
    expect(first!.outcome).toBe({ error: "error", timeout: "timeout", malformed: "invalid" }[kind]);
    expect(second!.outcome).toBe("ok");
    expect(lastStatus(events)).toBe("approved");
  });
  it("a malformed reply names the field that failed validation", async () => {
    const events = await run({ scenario: "retry", kind: "malformed" });
    expect(attemptsOf(events, "risk")[0]!.error).toMatch(/schema validation: findings/);
  });
  it("a hung call is cut off at the deadline", async () => {
    const events = await run({ scenario: "retry", kind: "timeout" });
    const first = attemptsOf(events, "risk")[0]!;
    expect(first.durationMs).toBeGreaterThanOrEqual(FAST_LIMITS.workerTimeoutMs - 5);
    expect(first.durationMs).toBeLessThan(FAST_LIMITS.workerTimeoutMs + 150);
  });
});

describe("limits", () => {
  it("never makes more main-model calls than maxAttempts", async () => {
    for (const maxAttempts of [1, 2, 4]) {
      const events = await run({ scenario: "fallback-approved", limits: { maxAttempts } });
      const calls = attemptsOf(events, "risk");
      expect(calls.filter((a) => a.kind === "primary")).toHaveLength(maxAttempts);
      expect(calls.filter((a) => a.kind === "fallback")).toHaveLength(1);
    }
  });
  it("never runs more revision rounds than maxRevisions", async () => {
    const none = await run({ scenario: "revision-rejected", limits: { maxRevisions: 0 } });
    expect(of(none, "decision").map((d) => d.decision.verdict)).toEqual(["reject"]);
    const two = await run({ scenario: "revision-rejected", limits: { maxRevisions: 2 } });
    expect(of(two, "decision").map((d) => d.decision.verdict)).toEqual(["revise", "revise", "reject"]);
  });
});

describe("parallelism", () => {
  it("runs the three workers at the same time", async () => {
    const events = await run({ llm: createScriptedModel(0.2), limits: { workerTimeoutMs: 2000 } });
    const calls = ROLES.map((role) => attemptsOf(events, role)[0]!);
    const latestStart = Math.max(...calls.map((c) => c.startedAt));
    const earliestEnd = Math.min(...calls.map((c) => c.startedAt + c.durationMs));
    // Every worker started before any worker finished.
    expect(latestStart).toBeLessThan(earliestEnd);
    const sum = calls.reduce((a, c) => a + c.durationMs, 0);
    const wall = Math.max(...calls.map((c) => c.startedAt + c.durationMs)) - Math.min(...calls.map((c) => c.startedAt));
    expect(wall).toBeLessThan(sum * 0.6);
  });
  it("one worker retrying does not hold the others up", async () => {
    const events = await run({ scenario: "fallback-approved", role: "risk" });
    const riskDone = of(events, "worker_result").find((r) => r.result.role === "risk")!.t;
    const others = of(events, "worker_result").filter((r) => r.result.role !== "risk");
    for (const o of others) expect(o.t).toBeLessThan(riskDone);
  });
});

describe("failures outside the workers", () => {
  it("keeps retrying the planner and judge through a short outage, then reports an error", async () => {
    let calls = 0;
    const inner = createScriptedModel(SCALE);
    const flaky: LLM = { ...inner, plan: async (i, o) => (++calls < COORDINATOR_ATTEMPTS ? Promise.reject(new Error("planner 500")) : inner.plan(i, o)) };
    expect(lastStatus(await run({ llm: flaky }))).toBe("approved");
    expect(calls).toBe(COORDINATOR_ATTEMPTS);

    let judgeCalls = 0;
    const flakyJudge: LLM = { ...inner, judge: async (i, o) => (++judgeCalls < COORDINATOR_ATTEMPTS ? Promise.reject(new Error("judge 503")) : inner.judge(i, o)) };
    expect(lastStatus(await run({ llm: flakyJudge }))).toBe("approved");

    const dead: LLM = { ...inner, plan: async () => Promise.reject(new Error("planner 500")) };
    const events = await run({ llm: dead });
    expect(lastStatus(events)).toBe("error");
    expect(of(events, "error")[0]!.message).toMatch(/planner 500/);
    expect(events.at(-1)!.type).toBe("run_finished");
  });
  it("rejects a plan that does not have one task per role", async () => {
    const inner = createScriptedModel(SCALE);
    const bad: LLM = { ...inner, plan: async () => ({ restatement: "A restatement of the brief.", tasks: [] }) };
    const events = await run({ llm: bad });
    expect(lastStatus(events)).toBe("error");
    expect(of(events, "attempt_started")).toEqual([]);
  });
  it("stops when the run is cancelled", async () => {
    const controller = new AbortController();
    const pending = run({ llm: createScriptedModel(1), limits: { workerTimeoutMs: 5000 }, signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    const events = await pending;
    expect(lastStatus(events)).toBe("error");
    expect(of(events, "error")[0]!.message).toBe("The run was cancelled.");
    expect(of(events, "final")).toEqual([]);
  });
  it("reports an unknown brief in scripted mode as an error, not a hang", async () => {
    const events = await run({ briefId: null });
    expect(lastStatus(events)).toBe("error");
    expect(of(events, "error")[0]!.message).toMatch(/preset briefs/);
  });
});

describe("reducers and routing", () => {
  const result = (role: WorkerResult["role"], round: number): WorkerResult => ({ role, round, quality: "full", degraded: false, output: null, attempts: 1, note: null });
  it("mergeResults keeps other roles and replaces a role's earlier round", () => {
    const merged = mergeResults({ research: result("research", 0), risk: result("risk", 0) }, { risk: result("risk", 1) });
    expect(merged.research!.round).toBe(0);
    expect(merged.risk!.round).toBe(1);
  });
  it("appendAll never drops entries", () => {
    expect(appendAll([1, 2], [3])).toEqual([1, 2, 3]);
    const same = [1];
    expect(appendAll(same, [])).toBe(same);
  });
  it("routeAfterAttempt: done, retry, then fallback at the limit", () => {
    const state = (attemptNo: number, done: boolean) =>
      ({ job: { role: "risk" }, attemptNo, results: done ? { risk: result("risk", 0) } : {} }) as unknown as WorkerStateType;
    expect(routeAfterAttempt(state(1, true), DEFAULT_LIMITS)).toBe("done");
    expect(routeAfterAttempt(state(1, false), DEFAULT_LIMITS)).toBe("retry");
    expect(routeAfterAttempt(state(2, false), DEFAULT_LIMITS)).toBe("retry");
    expect(routeAfterAttempt(state(3, false), DEFAULT_LIMITS)).toBe("fallback");
  });
  it("backoff doubles", () => {
    expect([2, 3, 4].map((n) => backoffDelay(n, DEFAULT_LIMITS))).toEqual([350, 700, 1400]);
  });
  const plan = { restatement: "r", tasks: ROLES.map((role) => ({ role, question: `q ${role}`, focus: ["f"] })) };
  it("dispatchPlan sends one job per task to the node named after its role", () => {
    const sends = dispatchPlan({ brief: "b", briefId: null, plan } as unknown as PipelineStateType);
    expect(sends.map((s) => s.node)).toEqual([...ROLES]);
    expect(sends[1]!.args.job).toMatchObject({ role: "risk", round: 0, feedback: null });
  });
  it("routeAfterJudge follows the verdict", () => {
    const state = (decision: Partial<JudgeDecision>) => ({ brief: "b", briefId: null, plan, round: 1, decisions: [decision] }) as unknown as PipelineStateType;
    expect(routeAfterJudge(state({ verdict: "approve" }))).toBe("finalize");
    expect(routeAfterJudge(state({ verdict: "reject" }))).toBe("reject");
    const sends = routeAfterJudge(state({ verdict: "revise", revise: ["cost"], sections: [{ role: "cost", adequate: false, degraded: false, feedback: "add evidence" }] }));
    expect(Array.isArray(sends) && sends.map((s) => [s.node, s.args.job.round, s.args.job.feedback])).toEqual([["cost", 1, "add evidence"]]);
  });
});

describe("topology read from the compiled graph", () => {
  it("has the nodes and the failure paths", async () => {
    const t = await readTopology();
    expect(t.pipeline.nodes).toEqual(expect.arrayContaining(["planner", "research", "risk", "cost", "judge", "finalize", "reject"]));
    expect(t.worker.nodes).toEqual(expect.arrayContaining(["attempt", "backoff", "fallback"]));
    const has = (g: typeof t.pipeline, a: string, b: string) => g.edges.some((e) => e.source === a && e.target === b);
    for (const role of ROLES) {
      expect(has(t.pipeline, "planner", role)).toBe(true);
      expect(has(t.pipeline, role, "judge")).toBe(true);
      expect(has(t.pipeline, "judge", role)).toBe(true);
    }
    expect(has(t.pipeline, "judge", "finalize") && has(t.pipeline, "judge", "reject")).toBe(true);
    expect(has(t.worker, "attempt", "backoff") && has(t.worker, "backoff", "attempt") && has(t.worker, "attempt", "fallback")).toBe(true);
    expect(t.mermaid).toContain("risk_fallback");
  });
});
