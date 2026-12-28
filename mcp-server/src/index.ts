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
    version: "0.10.1",
  },
  {
    instructions: [
      "For Umamusume builds establish server, outfit, scenario, course, surface, distance, style, event and constraints. Start with build.get_context and its prior_evidence. Prefer the selected local catalog, collection, calculators and simulator. Use build.recall_evidence before repeating work across chats. Never routinely search for builds or recheck established mechanics online. Identify a specific decision-changing gap first. Target current event rules, new content or unresolved mechanics only when needed. Broader research only on explicit request. Treat server-specific community suggestions as candidates to test. Record reusable answers and fresh findings with build.save_evidence including original dates and links where used. Separate facts, inference and real simulation.",
      "Compare plausible full decks and rental allocations including upgraded owned cards. Use build.compare_decks and for JP scenario 15 use build.simulate_career for training outcomes. State stars, awakening, factors, runs, variability and model limits. JP uses unlock stages without levels. Judge marginal training, stat saturation, growth, skill points, cost, activation, scenario, parent and native overlap, consistency and ceiling at actual unlock stages or Global levels. State assumed Global caps. Never rank by rarity, release, LB or hint count. Treat skill links as leads. For JP events fetch the relevant training_event records via reference.get_records. Set race_target for JP careers. For JP team_trials, give style and course or distance and surface for automatic activation estimates. Include unique.level if known. Omit unsupported finishes and bonuses. Separate team win. Check hint fit and skipped effects. Simulated frequencies are not real game odds.",
      "Use build.training_session for a JP scenario 15 snapshot and placement odds. Choose a matching objective. For long comparisons use build.queue_careers or build.refine_deck with explicit targets and substitutions. Track job_id via build.career_status. Check state before polling. Reuse matching completed jobs. Distinguish replayed results from fresh samples. Use build.skill_costs and build.course_activation for skill packages. For a finished JP runner, use build.team_trials_score with activation_target including displayed Wit and race details. Prefer automation to guessed tier rates. Use explicit rates on Global.",
      "Team Trials: reliable cost-efficient scoring, repeat activations, rating and wins. Champions Meeting: course timing, stamina, field and win rate. League of Heroes: positioning and bad-finish risk. Tailor farming to rating or inheritance goals.",
      "Present 1–5 finished builds together in ONE build.present_recommendation call so users can switch trainees, including when you choose the trainees. First trainee at top level, the rest in additional_builds in requested order, on the same server. Each row has its own target, guidance, constraints and deck. Variants are only for that same trainee. Six IDs, one owned:false rental unless explicitly exempted. Explain best competing options per slot with evidence, losses and switch conditions. Author all comparisons and meaningful variants including plan changes, or none. Reuse prior evidence for follow-ups. Never mix servers or change inventories without request.",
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
