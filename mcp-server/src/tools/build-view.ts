import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { loadConfig } from "../config.js";
import { getRecord } from "../repositories/catalog-reader.js";
import { saveEvidence } from "./reuse.js";
import { assembleBuild } from "./assemble-build.js";
import { PresentationInput, PresentationResult, presentationInputs, recommendationText } from "../types/recommendation.js";

import { buildArt } from "../types/build-art.js";
import { loadGameImages } from "./game-images.js";
import type { ImageRequest } from "../types/game-images.js";
import { MCP_REPLY_BUDGET } from "./response-budget.js";

const BUILD_VIEW_URI = "ui://uma-build-advisor/build-view-v0.10.1.html";
// Existing ChatGPT connections may retain a previous tool descriptor. Keep
// those resource addresses readable rather than breaking presentation.
const BUILD_VIEW_ALIASES = [
  "ui://uma-build-advisor/build-view-v0.10.0.html",
  "ui://uma-build-advisor/build-view-v0.9.0.html",
  "ui://uma-build-advisor/build-view-v0.8.0.html",
  "ui://uma-build-advisor/build-view-v0.7.0.html",
  "ui://uma-build-advisor/build-view-v0.6.0.html",
  "ui://uma-build-advisor/build-view-v0.5.0.html",
  "ui://uma-build-advisor/build-view-v0.4.6.html",
  "ui://uma-build-advisor/build-view.html",
  "ui://uma-build-advisor/build-view-v0.4.1.html",
  "ui://uma-build-advisor/build-view-v0.4.2.html",
  "ui://uma-build-advisor/build-view-v0.4.3.html",
  "ui://uma-build-advisor/build-view-v0.4.4.html",
  "ui://uma-build-advisor/build-view-v0.4.5.html",
];

const SupportCardArtworkSchema = z.object({
  server: z.enum(["ja", "global"]),
  cards: z.array(z.object({
    support_id: z.string().regex(/^\d{1,12}$/),
    takeaway: z.string().trim().min(1).max(280),
  }).strict()).min(1).max(2),
}).strict();

function supportDisplayName(record: Record<string, any> | null, id: string): string {
  if (!record) return `Support card ${id}`;
  const englishSearchName = Array.isArray(record.search_names)
    ? record.search_names.find((name: unknown) => typeof name === "string" && /[a-z]/i.test(name))
    : null;
  return record.name_text?.en || englishSearchName || record.name_text?.ja || `Support card ${id}`;
}

