/**
 * npm run live [scenario]
 * Runs the preset briefs through the real graph with the live model set in .env.local
 * and prints what happened. The scenario defaults to "happy" (no injected failures).
 */
import { randomUUID } from "node:crypto";
import { createModel, currentMode, limitsFor } from "../src/llm";
import { PRESET_BRIEFS } from "../src/pipeline/presets";
import { runPipeline } from "../src/pipeline/run";
import { faultPlanFor, SCENARIO_IDS } from "../src/pipeline/scenarios";

async function main() {
  const { mode, model } = currentMode();
  if (mode !== "live") throw new Error("No key found. Add GEMINI_API_KEY to .env.local.");
  const scenario = SCENARIO_IDS.find((id) => id === (process.argv[2] ?? "happy"));
  if (!scenario) throw new Error(`Unknown scenario. Use one of: ${SCENARIO_IDS.join(", ")}`);
  console.log(`model ${model}, scenario ${scenario}`);

  for (const preset of PRESET_BRIEFS) {
    console.log(`\n# ${preset.brief}`);
    const faults = faultPlanFor(scenario, "risk", "error");
    for await (const event of runPipeline({ runId: randomUUID(), brief: preset.brief, briefId: null, llm: createModel(), limits: limitsFor("live"), faults })) {
      if (event.type === "attempt_finished") {
        const { role, round, attempt, kind, outcome, durationMs, error } = event.record;
        console.log(`${role} round ${round} try ${attempt} (${kind}): ${outcome} in ${durationMs} ms${error ? `, ${error}` : ""}`);
      }
      if (event.type === "decision") console.log(`judge: ${event.decision.verdict}, ${event.decision.total}/20. ${event.decision.reasons.join(" ")}`);
      if (event.type === "final") console.log(JSON.stringify(event.final, null, 2));
      if (event.type === "error") console.log(`error: ${event.message}`);
      if (event.type === "run_finished") console.log(`${event.status} in ${event.durationMs} ms`);
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
