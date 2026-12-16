"use client";

import { useState } from "react";
import { FAILURE_KINDS, type FailureKind } from "@/llm/faults";
import { MAX_BRIEF_CHARS, MIN_BRIEF_CHARS, PRESET_BRIEFS } from "@/pipeline/presets";
import { FAILURE_KIND_LABEL, getScenario, SCENARIOS, type ScenarioId } from "@/pipeline/scenarios";
import { ROLE_LABEL, ROLES, type Role } from "@/pipeline/types";
import type { RunOptions } from "./useRun";

interface Props {
  mode: "scripted" | "live" | null;
  running: boolean;
  onRun: (options: RunOptions) => void;
  onCancel: () => void;
}

export function Controls({ mode, running, onRun, onCancel }: Props) {
  const [briefId, setBriefId] = useState<string | null>(PRESET_BRIEFS[0]!.id);
  const [custom, setCustom] = useState("");
  const [scenarioId, setScenarioId] = useState<ScenarioId>("happy");
  const [role, setRole] = useState<Role>("risk");
  const [kind, setKind] = useState<FailureKind>("error");
  const scenario = getScenario(scenarioId);
  const live = mode === "live";
  const customValid = custom.trim().length >= MIN_BRIEF_CHARS;
  const canRun = mode !== null && (briefId !== null || (live && customValid));
  const effectiveKind = live && kind === "timeout" ? "error" : kind;

  return (
    <form
      className="panel space-y-5 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canRun && !running) onRun({ briefId, brief: briefId === null ? custom : null, scenario: scenarioId, role, kind: effectiveKind });
      }}
    >
      <fieldset>
        <legend className="label">1. Pick a decision</legend>
        <div className="mt-2 space-y-1.5">
          {PRESET_BRIEFS.map((preset) => (
            <label
              key={preset.id}
              className={`block cursor-pointer rounded-lg border px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-acid ${
                briefId === preset.id ? "border-acid/70 bg-ink-2" : "border-line text-dim hover:text-bone"
              }`}
            >
              <input type="radio" name="brief" className="sr-only" checked={briefId === preset.id} onChange={() => setBriefId(preset.id)} />
              {preset.brief}
            </label>
          ))}
          <label
            className={`block rounded-lg border px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-acid ${
              briefId === null ? "border-acid/70 bg-ink-2" : "border-line text-dim"
            } ${live ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}
          >
            <input type="radio" name="brief" className="sr-only" disabled={!live} checked={briefId === null} onChange={() => setBriefId(null)} />
            Write your own
          </label>
        </div>
        {briefId === null && live && (
          <textarea
            className="field mt-2 min-h-20 text-sm"
            value={custom}
            maxLength={MAX_BRIEF_CHARS}
            onChange={(event) => setCustom(event.target.value)}
            placeholder="A decision you want a brief on, as one question."
            aria-label="Your brief"
          />
        )}
        {!live && (
          <p className="mt-2 text-xs leading-relaxed text-dim">
            Your own question is off in this demo, because the agents&apos; text is only prepared for these three.
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend className="label">2. Choose what goes wrong</legend>
        <div className="mt-2 space-y-1.5">
          {SCENARIOS.map((s) => (
            <label
              key={s.id}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-acid ${
                scenarioId === s.id ? "border-acid/70 bg-ink-2" : "border-line text-dim hover:text-bone"
              }`}
            >
              <input type="radio" name="scenario" className="sr-only" checked={scenarioId === s.id} onChange={() => setScenarioId(s.id)} />
              <span>{s.label}</span>
              <span className={`chip shrink-0 ${s.expectedStatus === "approved" ? "text-dim" : "border-fail/40 text-fail"}`}>{s.expectedStatus}</span>
            </label>
          ))}
        </div>
        <dl className="mt-3 space-y-1.5 text-xs leading-relaxed">
          <div>
            <dt className="inline text-dim">What breaks: </dt>
            <dd className="inline">{scenario.injects}</dd>
          </div>
          <div>
            <dt className="inline text-dim">What should happen: </dt>
            <dd className="inline">{scenario.expect}</dd>
          </div>
        </dl>
      </fieldset>

      {scenario.usesWorker && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Which agent fails</span>
            <select className="field mt-1.5 py-2 text-sm" value={role} onChange={(event) => setRole(event.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </label>
          {scenario.usesKind && (
            <label className="block">
              <span className="label">How it fails</span>
              <select className="field mt-1.5 py-2 text-sm" value={effectiveKind} onChange={(event) => setKind(event.target.value as FailureKind)}>
                {FAILURE_KINDS.map((k) => (
                  <option key={k} value={k} disabled={live && k === "timeout"}>
                    {FAILURE_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary flex-1" disabled={!canRun || running}>
          {running ? "Running" : "Run the team"}
        </button>
        {running && (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
