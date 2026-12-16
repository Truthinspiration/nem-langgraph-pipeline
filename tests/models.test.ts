import { describe, expect, it, vi } from "vitest";
import { currentMode, limitsFor } from "@/llm";
import { createClaudeModel, type ParseFn } from "@/llm/claude";
import { createGeminiModel } from "@/llm/gemini";
import { withFaults } from "@/llm/faults";
import { createScriptedModel } from "@/llm/scripted";
import { SCRIPTED_BRIEFS } from "@/llm/scripted-content";
import { rubricAssessment } from "@/pipeline/judge";
import { DEFAULT_LIMITS, WorkerOutputSchema } from "@/pipeline/types";
import { attemptsOf, lastStatus, of, run } from "./helpers";

const content = SCRIPTED_BRIEFS["managed-postgres"]!;
const signal = new AbortController().signal;
const task = content.plan.tasks[1]!;
const call = { role: "risk" as const, brief: "b", briefId: "managed-postgres", task, round: 0, feedback: null };

describe("scripted model", () => {
  it("is deterministic and returns fresh copies", async () => {
    const model = createScriptedModel(0);
    const a = await model.work(call, { signal });
    const b = await model.work(call, { signal });
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a).toEqual(content.work.risk);
  });
  it("produces identical runs for identical input", async () => {
    const strip = async () => (await run({ scenario: "fallback-approved" })).map((e) => JSON.stringify(e, (k, v) => (["t", "startedAt", "durationMs"].includes(k) ? 0 : v)));
    // Ordering between parallel workers depends on timers, so compare as sets of events.
    expect((await strip()).sort()).toEqual((await strip()).sort());
  });
  it("honours the abort signal", async () => {
    const controller = new AbortController();
    const pending = createScriptedModel(1).work(call, { signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
  });
});

describe("fault injection wraps the model boundary", () => {
  it("only affects the chosen role", async () => {
    const model = withFaults(createScriptedModel(0), { role: "risk", kind: "error", primary: "always", fallback: "none", thin: "none" }, 0);
    await expect(model.work(call, { signal })).rejects.toThrow(/503/);
    await expect(model.work({ ...call, role: "cost" }, { signal })).resolves.toEqual(content.work.cost);
    await expect(model.quickTake(call, { signal })).resolves.toEqual(content.quickTake.risk);
  });
  it("a thinned answer is still schema-valid, which is why the judge has to catch it", async () => {
    const model = withFaults(createScriptedModel(0), { role: "risk", kind: "error", primary: "none", fallback: "none", thin: "always" }, 0);
    const out = WorkerOutputSchema.parse(await model.work(call, { signal }));
    expect(out.findings).toHaveLength(1);
    expect(out.recommendation).toBe("");
  });
  it("returns the model untouched when there is no plan", () => {
    const model = createScriptedModel(0);
    expect(withFaults(model, null)).toBe(model);
  });
});

/** A stand-in for the SDK call that answers by role, using the pre-authored content. */
function fakeClaude(overrides: Partial<Record<"plan" | "work" | "quick" | "judge", () => unknown>> = {}) {
  const parse = vi.fn<ParseFn>(async (params) => {
    const system = String(params.system);
    const user = String((params.messages[0] as { content: string }).content);
    let parsed: unknown;
    if (system.startsWith("You plan")) parsed = (overrides.plan ?? (() => content.plan))();
    else if (system.startsWith("You judge")) parsed = (overrides.judge ?? (() => rubricAssessment(sectionsFromPrompt(user), content.bottomLine)))();
    else {
      const role = /You are the (\w+) specialist/.exec(system)![1] as "research" | "risk" | "cost";
      parsed = system.includes("quick take") ? (overrides.quick ?? (() => content.quickTake[role]))() : (overrides.work ?? (() => content.work[role]))();
    }
    return { parsed_output: parsed, stop_reason: "end_turn" };
  });
  return parse;
}
function sectionsFromPrompt(user: string) {
  return (["research", "risk", "cost"] as const).map((role) => {
    const block = user.split(`## ${role} [`)[1] ?? "";
    const status = block.slice(0, block.indexOf("]"));
    const json = block.slice(block.indexOf("]\n") + 2).split("\n\n## ")[0]!;
    const output = status === "missing" ? null : WorkerOutputSchema.parse(JSON.parse(json));
    return { role, quality: status === "missing" ? ("stub" as const) : status.startsWith("degraded") ? ("fallback" as const) : ("full" as const), degraded: status !== "full", output };
  });
}

describe("Claude model (SDK call mocked; never run against the live API in this repo)", () => {
  it("sends a schema-constrained request for the configured model and passes the abort signal on", async () => {
    const parse = fakeClaude();
    const model = createClaudeModel(parse, "claude-opus-5-5");
    expect(model.info).toEqual({ mode: "live", model: "claude-opus-5-5" });
    await model.work({ ...call, feedback: "add evidence" }, { signal });
    const [params, options] = parse.mock.calls[0]!;
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.output_config?.format).toMatchObject({ type: "json_schema" });
    expect(String(params.system)).toContain("risk specialist");
    expect(String((params.messages[0] as { content: string }).content)).toContain("The reviewer said: add evidence");
    expect(options.signal).toBe(signal);
    expect("thinking" in params || "temperature" in params).toBe(false);
  });
  it("turns a refusal or a truncated reply into an error the worker can retry", async () => {
    const refuse: ParseFn = async () => ({ parsed_output: null, stop_reason: "refusal" });
    await expect(createClaudeModel(refuse, "m").plan({ brief: "b", briefId: null }, { signal })).rejects.toThrow(/declined/);
    const cut: ParseFn = async () => ({ parsed_output: null, stop_reason: "max_tokens" });
    await expect(createClaudeModel(cut, "m").plan({ brief: "b", briefId: null }, { signal })).rejects.toThrow(/output tokens/);
  });
  it("drives the whole graph to an approved brief with a free-text brief", async () => {
    const parse = fakeClaude();
    const events = await run({ llm: createClaudeModel(parse, "claude-opus-5-5"), briefId: null });
    expect(lastStatus(events)).toBe("approved");
    expect(of(events, "run_started")[0]).toMatchObject({ mode: "live", model: "claude-opus-5-5" });
    expect(parse).toHaveBeenCalledTimes(5);
  });
  it("retries when the model's reply passes the wire schema but fails the pipeline's limits", async () => {
    let n = 0;
    const parse = fakeClaude({ work: () => (++n === 1 ? { ...content.work.risk, findings: [] } : content.work.risk) });
    const events = await run({ llm: createClaudeModel(parse, "m"), briefId: null });
    const invalid = of(events, "attempt_finished").filter((e) => e.record.outcome === "invalid");
    expect(invalid).toHaveLength(1);
    expect(attemptsOf(events, invalid[0]!.record.role)).toHaveLength(2);
    expect(lastStatus(events)).toBe("approved");
  });
  it("uses fault injection through the same wrapper as the scripted model", async () => {
    const events = await run({ llm: createClaudeModel(fakeClaude(), "m"), briefId: null, scenario: "fallback-rejected", role: "cost" });
    expect(lastStatus(events)).toBe("rejected");
  });
});

