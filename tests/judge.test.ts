import { describe, expect, it } from "vitest";
import { SCRIPTED_BRIEFS } from "@/llm/scripted-content";
import { decide, isAdequate, rubricAssessment, sectionsFor, type JudgedSection } from "@/pipeline/judge";
import { DEFAULT_LIMITS, JudgeAssessmentSchema, PlanSchema, ROLES, WorkerOutputSchema, type Role, type WorkerOutput, type WorkerResult } from "@/pipeline/types";

const content = SCRIPTED_BRIEFS["managed-postgres"]!;
const full = (role: Role): JudgedSection => ({ role, quality: "full", degraded: false, output: content.work[role] });
const quick = (role: Role): JudgedSection => ({ role, quality: "fallback", degraded: true, output: content.quickTake[role] });
const stub = (role: Role): JudgedSection => ({ role, quality: "stub", degraded: true, output: null });
const thin = (role: Role): JudgedSection => {
  const o = content.work[role];
  return { role, quality: "full", degraded: false, output: { ...o, findings: [{ ...o.findings[0]!, evidence: "" }], recommendation: "" } };
};
const judge = (sections: JudgedSection[], round = 0, limits = DEFAULT_LIMITS) => decide(rubricAssessment(sections, "A bottom line long enough."), sections, round, limits);

describe("scripted content", () => {
  it("passes the same schemas model output must pass", () => {
    for (const [id, brief] of Object.entries(SCRIPTED_BRIEFS)) {
      expect(PlanSchema.safeParse(brief.plan).success, id).toBe(true);
      for (const role of ROLES) {
        expect(WorkerOutputSchema.safeParse(brief.work[role]).success, `${id}/${role}`).toBe(true);
        expect(WorkerOutputSchema.safeParse(brief.quickTake[role]).success, `${id}/${role} quick`).toBe(true);
        expect(brief.quickTake[role].findings.length).toBeLessThan(brief.work[role].findings.length);
      }
    }
  });
});

describe("rubric", () => {
  it("gives full marks to three complete sections", () => {
    const a = rubricAssessment(ROLES.map(full), "A bottom line long enough.");
    expect(a.scores).toEqual({ coverage: 5, evidence: 5, consistency: 5, actionability: 5 });
    expect(a.sections.every((s) => s.adequate && s.feedback === "")).toBe(true);
    expect(JudgeAssessmentSchema.safeParse(a).success).toBe(true);
  });
  it("marks down a fallback section for evidence but keeps it adequate", () => {
    const a = rubricAssessment([full("research"), quick("risk"), full("cost")], "A bottom line long enough.");
    expect(a.scores.evidence).toBeLessThan(5);
    expect(a.sections.find((s) => s.role === "risk")!.adequate).toBe(true);
    expect(a.reasoning.evidence).toContain("Risk");
  });
  it("marks a thin section inadequate with feedback the worker can act on", () => {
    const a = rubricAssessment([full("research"), thin("risk"), full("cost")], "A bottom line long enough.");
    const risk = a.sections.find((s) => s.role === "risk")!;
    expect(risk.adequate).toBe(false);
    expect(risk.feedback).toMatch(/findings/);
    expect(risk.feedback).toMatch(/recommendation/);
  });
  it("scores a missing section across every criterion", () => {
    const a = rubricAssessment([full("research"), stub("risk"), full("cost")], "A bottom line long enough.");
    expect(a.scores).toEqual({ coverage: 3, evidence: 3, consistency: 4, actionability: 3 });
    expect(JudgeAssessmentSchema.safeParse(a).success).toBe(true);
  });
  it("flags sections that pull in opposite directions", () => {
    const against: JudgedSection = { ...full("risk"), output: { ...content.work.risk, stance: "against" } as WorkerOutput };
    const favour: JudgedSection = { ...full("research"), output: { ...content.work.research, stance: "favour" } as WorkerOutput };
    expect(rubricAssessment([favour, against, full("cost")], "A bottom line long enough.").scores.consistency).toBe(2);
  });
  it("isAdequate needs two findings and a recommendation", () => {
    expect(isAdequate(full("cost"))).toBe(true);
    expect(isAdequate(thin("cost"))).toBe(false);
    expect(isAdequate(stub("cost"))).toBe(false);
  });
});

describe("verdict", () => {
  it("approves complete work", () => {
    expect(judge(ROLES.map(full))).toMatchObject({ verdict: "approve", total: 20, revise: [] });
  });
  it("approves with a caveat when one section is a fallback answer", () => {
    const d = judge([full("research"), quick("risk"), full("cost")]);
    expect(d.verdict).toBe("approve");
    expect(d.reasons.join(" ")).toMatch(/Risk came from the fallback path/);
  });
  it("asks for a revision of only the weak section while budget remains", () => {
    expect(judge([full("research"), thin("risk"), full("cost")])).toMatchObject({ verdict: "revise", revise: ["risk"] });
  });
  it("rejects the same work once the revision budget is spent", () => {
    const d = judge([full("research"), thin("risk"), full("cost")], 1);
    expect(d.verdict).toBe("reject");
    expect(d.reasons.join(" ")).toMatch(/revision budget/);
  });
  it("rejects a missing section without spending a revision on it", () => {
    const d = judge([full("research"), stub("risk"), full("cost")], 0);
    expect(d.verdict).toBe("reject");
    expect(d.revise).toEqual([]);
  });
  it("never approves a missing section, even if a model scores it highly", () => {
    const sections = [full("research"), stub("risk"), full("cost")];
    const generous = { ...rubricAssessment(ROLES.map(full), "A bottom line long enough.") };
    const d = decide(generous, sections, 0, DEFAULT_LIMITS);
    expect(d.verdict).toBe("reject");
    expect(d.sections.find((s) => s.role === "risk")!.adequate).toBe(false);
  });
  it("enforces the per-criterion floor even when the total passes", () => {
    const a = rubricAssessment(ROLES.map(full), "A bottom line long enough.");
    const lopsided = { ...a, scores: { coverage: 5, evidence: 1, consistency: 5, actionability: 5 } };
    const d = decide(lopsided, ROLES.map(full), 1, DEFAULT_LIMITS);
    expect(d.total).toBe(16);
    expect(d.verdict).toBe("reject");
    expect(d.reasons.join(" ")).toMatch(/Below the floor/);
  });
  it("revises everyone when scores are low but no single section is singled out", () => {
    const a = rubricAssessment(ROLES.map(full), "A bottom line long enough.");
    const low = { ...a, scores: { coverage: 3, evidence: 3, consistency: 3, actionability: 3 } };
    expect(decide(low, ROLES.map(full), 0, DEFAULT_LIMITS)).toMatchObject({ verdict: "revise", revise: [...ROLES] });
  });
  it("treats a role with no result as a stub", () => {
    const r: WorkerResult = { role: "cost", round: 0, quality: "full", degraded: false, output: content.work.cost, attempts: 1, note: null };
    expect(sectionsFor({ cost: r }).map((s) => s.quality)).toEqual(["stub", "stub", "full"]);
  });
});