export function registerBuildView(server: McpServer): void {
  for (const uri of [BUILD_VIEW_URI, ...BUILD_VIEW_ALIASES]) registerAppResource(
    server,
    "Umamusume build recommendation view",
    uri,
    {},
    async () => ({
      contents: [{
        uri,
        mimeType: RESOURCE_MIME_TYPE,
        text: await readFile(fileURLToPath(new URL("./ui/index.html", import.meta.url)), "utf8"),
        _meta: {
          ui: { csp: { resourceDomains: ["blob:"] } },
          "openai/widgetDescription": "Select a trainee to switch full builds in place. Each trainee has independent deck options, training, skills, legacy and evidence. Choose All builds to compare decks. The tool also returns the complete text recommendation; a brief chat summary can accompany this view.",
        },
      }],
    }),
  );

  registerAppTool(
    server,
    "build.present_recommendation",
    {
      title: "Compare Umamusume builds and support cards",
      description: "Show 1–5 trainees in one switcher. Include every trainee receiving a build, even those you suggested yourself. Never split the same set across calls. First at top level, others in additional_builds, in order, same server. Each has its own trainee, target, six-slot deck, constraints and guidance. Variants are only for changes to that same trainee. A brief private proposal is cached for up to one day as a starting point for follow-ups. Give each support_id a deck-specific reason. Set owned:false for one rental with proposed LB. Optional comparisons distinguish substitutes, conditional picks and rejections. Provide variants only for meaningful coordinated changes, with guidance overrides. No automatic swaps or options. Skip for standalone facts or explanations.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
      inputSchema: PresentationInput,
      outputSchema: PresentationResult,
      _meta: {
        ui: { resourceUri: BUILD_VIEW_URI, visibility: ["model", "app"] },
        "openai/outputTemplate": BUILD_VIEW_URI,
        "openai/toolInvocation/invoking": "Checking decks and loading card stats…",
        "openai/toolInvocation/invoked": "Build options ready",
      },
    },
    async (input: z.infer<typeof PresentationInput>) => {
      const { config } = await loadConfig();
      const assembled: Awaited<ReturnType<typeof assembleBuild>>[] = [];
      let context = "";
      try {
        const rows = presentationInputs(input);
        for (const [i, row] of rows.entries()) {
          context = rows.length > 1 ? `Build ${i + 1} (trainee #${row.trainee.id}): ` : "";
          assembled.push(await assembleBuild(config, row));
        }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `Build not presented: ${context}${String(error)}. Check the proposal with build.get_context.` }],
        };
      }
      const builds = assembled.map(row => row.recommendation);
      const [first, ...others] = builds;
      const response = {
        content: [{ type: "text" as const, text: builds.map((build, i) =>
          (others.length ? `Build ${i + 1} of ${builds.length}\n` : "") + recommendationText(build)
        ).join("\n\n") }],
        structuredContent: others.length ? { ...first, additional_builds: others } : first,
        // Checkpoint tables are catalog data keyed by ID. Copy-specific effects
        // and ownership stay on each resolved slot, even when IDs overlap.
        _meta: { card_details: Object.assign({}, ...assembled.map(row => row.details)) },
      };
      const budget = MCP_REPLY_BUDGET - Buffer.byteLength(JSON.stringify(response)) - 256;
      if (budget < 0) return { isError: true, content: [{ type: "text" as const,
        text: "Builds exceed the reply limit. Keep all trainees, shorten explanations and omit optional variants and comparisons." }] };
      // Only cache successful, complete sets. A lead is not verified strategy.
      for (const prior of builds) {
        await saveEvidence(config, {
          kind: "proposal", server: prior.server, trainee_id: prior.trainee.id,
          topic: (prior.scenario + " / " + prior.target).slice(0, 140),
          summary: prior.deck.map(s => s.support_id + (s.owned === false ? " rental" : "") + " — " + s.reason.slice(0, 150)).join("\n"),
          basis: "Previous proposal only. Recheck target, event, constraints, evidence and rental before use.",
          urls: [], checked_at: prior.evidence_checked_at,
        }).catch(() => undefined);
      }
      if (budget < 2048) return response;
      const artwork = await loadGameImages(buildArt(builds), 0, budget);
      return { ...response, _meta: { ...response._meta, artwork } };
    },
  );

  registerAppTool(
    server,
    "build.present_support_card_artwork",
    {
      title: "Show Umamusume support-card artwork",
      description: "Return the exact installed Japanese in-game artwork for up to two support cards as image content in the chat. Use catalog-confirmed support IDs and explain why each card matters. Global cards require a matching JP ID, character, type and rarity.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
      inputSchema: SupportCardArtworkSchema,
      _meta: { ui: { visibility: ["model"] } },
    },
    async ({ cards, server: selectedServer }: z.infer<typeof SupportCardArtworkSchema>) => {
      const { config } = await loadConfig();
      const records = await Promise.all(cards.map(({ support_id }) => getRecord(config, selectedServer, "support_card", support_id)));
      const known = cards.flatMap((card, index) => records[index] ? [{ ...card, record: records[index]! }] : []);
      const requests: ImageRequest[] = known.map((card) => ({
        server: selectedServer,
        kind: "support_card",
        catalog_id: card.support_id,
        variant: "portrait",
      }));
      const payload = requests.length ? await loadGameImages(requests, 0, MCP_REPLY_BUDGET - 12 * 1024) : { assets: [] };
      const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
        { type: "text", text: "Japanese in-game support-card artwork resolved by exact catalog ID from the installed game cache." },
      ];
      const results = cards.map((card, index) => {
        const record = records[index];
        const label = supportDisplayName(record, card.support_id);
        const image = payload.assets.find((asset) => asset.key === `${selectedServer}:support_card:${card.support_id}:portrait`);
        content.push({ type: "text", text: `${label} (support ID ${card.support_id}): ${card.takeaway}` });
        if (image?.status === "available" && image.mime_type === "image/webp" && image.data_base64) {
          content.push({ type: "image", data: image.data_base64, mimeType: image.mime_type });
        } else {
          content.push({ type: "text", text: record ? `Installed-game artwork unavailable: ${image?.reason || "the exact portrait is not in this host's verified cache"}` : "The exact support ID is absent from the selected catalog; no image was returned." });
        }
        return {
          support_id: card.support_id,
          catalog_record_found: Boolean(record),
          label,
          takeaway: card.takeaway,
          artwork_status: image?.status || (record ? "missing" : "unresolved"),
          reason: image?.reason || (record ? undefined : "Exact ID is absent from the Japanese catalog."),
        };
      });
      return {
        content,
        structuredContent: { server: selectedServer, source: "installed_japanese_game_cache", cards: results },
      };
    },
  );
}
