import { z } from "zod";
import { FAILURE_KINDS } from "@/llm/faults";
import { findPreset, MAX_BRIEF_CHARS, MIN_BRIEF_CHARS } from "./presets";
import { SCENARIO_IDS } from "./scenarios";
import { ROLES } from "./types";

export const RunRequestSchema = z.object({
  briefId: z.string().max(60).nullable().default(null),
  brief: z.string().max(MAX_BRIEF_CHARS).nullable().default(null),
  scenario: z.enum(SCENARIO_IDS).default("happy"),
  role: z.enum(ROLES).default("risk"),
  kind: z.enum(FAILURE_KINDS).default("error"),
});
export type RunRequest = z.infer<typeof RunRequestSchema>;

export type ResolvedBrief = { ok: true; brief: string; briefId: string | null } | { ok: false; error: string };

/** Presets work in both modes. Free text is only accepted when a real model is configured. */
export function resolveBrief(request: RunRequest, mode: "scripted" | "live"): ResolvedBrief {
  if (request.briefId !== null) {
    const preset = findPreset(request.briefId);
    return preset ? { ok: true, brief: preset.brief, briefId: preset.id } : { ok: false, error: "Unknown preset brief." };
  }
  if (mode === "scripted") return { ok: false, error: "Free-text briefs need a configured model. Choose a preset brief." };
  const brief = request.brief?.replace(/\s+/g, " ").trim() ?? "";
  if (brief.length < MIN_BRIEF_CHARS) return { ok: false, error: `Write a brief of at least ${MIN_BRIEF_CHARS} characters.` };
  return { ok: true, brief, briefId: null };
}
