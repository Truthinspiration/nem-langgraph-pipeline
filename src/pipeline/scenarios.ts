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
    label: "Nothing goes wrong",
    injects: "Nothing. Every agent does its job.",
    expect: "Three specialists work at the same time and the judge accepts the result first time.",
    expectedStatus: "approved",
    usesWorker: false,
    usesKind: false,
    faults: NO_FAULTS,
  },
  {
    id: "retry",
    label: "One agent fails, then recovers",
    injects: "The chosen agent's first attempt fails.",
    expect: "It waits, tries again and succeeds. The judge accepts.",
    expectedStatus: "approved",
    usesWorker: true,
    usesKind: true,
    faults: { ...NO_FAULTS, primary: "first" },
  },
  {
    id: "fallback-approved",
    label: "One agent keeps failing, backup answer used",
    injects: "Every normal attempt by the chosen agent fails.",
    expect:
      "After three attempts it gives a shorter answer marked as weaker, and the judge accepts with a warning.",
    expectedStatus: "approved",
    usesWorker: true,
    usesKind: true,
    faults: { ...NO_FAULTS, primary: "always" },
  },
  {
    id: "fallback-rejected",
    label: "Even the backup fails, judge says no",
    injects: "Every attempt fails, and so does the shorter backup answer.",
    expect:
      "That part of the brief is empty, so the judge refuses the whole result and says why.",
    expectedStatus: "rejected",
    usesWorker: true,
    usesKind: true,
    faults: { ...NO_FAULTS, primary: "always", fallback: "always" },
  },
  {
    id: "revision",
    label: "Work is too thin, judge sends it back",
    injects: "The chosen agent hands in a thin first draft: one point, no evidence, no recommendation.",
    expect: "The judge sends it back with feedback, and the second version passes.",
    expectedStatus: "approved",
    usesWorker: true,
    usesKind: false,
    faults: { ...NO_FAULTS, thin: "first-draft" },
  },
  {
    id: "revision-rejected",
    label: "Still too thin, judge says no",
    injects: "The chosen agent hands in thin work every time, even after feedback.",
    expect: "The judge allows one more try, sees no improvement and says no.",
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
  error: "It crashes (503 error)",
  timeout: "It never replies (timeout)",
  malformed: "It returns garbage (malformed output)",
};
