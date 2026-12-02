import { z } from "zod";

/** The three specialist workers. The order here is the display order. */
export const ROLES = ["research", "risk", "cost"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  research: "Research",
  risk: "Risk",
  cost: "Cost",
};

export const ROLE_REMIT: Record<Role, string> = {
  research: "Options and evidence: what the realistic choices are and what is known about each.",
  risk: "Risk: what can go wrong on each path, how likely it is, and how to mitigate it.",
  cost: "Cost: money, engineering time and ongoing effort on each path.",
};

/* ------------------------------------------------------------------ */
/* Schemas for everything a model returns. Model output is `unknown`   */
/* until it has passed one of these.                                   */
/* ------------------------------------------------------------------ */

export const PlanSchema = z.object({
  restatement: z.string().min(10).max(600),
  tasks: z
    .array(
      z.object({
        role: z.enum(ROLES),
        question: z.string().min(10).max(400),
        focus: z.array(z.string().min(3).max(200)).min(1).max(5),
      }),
    )
    .length(ROLES.length)
    .refine((tasks) => new Set(tasks.map((t) => t.role)).size === ROLES.length, {
      message: "plan must contain exactly one task per role",
    }),
});
export type Plan = z.infer<typeof PlanSchema>;
export type WorkerTask = Plan["tasks"][number];

export const STANCES = ["favour", "against", "conditional"] as const;
export type Stance = (typeof STANCES)[number];

export const FindingSchema = z.object({
  claim: z.string().min(10).max(500),
  /** What supports the claim. Empty string means the worker gave no support. */
  evidence: z.string().max(500),
});
export type Finding = z.infer<typeof FindingSchema>;

export const WorkerOutputSchema = z.object({
  summary: z.string().min(10).max(700),
  findings: z.array(FindingSchema).min(1).max(6),
  /** Empty string means the worker gave no recommendation. */
  recommendation: z.string().max(600),
  stance: z.enum(STANCES),
});
export type WorkerOutput = z.infer<typeof WorkerOutputSchema>;

const ScoreSchema = z.number().int().min(0).max(5);

export const RUBRIC = ["coverage", "evidence", "consistency", "actionability"] as const;
export type Criterion = (typeof RUBRIC)[number];

export const RUBRIC_HELP: Record<Criterion, string> = {
  coverage: "Every planned task is answered with enough findings.",
  evidence: "Claims come with stated support, not bare assertion.",
  consistency: "The three sections do not contradict each other.",
  actionability: "Each section ends in a concrete recommendation.",
};

export const JudgeAssessmentSchema = z.object({
  scores: z.object({
    coverage: ScoreSchema,
    evidence: ScoreSchema,
    consistency: ScoreSchema,
    actionability: ScoreSchema,
  }),
  reasoning: z.object({
    coverage: z.string().min(3).max(500),
    evidence: z.string().min(3).max(500),
    consistency: z.string().min(3).max(500),
    actionability: z.string().min(3).max(500),
  }),
  sections: z
    .array(
      z.object({
        role: z.enum(ROLES),
        adequate: z.boolean(),
        /** Specific, actionable feedback for the worker. Empty when adequate. */
        feedback: z.string().max(500),
      }),
    )
    .length(ROLES.length),
  /** One-paragraph answer to the brief, assuming the work is accepted. */
  bottomLine: z.string().min(10).max(900),
});
export type JudgeAssessment = z.infer<typeof JudgeAssessmentSchema>;

/* ------------------------------------------------------------------ */
/* Pipeline records. These live in graph state and are streamed.       */
/* ------------------------------------------------------------------ */

export type AttemptOutcome = "ok" | "error" | "timeout" | "invalid";
export type AttemptKind = "primary" | "fallback";

/** One call to the model on behalf of a worker, successful or not. */
export interface AttemptRecord {
  role: Role;
  /** 0 for the first pass, 1 for the revision round. */
  round: number;
  /** 1-based, counted within a round. */
  attempt: number;
  kind: AttemptKind;
  outcome: AttemptOutcome;
  error: string | null;
  /** Milliseconds since the run started. */
  startedAt: number;
  durationMs: number;
}

/**
 * `full`      the worker's own model call succeeded
 * `fallback`  retries were exhausted; a shorter fallback call produced this
 * `stub`      the fallback call failed too; this is a placeholder with no analysis
 */
export type ResultQuality = "full" | "fallback" | "stub";

export interface WorkerResult {
  role: Role;
  round: number;
  quality: ResultQuality;
  /** True for `fallback` and `stub`. The judge is told about this. */
  degraded: boolean;
  /** Present unless quality is `stub`. */
  output: WorkerOutput | null;
  attempts: number;
  /** Why the worker degraded, when it did. */
  note: string | null;
}

export type Verdict = "approve" | "revise" | "reject";

export interface JudgeDecision {
  round: number;
  verdict: Verdict;
  scores: Record<Criterion, number>;
  total: number;
  threshold: number;
  floor: number;
  reasoning: Record<Criterion, string>;
  sections: { role: Role; adequate: boolean; degraded: boolean; feedback: string }[];
  /** Workers sent back when the verdict is `revise`. */
  revise: Role[];
  /** Plain-language reasons behind the verdict. */
  reasons: string[];
  bottomLine: string;
}

export interface FinalSection {
  role: Role;
  quality: ResultQuality;
  summary: string;
  findings: Finding[];
  recommendation: string;
}

export type FinalOutput =
  | {
      status: "approved";
      brief: string;
      bottomLine: string;
      sections: FinalSection[];
      caveats: string[];
      scores: Record<Criterion, number>;
      total: number;
      threshold: number;
      revisionRounds: number;
    }
  | {
      status: "rejected";
      brief: string;
      reasons: string[];
      sections: { role: Role; quality: ResultQuality; attempts: number; note: string | null }[];
      scores: Record<Criterion, number>;
      total: number;
      threshold: number;
      revisionRounds: number;
      nextSteps: string[];
    };

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

export interface Limits {
  /** Model calls a worker may make per round before the fallback path is taken. */
  maxAttempts: number;
  /** Backoff before retry n is `backoffBaseMs * 2^(n-1)`. */
  backoffBaseMs: number;
  /** A worker model call is aborted after this long. */
  workerTimeoutMs: number;
  /** Revision rounds the judge may request. */
  maxRevisions: number;
  /** Minimum rubric total (out of 20) for approval. */
  threshold: number;
  /** No single criterion may score below this. */
  floor: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxAttempts: 3,
  backoffBaseMs: 350,
  workerTimeoutMs: 1500,
  maxRevisions: 1,
  threshold: 16,
  floor: 2,
};

export const MAX_SCORE = RUBRIC.length * 5;
