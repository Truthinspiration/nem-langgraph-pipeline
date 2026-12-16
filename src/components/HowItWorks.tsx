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
    text: "The first agent splits your question into three jobs: research, risk and cost.",
    tech: "The planner turns the brief into three tasks, one per specialist. Its output is validated against a schema before anything else runs.",
  },
  {
    name: "Work at the same time",
    text: "Three specialists start together, so the job takes as long as the slowest one, not all three added up.",
    tech: "A conditional edge returns one Send per task. LangGraph runs the three worker subgraphs in the same superstep, and reducers merge their results into shared state.",
  },
  {
    name: "Recover from failure",
    text: "If a specialist fails, it waits and tries again, up to three times. After that it gives a shorter answer, clearly marked.",
    tech: "Inside each worker, a failed, timed-out or malformed model call routes to a backoff node and back, up to three attempts. After that a fallback node asks for a shorter answer and marks it degraded.",
  },
  {
    name: "Check the work",
    text: "A judge scores the result out of 20. Fixed rules turn the score into a decision, so the AI cannot wave its own work through.",
    tech: "The judge scores coverage, evidence, consistency and actionability. Pipeline code, not the model, turns the scores into a verdict: approve, send named workers back once, or reject.",
  },
  {
    name: "Deliver, or say no",
    text: "Good work becomes a brief with any warnings listed. Weak work is refused, with reasons and next steps.",
    tech: "Approval assembles the brief with any caveats. Rejection is its own node and ends the run with reasons and next steps. It is an outcome, not a crash.",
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
            <details className="mt-2.5 text-xs text-dim">
              <summary className="cursor-pointer hover:text-bone">Technical detail</summary>
              <p className="mt-1.5 leading-relaxed">{step.tech}</p>
            </details>
          </li>
        ))}
      </ol>
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="panel min-w-0 p-4">
          <h3 className="label">For engineers: the real code that connects the agents (src/pipeline/graph.ts)</h3>
          <pre className="mt-3 overflow-x-auto font-mono text-xs leading-relaxed text-bone/85">
            <code>{graphSnippet()}</code>
          </pre>
        </div>
        <div className="panel p-4">
          <h3 className="label">What is real and what is scripted</h3>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-bone/80">
            <li>
              <span className="text-bone">Real:</span> the order of work, the three agents running together, every retry, and the judge&apos;s decision. The picture
              above is drawn from the running system, a LangGraph <code className="font-mono text-xs">StateGraph</code>.
            </li>
            <li>
              <span className="text-bone">Real:</span> how it handles failure. The failures are triggered on purpose, but the code that recovers cannot tell them
              from genuine ones.
            </li>
            <li>
              <span className="text-bone">Prepared in advance:</span> the text the planner and specialists write for these three questions. The judge is a set of
              rules that scores whatever it is given, so thin work really does change the result.
            </li>
            <li>
              <span className="text-bone">With an API key:</span> all four roles call a real model (Gemini or Claude) instead, under the same checks and limits. It has been run on
              Gemini, and the results are in the README. This public page always uses the prepared text.
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
