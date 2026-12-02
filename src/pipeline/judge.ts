import type {
  Criterion,
  JudgeAssessment,
  JudgeDecision,
  Limits,
  ResultQuality,
  Role,
  Stance,
  WorkerOutput,
  WorkerResult,
} from "./types";
import { ROLE_LABEL, ROLES, RUBRIC } from "./types";

export interface JudgedSection {
  role: Role;
  quality: ResultQuality;
  degraded: boolean;
  output: WorkerOutput | null;
}

/** Turn the workers' results into what the judge sees. A role with no result at all is a stub. */
export function sectionsFor(results: Partial<Record<Role, WorkerResult>>): JudgedSection[] {
  return ROLES.map((role) => {
    const r = results[role];
    return r
      ? { role, quality: r.quality, degraded: r.degraded, output: r.output }
      : { role, quality: "stub" as const, degraded: true, output: null };
  });
}

const share = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const toScore = (fraction: number) => Math.max(0, Math.min(5, Math.round(fraction * 5)));
const list = (roles: Role[]) => roles.map((r) => ROLE_LABEL[r]).join(", ");

/** A section is adequate when it has at least two findings and ends in a recommendation. */
export function isAdequate(section: JudgedSection): boolean {
  const o = section.output;
  return o !== null && o.findings.length >= 2 && o.recommendation.trim().length > 0;
}

/**
 * A rule-based rubric. The scripted model uses this as its judge, so that in scripted
 * mode the verdict is still computed from the work actually in state: a degraded,
 * thin or missing section changes the scores.
 */
export function rubricAssessment(sections: JudgedSection[], bottomLine: string): JudgeAssessment {
  const depth = sections.map((s) => {
    const n = s.output?.findings.length ?? 0;
    return n >= 3 ? 1 : n === 2 ? 0.8 : n === 1 ? 0.4 : 0;
  });
  const support = sections.map((s) => {
    const findings = s.output?.findings ?? [];
    return findings.length ? findings.filter((f) => f.evidence.trim()).length / findings.length : 0;
  });
  const actionable = sections.map((s) => (s.output?.recommendation.trim() ? 1 : 0));
  const stances = new Set<Stance>(sections.flatMap((s) => (s.output ? [s.output.stance] : [])));
  const missing = sections.filter((s) => s.output === null).map((s) => s.role);
  const conflict = stances.has("favour") && stances.has("against");
  const consistency = Math.max(0, (conflict ? 2 : 5) - missing.length);

  const thin = sections.filter((s) => s.output !== null && s.output.findings.length < 3).map((s) => s.role);
  const unsupported = sections.filter((s, i) => s.output !== null && support[i]! < 1).map((s) => s.role);
  const noAction = sections.filter((s, i) => s.output !== null && actionable[i] === 0).map((s) => s.role);

  return {
    scores: {
      coverage: toScore(share(depth)),
      evidence: toScore(share(support)),
      consistency,
      actionability: toScore(share(actionable)),
    },
    reasoning: {
      coverage:
        missing.length || thin.length
          ? [missing.length ? `No analysis from: ${list(missing)}.` : "", thin.length ? `Fewer than three findings from: ${list(thin)}.` : ""]
              .filter(Boolean)
              .join(" ")
          : "All three tasks are answered with three or more findings each.",
      evidence:
        missing.length || unsupported.length
          ? [missing.length ? `Nothing to assess from: ${list(missing)}.` : "", unsupported.length ? `Claims without stated support from: ${list(unsupported)}.` : ""]
              .filter(Boolean)
              .join(" ")
          : "Every finding states what supports it.",
      consistency: conflict
        ? "One section argues for the change and another against it, and the conflict is not resolved."
        : missing.length
          ? `The sections present agree, but ${list(missing)} could not be checked against them.`
          : "The sections reach compatible conclusions.",
      actionability:
        missing.length || noAction.length
          ? `No concrete recommendation from: ${list([...missing, ...noAction])}.`
          : "Each section ends in a concrete recommendation.",
    },
    sections: sections.map((s) => {
      const adequate = isAdequate(s);
      let feedback = "";
      if (s.output === null) feedback = "No analysis was produced for this task.";
      else if (!adequate) {
        const asks: string[] = [];
        if (s.output.findings.length < 2) asks.push("give at least three findings");
        if (s.output.findings.some((f) => !f.evidence.trim())) asks.push("state what supports each claim");
        if (!s.output.recommendation.trim()) asks.push("end with a concrete recommendation");
        feedback = `Too thin to rely on: ${asks.join(", ")}.`;
      }
      return { role: s.role, adequate, feedback };
    }),
    bottomLine,
  };
}

/**
 * The verdict. This is pipeline code, not model output: whichever model scored the
 * work, the same thresholds and budgets decide what happens next.
 */
export function decide(
  assessment: JudgeAssessment,
  sections: JudgedSection[],
  round: number,
  limits: Limits,
): JudgeDecision {
  const scores = assessment.scores;
  const total = RUBRIC.reduce((sum, c) => sum + scores[c], 0);
  const belowFloor = RUBRIC.filter((c) => scores[c] < limits.floor);
  const stubs = sections.filter((s) => s.quality === "stub").map((s) => s.role);
  const merged = sections.map((s) => {
    const judged = assessment.sections.find((x) => x.role === s.role);
    // A missing section can never be adequate, whatever the model said.
    const adequate = s.output !== null && (judged?.adequate ?? false);
    return { role: s.role, adequate, degraded: s.degraded, feedback: adequate ? "" : judged?.feedback || "Not adequate." };
  });
  const weak = merged.filter((s) => !s.adequate && !stubs.includes(s.role)).map((s) => s.role);
  const passes = total >= limits.threshold && belowFloor.length === 0 && stubs.length === 0 && weak.length === 0;

  const base = {
    round,
    scores: scores as Record<Criterion, number>,
    total,
    threshold: limits.threshold,
    floor: limits.floor,
    reasoning: assessment.reasoning as Record<Criterion, string>,
    sections: merged,
    bottomLine: assessment.bottomLine,
  };

  if (passes) {
    const degraded = merged.filter((s) => s.degraded).map((s) => s.role);
    return {
      ...base,
      verdict: "approve",
      revise: [],
      reasons: [
        `Scored ${total} of 20 against a threshold of ${limits.threshold}, with no criterion below ${limits.floor}.`,
        ...(degraded.length ? [`${list(degraded)} came from the fallback path and is flagged as a caveat.`] : []),
      ],
    };
  }

  const reasons: string[] = [];
  if (total < limits.threshold) reasons.push(`Scored ${total} of 20; the threshold is ${limits.threshold}.`);
  if (belowFloor.length) reasons.push(`Below the floor of ${limits.floor} on: ${belowFloor.join(", ")}.`);
  if (stubs.length) reasons.push(`${list(stubs)} produced no analysis: its model calls and its fallback all failed.`);
  if (weak.length) reasons.push(`Not adequate: ${list(weak)}.`);

  // A revision can fix a weak draft. It cannot fix a worker whose every call failed.
  if (stubs.length === 0 && round < limits.maxRevisions) {
    const revise = weak.length ? weak : [...ROLES];
    return { ...base, verdict: "revise", revise, reasons: [...reasons, `Sending ${list(revise)} back with feedback (revision ${round + 1} of ${limits.maxRevisions}).`] };
  }
  if (stubs.length === 0) reasons.push(`The revision budget (${limits.maxRevisions}) is spent.`);
  return { ...base, verdict: "reject", revise: [], reasons };
}
