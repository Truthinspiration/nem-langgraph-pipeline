import { readFileSync } from "node:fs";
import path from "node:path";

/** The graph wiring, cut straight out of src/pipeline/graph.ts when the page is built. */
function graphSnippet(): string {
  const source = readFileSync(path.join(process.cwd(), "src", "pipeline", "graph.ts"), "utf8");
  const start = source.indexOf("  return new StateGraph(PipelineState)");
  const end = source.indexOf(".compile();", start);
  if (start < 0 || end < 0) return "// see src/pipeline/graph.ts";
  return source
    .slice(start, end + ".compile();".length)
    .split("\n")
    .map((line) => line.replace(/^ {2}/, ""))
    .join("\n");
}

const STEPS = [
  {
    name: "Plan",
    text: "The planner turns the brief into three tasks, one per specialist. Its output is validated against a schema before anything else runs.",
  },
  {
    name: "Fan out",
    text: "A conditional edge returns one Send per task. LangGraph runs the three worker subgraphs in the same superstep, and reducers merge their results into shared state.",
  },
  {
    name: "Retry, then fall back",
    text: "Inside each worker, a failed, timed-out or malformed model call routes to a backoff node and back, up to three attempts. After that a fallback node asks for a shorter answer and marks it degraded.",
  },
  {
    name: "Judge",
    text: "The judge scores coverage, evidence, consistency and actionability. Pipeline code, not the model, turns the scores into a verdict: approve, send named workers back once, or reject.",
  },
  {
    name: "Finish or reject",
    text: "Approval assembles the brief with any caveats. Rejection is its own node and ends the run with reasons and next steps. It is an outcome, not a crash.",
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-6 space-y-5" aria-labelledby="how-heading">
      <h2 id="how-heading" className="text-xl font-medium tracking-tight">
        How it works
      </h2>
      <ol className="grid gap-3 md:grid-cols-5">
        {STEPS.map((step, i) => (
          <li key={step.name} className="panel p-3.5">
            <p className="label">
              <span className="text-acid">{String(i + 1).padStart(2, "0")}</span> {step.name}
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-bone/80">{step.text}</p>
          </li>
        ))}
      </ol>
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="panel min-w-0 p-4">
          <h3 className="label">The graph definition, from src/pipeline/graph.ts</h3>
          <pre className="mt-3 overflow-x-auto font-mono text-xs leading-relaxed text-bone/85">
            <code>{graphSnippet()}</code>
          </pre>
        </div>
        <div className="panel p-4">
          <h3 className="label">What is real and what is scripted</h3>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-bone/80">
            <li>
              The graph is a real <code className="font-mono text-xs">StateGraph</code>. The picture above is drawn from its own node and edge lists, and every event on
              screen is written by a node as it runs.
            </li>
            <li>
              Failures are injected at the model boundary: the model throws, hangs or returns the wrong shape. The pipeline cannot tell an injected failure from
              a real one, so the retry and fallback code that runs is the production path.
            </li>
            <li>
              Without an API key, planner and worker text is pre-authored for three briefs. The judge is not scripted: it scores whatever work is in state, so a
              thin or missing section changes the verdict.
            </li>
            <li>With an API key, all four roles call Claude with structured outputs and the same validation, limits and verdict rules apply.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}
