# A Team That Recovers

A team of AI agents that checks its own work, and keeps going when one of them fails.

**The problem.** AI services fail: they time out, return nonsense or give thin answers. If one step breaks, the whole job should not.

**What this does.** One agent splits a business decision into tasks, three specialists work at the same time, and a judge accepts the result, sends it back once, or rejects it. You can break an agent on purpose and watch the team recover.

**What is real.** The teamwork, retries and judging run for real. In the hosted demo the agents' written text was prepared in advance, so it does not call a live AI model.

In technical terms, this is a multi-agent pipeline built on [LangGraph](https://langchain-ai.github.io/langgraphjs/) with parallel workers, retry with backoff, a fallback path and a judge. The pipeline writes a decision brief. Give it a question such as "Should a 12-person team move its self-hosted Postgres to a managed service?" and a planner splits it into research, risk and cost tasks, three workers answer them at the same time, and a judge scores the result against a rubric and approves it, sends a worker back, or rejects it.

![The graph after a run where the risk worker failed three times and the fallback path was used](docs/screenshot.png)

## How it works

```mermaid
graph TD
  planner --> research & risk & cost
  subgraph worker["each worker is this subgraph"]
    attempt -. "failed, attempts left" .-> backoff --> attempt
    attempt -. "attempts exhausted" .-> fallback
  end
  research & risk & cost --> judge
  judge -. approve .-> finalize
  judge -. "revise (once)" .-> research & risk & cost
  judge -. reject .-> reject
```

1. **Plan.** The `planner` node asks the model for three tasks, one per specialist. The reply is validated against a zod schema before anything else runs.
2. **Fan out.** A conditional edge returns one `Send` per task. LangGraph runs the three worker subgraphs in the same superstep. Reducers on the shared state keys merge their concurrent writes.
3. **Retry.** Inside a worker, `attempt` makes one model call with a deadline and validates the reply. A thrown error, a timeout or a reply that fails the schema routes to `backoff` and back to `attempt`, with the delay doubling, up to three attempts.
4. **Fall back.** When attempts run out, `fallback` asks for a shorter answer and marks the result as degraded. If that call fails too, the worker returns a placeholder with no analysis. Either way the worker finishes and the others are not held up.
5. **Judge.** The `judge` node scores coverage, evidence, consistency and actionability from 0 to 5. Pipeline code, not the model, turns the scores into a verdict: approve at 16 of 20 with nothing below 2; otherwise send the weak workers back with feedback, once; otherwise reject. A missing section can never be approved.
6. **Finish or reject.** `finalize` assembles the brief and lists any degraded section as a caveat. `reject` is its own node: the run ends with reasons and next steps instead of an exception.

The wiring is about fifteen lines in [`src/pipeline/graph.ts`](src/pipeline/graph.ts). The page shows those lines, read from the file at build time.

### What the UI is drawn from

- The graph picture uses the node and edge lists LangGraph reports for the compiled graph and for the worker subgraph (`getGraphAsync()`). Only the coordinates are chosen in the UI.
- Every event on screen is written by a graph node to LangGraph's custom stream channel as it runs, and forwarded to the browser as NDJSON.
- The timing panel puts each model call on a shared time axis, so the overlap between workers and each retry and backoff is visible.

`npm run graph:mermaid` prints LangGraph's own drawing with subgraphs expanded. It leaves out the edge from a successful `attempt` to `judge`, which is why the diagram above is written by hand.

### Failure scenarios

Failures are injected at the model boundary: a wrapper around the model makes it throw, hang or return the wrong shape for one worker. Nothing downstream knows the failure was injected, so the code that handles it is the code that would handle a real one.

| Scenario | What is injected | What happens |
|---|---|---|
| Nothing goes wrong | Nothing | Three workers in parallel, approved on the first pass |
| One agent fails, then recovers | The worker's first call fails | Backoff, attempt 2 succeeds, approved |
| One agent keeps failing, backup answer used | Every main call fails | Three attempts, then the fallback answer; approved with a caveat |
| Even the backup fails, judge says no | Main calls and the fallback call fail | No analysis from that worker; the judge rejects |
| Work is too thin, judge sends it back | A valid but thin first draft | The judge sends that worker back with feedback; the revision passes |
| Still too thin, judge says no | A thin answer every time | One revision is spent, then the judge rejects |

You choose which worker fails and how: a thrown error, a timeout, or malformed output.

### Scripted and live models

There is one model interface with two implementations.

- **Scripted**, used when no API key is set. Planner and worker text is pre-authored for three preset briefs and returned after a short delay. The judge is not scripted: it scores whatever sections are in state with a rule-based rubric, so a degraded, thin or missing section changes the scores and the verdict. Free-text briefs are disabled in this mode.
- **Live**, used when `ANTHROPIC_API_KEY` is set. All four roles call Claude with structured outputs. The replies go through the same schemas, limits and verdict rules, and free-text briefs are enabled.

The UI says which one is active.

## Run it

Requires Node 20.9 or later.

```bash
npm install
npm run dev          # http://localhost:3102
```

```bash
npm test             # 68 tests (vitest), including every scenario through the compiled graph
npm run lint
npm run typecheck
npm run build && npm start
npm run test:e2e     # drives the running production build in headless Chromium
```

The tests run the real graph with real timers scaled down. They cover each scenario's path and final status, that the three workers overlap in time, that a malformed reply triggers a retry, the retry and revision limits, cancellation, the verdict rules, the Claude adapter with a mocked SDK call, and the streaming route end to end.

## Deploy

```bash
npx vercel --prod
```

No environment variables are needed; the deploy runs the scripted model. Optional:

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY` | Agents call Claude and free-text briefs are enabled. |
| `ANTHROPIC_MODEL` | Model to use. Defaults to `claude-opus-5-5`. |

The run endpoint validates input, caps brief length, rate limits each client and caps concurrent runs, with tighter limits in live mode. Those limits are held in memory per server instance. Set a spend limit on any key used in a public deploy.

## Limitations

- The live Claude path is tested with a mocked SDK call. It has not been run against the real API from this repo, so prompt quality and timings in live mode are unverified.
- In scripted mode the planner and worker text does not respond to the judge's feedback: a revision returns the full pre-written answer. The routing around it is real.
- The scripted judge is a set of rules about structure (findings, evidence, recommendations, stances). It does not judge whether a claim is true.
- Timeout injection is only offered with the scripted model, where a call's deadline is 1.5 seconds. With a real model the deadline is 45 seconds.
- There is no persistence. LangGraph checkpointing would be the way to resume a run; this project does not use it.

## Layout

```
src/pipeline/graph.ts      the StateGraph and the worker subgraph
src/pipeline/state.ts      state annotations and reducers
src/pipeline/judge.ts      rubric and verdict rules
src/pipeline/run.ts        runs the graph and yields its event stream
src/pipeline/view.ts       folds events into what the UI draws
src/llm/                   model interface, scripted model, Claude model, fault injection
src/app/api/run            the streaming endpoint
src/components/            the UI
tests/
```

MIT licence. Built by Jayden Da Silva.
