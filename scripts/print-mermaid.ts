/** npm run graph:mermaid: prints the compiled graph, subgraphs expanded, as Mermaid. */
import { createScriptedModel } from "../src/llm/scripted";
import { buildPipeline } from "../src/pipeline/graph";
import { DEFAULT_LIMITS } from "../src/pipeline/types";

const graph = buildPipeline({ llm: createScriptedModel(), limits: DEFAULT_LIMITS, now: () => 0 });
const drawable = await graph.getGraphAsync({ xray: true });
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ nodes: Object.keys(drawable.nodes), edges: drawable.edges }, null, 1));
} else {
  console.log(drawable.drawMermaid());
}
