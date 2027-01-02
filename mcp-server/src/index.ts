import { version } from "./version.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerBuildView } from "./tools/build-view.js";
import { registerGameImageTools } from "./tools/game-images.js";
import { registerInventoryTools } from "./tools/inventory.js";
import { registerMaintenanceTools } from "./tools/maintenance.js";
import { registerReferenceTools } from "./tools/reference.js";
import { registerBuildContext } from "./tools/build-context.js";
import { PRESENT_BUILD } from "./tools/presentation-guidance.js";

const server = new McpServer(
  {
    name: "uma-build-advisor",
    version,
  },
  {
    instructions: [
      PRESENT_BUILD,
      "Before selecting any deck run build.screen_ssrs across all SSR copies. Use build.optimize_deck for adaptive JP scenario 15 comparisons, then build.career_status. When these search tools are missing use automatic_search via build.queue_careers, including saved_parents for lineage searches. Refinement alone cannot compare the full field. Supply the winning job_id as primary simulation. Check screening completeness, finalist uncertainty and model gaps. Never claim global optimality.",
      "For Umamusume builds establish server, outfit, scenario, course, surface, distance, style, event and constraints. Start with build.get_context and its prior_evidence. Prefer the selected local catalog, collection, calculators and simulator. Use build.recall_evidence before repeating work across chats. Never routinely search for builds or recheck established mechanics online. Identify a specific decision-changing gap first. Target current event rules, new content or unresolved mechanics only when needed. Broader research only on explicit request. Treat server-specific community suggestions as candidates to test. Record reusable answers and fresh findings with build.save_evidence including original dates and links where used. Separate facts, inference and real simulation.",
      "Compare plausible full decks and rental allocations including upgraded owned cards. Use build.compare_decks and for JP scenario 15 use build.simulate_career for training outcomes. State stars, awakening, factors, runs, variability and model limits. JP uses unlock stages without levels. Judge marginal training, stat saturation, growth, skill points, cost, activation, scenario, parent and native overlap, consistency and ceiling at actual unlock stages or Global levels. State assumed Global caps. Never rank by rarity, release, LB or hint count. Treat skill links as leads. For JP events fetch the relevant training_event records via reference.get_records. Set race_target for JP careers. For JP team_trials, give style and course or distance and surface for automatic activation estimates. Check activation_model assumptions and fallbacks. Compare careers using the same model version. Include unique.level if known. Omit unsupported finishes and bonuses. Separate team win. Check hint fit and skipped effects. Simulated frequencies are not real game odds.",
      "Use build.training_session for a JP scenario 15 snapshot and placement odds. Choose a matching objective. For long comparisons use build.queue_careers or build.refine_deck with explicit targets and substitutions. Track job_id via build.career_status. Check state before polling. Reuse matching completed jobs. Distinguish replayed results from fresh samples. Use build.skill_costs and build.course_activation for skill packages. For a finished JP runner, use build.team_trials_score with activation_target including displayed Wit and race details. Prefer automation to guessed tier rates. Use explicit rates on Global.",
      "Team Trials: reliable cost-efficient scoring, repeat activations, rating and wins. Champions Meeting: course timing, stamina, field and win rate. League of Heroes: positioning and bad-finish risk. Tailor farming to rating or inheritance goals.",
      "Each trainee has its own target, guidance, constraints and deck. Six IDs, one owned:false rental unless explicitly exempted. Explain best competing options per slot with evidence, losses and switch conditions. Author all comparisons and meaningful variants including plan changes, or none. Reuse prior evidence for follow-ups. Never mix servers or change inventories without request.",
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