describe("Gemini model (network call mocked)", () => {
  const reply = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  const output = (text: string) => ({ status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text }] }] });

  it("sends a schema-constrained request, keeps the key out of the URL and returns the parsed reply", async () => {
    const send = reply(output(JSON.stringify(content.work.risk)));
    const model = createGeminiModel("secret", "gemini-3.8-flash", send);
    expect(await model.work({ ...call, feedback: "add evidence" }, { signal })).toEqual(content.work.risk);
    const [url, init] = send.mock.calls[0]!;
    expect(String(url)).not.toContain("secret");
    expect(init!.headers).toMatchObject({ "x-goog-api-key": "secret" });
    expect(init!.signal).toBe(signal);
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ model: "gemini-3.8-flash", store: false, response_format: { mime_type: "application/json", schema: { type: "object" } } });
    expect(body.system_instruction).toContain("risk specialist");
    expect(body.input).toContain("The reviewer said: add evidence");
  });
  it("turns an HTTP error, an unfinished reply and bad JSON into errors the worker can retry", async () => {
    const work = (send: typeof fetch) => createGeminiModel("k", "m", send).work(call, { signal });
    await expect(work(reply({ error: { message: "project 123" } }, 429))).rejects.toThrow(/^Gemini returned 429$/);
    await expect(work(reply({ status: "incomplete" }))).rejects.toThrow(/incomplete/);
    await expect(work(reply(output("{ not json")))).rejects.toThrow(/valid JSON/);
  });
});

describe("mode selection", () => {
  it("is scripted without a key and live with one", () => {
    expect(currentMode({} as NodeJS.ProcessEnv)).toEqual({ mode: "scripted", model: "scripted" });
    expect(currentMode({ ANTHROPIC_API_KEY: "k" } as unknown as NodeJS.ProcessEnv)).toEqual({ mode: "live", model: "claude-opus-5-5" });
    expect(currentMode({ ANTHROPIC_API_KEY: "k", ANTHROPIC_MODEL: "claude-haiku-5-5" } as unknown as NodeJS.ProcessEnv).model).toBe("claude-haiku-5-5");
  });
  it("uses Gemini when only a Gemini key is set", () => {
    const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;
    expect(currentMode(env({ GEMINI_API_KEY: "k" }))).toEqual({ mode: "live", model: "gemini-3.5-flash-lite" });
    expect(currentMode(env({ GEMINI_API_KEY: "k", ANTHROPIC_API_KEY: "k" })).model).toBe("claude-opus-5-5");
  });
  it("gives a real model a realistic deadline", () => {
    expect(limitsFor("scripted")).toEqual(DEFAULT_LIMITS);
    expect(limitsFor("live").workerTimeoutMs).toBeGreaterThanOrEqual(30_000);
    expect(limitsFor("live").maxAttempts).toBe(DEFAULT_LIMITS.maxAttempts);
  });
});
