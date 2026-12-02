import type { FaultPlan, FailureKind } from "@/llm/faults";
import { NO_FAULTS } from "@/llm/faults";
import type { Role } from "./types";

export const SCENARIO_IDS = [
  "happy",
  "retry",
  "fallback-approved",
  "fallback-rejected",
  "revision",
  "revision-rejected",
] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

export interface Scenario {
  id: ScenarioId;
  label: string;
  /** What is injected at the model boundary. */
  injects: string;
  /** What the pipeline is expected to do about it, in scripted mode. */
  expect: string;
  expectedStatus: "approved" | "rejected";
  /** Whether the failing-worker and failure-type selectors apply. */
  usesWorker: boolean;
  usesKind: boolean;
  faults: Omit<FaultPlan, "role" | "kind">;
}

export const SCENARIOS: Scenario[] = [
  {
    id: "happy",
    label: "Happy path",
    injects: "Nothing. Every model call succeeds.",
    expect: "Three workers run in parallel, the judge approves on the first pass.",
    expectedStatus: "approved",
    usesWorker: false,
    usesKind: false,
    faults: NO_FAULTS,
  },
  {
    id: "retry",
    label: "Fails once, retry succeeds",
    injects: "The chosen worker's first model call fails.",
    expect: "The worker backs off and retries; attempt 2 succeeds; the judge approves.",
    expectedStatus: "approved",
    usesWorker: true,
    usesKind: true,
    faults: { ...NO_FAULTS, primary: "first" },
  },
  {
    id: "fallback-approved",
    label: "Fails every time, fallback approved",
    injects: "Every main model call for the chosen worker fails.",
    expect:
      "Retries run out, the fallback path produces a shorter quick take flagged as degraded, and the judge approves with a caveat.",
    expectedStatus: "approved",
    usesWorker: true,
    usesKind: true,
    faults: { ...NO_FAULTS, primary: "always" },
  },
  {
    id: "fallback-rejected",
    label: "Fallback too weak, judge rejects",
    injects: "Every main call and the fallback call for the chosen worker fail.",
    expect:
      "The fallback path can only produce a placeholder with no analysis. The judge scores the gap and rejects; the run ends on the rejected path.",
    expectedStatus: "rejected",
    usesWorker: true,
    usesKind: true,
    faults: { ...NO_FAULTS, primary: "always", fallback: "always" },
  },
  {
    id: "revision",
    label: "Judge asks for a revision",
    injects: "The chosen worker's first draft is valid but thin: one finding, no evidence, no recommendation.",
    expect: "The judge scores it below the threshold and sends that worker back with feedback; the revision passes.",
    expectedStatus: "approved",
    usesWorker: true,
    usesKind: false,
    faults: { ...NO_FAULTS, thin: "first-draft" },
  },
  {
    id: "revision-rejected",
    label: "Revision still weak, judge rejects",
    injects: "The chosen worker returns a thin answer every time, including after feedback.",
    expect: "The judge spends its one revision round, sees no improvement, and rejects.",
    expectedStatus: "rejected",
    usesWorker: true,
    usesKind: false,
    faults: { ...NO_FAULTS, thin: "always" },
  },
];

export function getScenario(id: ScenarioId): Scenario {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new Error(`unknown scenario: ${id}`);
  return scenario;
}

/** Turns a scenario plus the visitor's choices into a fault plan, or null for none. */
export function faultPlanFor(id: ScenarioId, role: Role, kind: FailureKind): FaultPlan | null {
  const scenario = getScenario(id);
  if (!scenario.usesWorker) return null;
  return { role, kind, ...scenario.faults };
}

export const FAILURE_KIND_LABEL: Record<FailureKind, string> = {
  error: "Thrown error (503)",
  timeout: "Timeout (model never answers)",
  malformed: "Malformed output (fails schema)",
};
