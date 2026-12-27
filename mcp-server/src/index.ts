import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerBuildView } from "./tools/build-view.js";
import { registerGameImageTools } from "./tools/game-images.js";
import { registerInventoryTools } from "./tools/inventory.js";
import { registerMaintenanceTools } from "./tools/maintenance.js";
import { registerReferenceTools } from "./tools/reference.js";
import { registerBuildContext } from "./tools/build-context.js";

const server = new McpServer(
  {
    name: "uma-build-advisor",
    version: "0.8.0",
  },
  {
    instructions: [
      "For Umamusume builds establish server, outfit, scenario, course, surface, distance, style, event and constraints. Use build.get_context and current JP Japanese or Global strategy research together. Cross-check official rules and reasoned tests with that catalog. Cite dated links. Separate facts, inference and real simulation.",
      "Compare plausible full decks and rental allocations including upgraded owned cards. Use build.compare_decks and for JP scenario 15 use build.simulate_career for training outcomes. State stars, awakening, factors, runs, variability and model limits. JP uses unlock stages without levels. Judge marginal training, stat saturation, growth, skill points, cost, activation, scenario, parent and native overlap, consistency and ceiling at actual unlock stages or Global levels. State assumed Global caps. Never rank by rarity, release, LB or hint count. Event links are unverified.",
      "Use build.training_session for a JP scenario 15 snapshot and placement odds. Choose a matching objective. For long comparisons use build.queue_careers or build.refine_deck with explicit targets and substitutions. Track job_id via build.career_status. Wait for completion before interpreting results. Use build.skill_costs and build.course_activation for skill packages. Estimate Team Trials via build.team_trials_score only with explicit probability assumptions.",
      "Team Trials: reliable cost-efficient scoring, repeat activations, rating and wins. Champions Meeting: course timing, stamina, field and win rate. League of Heroes: positioning and bad-finish risk. Tailor farming to rating or inheritance goals.",
      "Present finished decks once with build.present_recommendation. Six IDs, one owned:false rental unless explicitly exempted. Explain best competing options per slot with evidence, losses and switch conditions. Author all comparisons and meaningful variants including plan changes, or none. Reuse prior evidence for follow-ups. Never mix servers or change inventories without request.",
    ].join(" "),
  },
);

registerBuildContext(server);
registerReferenceTools(server);
registerInventoryTools(server);
registerMaintenanceTools(server);
registerGameImageTools(server);
registerBuildView(server);

const transport = new StdioServerTransport();
await server.connect(transport);
