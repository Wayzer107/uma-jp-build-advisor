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
    version: "0.5.0",
  },
  {
    instructions: [
      "Use for Umamusume / Uma Musume / ウマ娘 builds, support cards, pulls, skills, races and my collection. Start builds and comparisons with build.get_context for the selected JP (ja) or Global server. Check current server-specific strategy concurrently. For simple facts, use reference.search_records or inventory.query_records directly.",
      "Present finished decks once with build.present_recommendation. Send six support IDs with reasons, exactly one owned:false rental, and one or two variants as changed slots with tradeoffs. The server fills catalog fields, ownership, stats and artwork. For a card explanation, answer directly without rebuilding.",
      "Global names, mechanics and availability take precedence. Matched JP artwork, aliases and marked supplemental links can help. Never mix private inventories. Unknown ownership stays unknown. Only import, sync or publish when requested.",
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
