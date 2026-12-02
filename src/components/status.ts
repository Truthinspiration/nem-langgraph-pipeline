import type { Status, Tone } from "@/pipeline/view";

export const STATUS_COLOR: Record<Status, string> = {
  idle: "var(--color-line)",
  running: "var(--color-info)",
  retrying: "var(--color-warn)",
  fallback: "var(--color-warn)",
  succeeded: "var(--color-acid)",
  degraded: "var(--color-warn)",
  failed: "var(--color-fail)",
  skipped: "var(--color-line)",
};

export const STATUS_TEXT: Record<Status, string> = {
  idle: "idle",
  running: "running",
  retrying: "retrying",
  fallback: "fallback",
  succeeded: "succeeded",
  degraded: "degraded",
  failed: "failed",
  skipped: "skipped",
};

export const STATUS_CLASS: Record<Status, string> = {
  idle: "text-dim",
  running: "border-info/50 text-info",
  retrying: "border-warn/50 text-warn",
  fallback: "border-warn/50 text-warn",
  succeeded: "border-acid/50 text-acid",
  degraded: "border-warn/50 text-warn",
  failed: "border-fail/50 text-fail",
  skipped: "text-dim",
};

export const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-dim",
  ok: "bg-acid",
  warn: "bg-warn",
  fail: "bg-fail",
  info: "bg-info",
};

export const isBusy = (status: Status) => status === "running" || status === "retrying" || status === "fallback";
export const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
