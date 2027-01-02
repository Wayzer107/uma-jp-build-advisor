import { version } from "../version.js";
import { gzipSync } from "node:zlib";
import { viewWire, wireExtras, withDisplaySources } from "../types/view-wire.js";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { loadConfig } from "../config.js";
import { getRecord } from "../repositories/catalog-reader.js";
import { previousLineup, Replay, restoreLineup, saveLineup, viewReceipt } from "./lineup-replay.js";
import { collectRows } from "./lineup-draft.js";
import { saveEvidence } from "./reuse.js";
import { prepareResults, resultResolver } from "./presentation-results.js";
import { assembleBuild } from "./assemble-build.js";
import {
  LineupInput, LineupResult, lineupInputs, PresentationInput, PresentationResult, presentationInputs,
  type BuildRecommendation,
} from "../types/recommendation.js";

import { readStyleInput, reviewStyle } from "./evolution-presentation.js";
import { publishReport, registerBuildReports } from "./build-report.js";
import { buildArt } from "../types/build-art.js";
import { loadGameImages } from "./game-images.js";
import type { ImageRequest } from "../types/game-images.js";
import { MCP_REPLY_BUDGET } from "./response-budget.js";

const BUILD_VIEW_URI = "ui://uma-build-advisor/build-view-v" + version + ".html";
// Existing ChatGPT connections may retain a previous tool descriptor. Keep
// those resource addresses readable rather than breaking presentation.
const BUILD_VIEW_ALIASES = [
  "ui://uma-build-advisor/build-view-v0.24.1.html",
  "ui://uma-build-advisor/build-view-v0.24.0.html",
  "ui://uma-build-advisor/build-view-v0.23.0.html",
  "ui://uma-build-advisor/build-view-v0.16.0.html",
  "ui://uma-build-advisor/build-view-v0.15.2.html",
  "ui://uma-build-advisor/build-view-v0.15.1.html",
  "ui://uma-build-advisor/build-view-v0.15.0.html",
  "ui://uma-build-advisor/build-view-v0.14.2.html",
  "ui://uma-build-advisor/build-view-v0.14.1.html",
  "ui://uma-build-advisor/build-view-v0.14.0.html",
  "ui://uma-build-advisor/build-view-v0.13.0.html",
  "ui://uma-build-advisor/build-view-v0.12.1.html",
  "ui://uma-build-advisor/build-view-v0.12.0.html",
  "ui://uma-build-advisor/build-view-v0.11.0.html",
  "ui://uma-build-advisor/build-view-v0.10.1.html",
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

// Old widgets render only the root and shallow-merge a clicked deck option.
// Carry identity, guidance and constraints with the deck, clearing optional
// fields so that nothing from the lead trainee leaks into another plan.
function legacySwitches(others: BuildRecommendation[]) {
  return others.map(({ variants: _variants, ...build }, index) => ({
    ...build,
    lineup_index: index + 1,
    label: build.trainee.name.replace(/^\[[^\]]+\]\s*/u, "") || build.trainee.name,
    tradeoff: build.trainee.reason,
    constraints: build.constraints ?? {},
    training: build.training ?? [],
    evolutions: build.evolutions ?? [],
    event_choices: build.event_choices ?? [],
  }));
}

const presentationOptions = {
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  _meta: {
    ui: { resourceUri: BUILD_VIEW_URI, visibility: ["model", "app"] as ("model" | "app")[] },
    "openai/outputTemplate": BUILD_VIEW_URI,
    "openai/widgetAccessible": true,
    "openai/toolInvocation/invoking": "Checking decks and loading card stats…",
    "openai/toolInvocation/invoked": "Build options ready",
  },
};

async function present(input: z.infer<typeof PresentationInput> | z.infer<typeof LineupInput>) {
  const { config } = await loadConfig();
  const grouped = "builds" in input;
  const legacy = !grouped && input.constraints?.preferences?.some(p =>
    p.startsWith("additional_builds=") || p.startsWith("lineup="));
  const assembled: Awaited<ReturnType<typeof assembleBuild>>[] = [];
  let context = "";
  let prior: Awaited<ReturnType<typeof previousLineup>>;
  try {
    const attachResults = resultResolver();
    const submitted = grouped ? lineupInputs(input) : presentationInputs(input);
    const step = grouped ? undefined : input.lineup;
    prior = await previousLineup(config, submitted, input.append_to, step);
    for (const previous of prior?.builds ?? []) await reviewStyle(config, previous);
    const { rows, stage } = await collectRows(config, submitted, step);
    if (new Set(rows.map(b => b.trainee.id)).size !== rows.length)
      throw Error("Use one row per trainee outfit. Place alternate decks under its variants.");
    for (const [i, row] of rows.entries()) {
      context = rows.length > 1 ? `Build ${i + 1} (trainee #${row.trainee.id}): ` : "";
      readStyleInput(row);
      prepareResults(row);
      const built = await assembleBuild(config, row);
      await attachResults(row, built.recommendation);
      await reviewStyle(config, built.recommendation);
      assembled.push(built);
    }
    if (stage) {
      const { progress, text } = await stage();
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: viewWire(assembled[0].recommendation),
        _meta: { lineup_progress: progress },
      };
    }
  } catch (error) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: `Build not presented: ${context}${String(error)}. Check the proposal with build.get_context.` }],
    };
  }
  const builds = assembled.map(row => row.recommendation);
  const wire = builds.map(viewWire);
  const [first, ...others] = wire;
  const receipt = builds.map(b => b.trainee.name + " #" + b.trainee.id).join(" | ");
  const details = Object.assign({}, ...assembled.map(row => row.details));
  const all = [...(prior?.builds ?? []), ...builds];
  let report;
  try {
    report = await publishReport(config, all, { ...prior?.details, ...details });
  } catch (error) {
    return { isError: true, content: [{ type: "text" as const, text: "Build report unavailable. " + String(error) }] };
  }
  const ref = await saveLineup(config, builds, details, prior?.ref, report.ref).catch(() => undefined);
  if (prior && !ref) return { isError: true, content: [{ type: "text" as const,
    text: "Cannot save the second group for replay. Shorten repeated guidance and retry the same split." }] };
  const message = { type: "text" as const, text: [
    [`Widget roster (${builds.length}): ${receipt}`,
      ...(ref ? [viewReceipt(ref)] : []),
      ...(prior ? [viewReceipt(prior.ref, true),
        "Combined roster (" + all.length + "): " + all.map(b => b.trainee.name + " #" + b.trainee.id).join(" | ")] : []),
    ].join("\n"),
    ...(!others.length && !prior ? ["Only one trainee is in this widget. If recommending a team, include every trainee in a grouped call."] : []),
    ...(ref && !prior ? ["To add a second group in this reply use append_to=" + ref.id + " on its first row."] : []),
    report.message,
    ...all.filter(b => b.evolution_review?.length).map(b => b.trainee.name + " · " + b.evolution_review![0]),
  ].join("\n\n") };
  // Cached widgets read metadata and require explicit bibliography links.
  // Hosts can also replay only structuredContent and block widget calls. In
  // that channel the current widget understands the smaller, original rows.
  let earlier: string | undefined;
  if (prior && ref) {
    const pack = (rows: BuildRecommendation[]) => gzipSync(JSON.stringify({
      current: ref, earlier: prior.ref, builds: rows, details: prior.details,
    }), { level: 9 }).toString("base64");
    const compact = pack(prior.builds);
    const compatible = prior.builds.map(withDisplaySources);
    earlier = compatible.every((b, i) => b === prior.builds[i]) ? compact : pack(compatible);
    first.trainee = { ...first.trainee,
      lineup: { current: ref, earlier: prior.ref, report_id: report.ref.report_id, previous_gzip: compact } };
  }
  const response = {
    content: [message, report.link, report.htmlLink] as (typeof message | typeof report.embedded | typeof report.link)[],
    structuredContent: grouped ? { builds: wire } : !others.length ? first : {
      ...first, additional_builds: others,
      ...(legacy ? { variants: [...(first.variants ?? []), ...legacySwitches(others)] } : {}),
    },
    _meta: {
      lineup_ids: builds.map(b => b.trainee.id),
      view_extras: wireExtras(builds),
      previous_gzip: earlier,
      // Each linked view merges both detail maps. Avoid spending the image
      // budget on an identical second copy of shared supports.
      card_details: prior ? Object.fromEntries(Object.entries(details).filter(([id, value]) =>
        JSON.stringify(value) !== JSON.stringify(prior.details[id]))) : details,
      lineup_ref: ref,
      previous_lineup: prior?.ref,
      report_ref: report.ref,
    },
  };
  // Prioritize a complete interactive roster and the artwork of both groups.
  // Both original files always have their own private resource in content.
  const available = () => MCP_REPLY_BUDGET - Buffer.byteLength(JSON.stringify(response)) - 512;
  let budget = available();
  // When only one copy fits, current clients can use the structured copy
  // both with and without metadata. Older clients can still request replay.
  if (budget < 0 && response._meta.previous_gzip) {
    response._meta.previous_gzip = undefined;
    budget = available();
  }
  if (budget < 0 && first.trainee.lineup?.previous_gzip) {
    delete first.trainee.lineup.previous_gzip;
    budget = available();
  }
  if (budget < 0) return { isError: true, content: [{ type: "text" as const,
    text: "Builds exceed the reply limit. Keep all trainees, use job references, trim repeated wording and omit optional card comparisons. Keep all five stats, SP, percentiles and requested decks." }] };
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
  // A linked result opens on the first newly submitted deck. Load its
  // supports first even when only a few previews fit alongside the roster.
  const art = buildArt(prior ? [...builds, ...prior.builds] : builds);
  let artwork = budget > 2048 ? await loadGameImages(art, 0, budget) : undefined;
  if (artwork?.has_more && all.length > 1) {
    const compact = await loadGameImages(art, 0, budget, true);
    if (compact.next_offset > artwork.next_offset) artwork = compact;
  }
  const final = { ...response, _meta: { ...response._meta, artwork } };
  // Inline only when there is room after artwork. Never displace a portrait
  // with a second copy of the report.
  const free = MCP_REPLY_BUDGET - Buffer.byteLength(JSON.stringify(final)) - 512;
  const bytes = Buffer.byteLength(JSON.stringify(report.embedded));
  if (free > bytes) final.content[1] = report.embedded;
  if (free > 2 * bytes && bytes < 32_768) message.text += "\n\n" + report.text;
  return final;
}

export function registerBuildView(server: McpServer): void {
  registerBuildReports(server);
  registerAppTool(server, "build.restore_lineup", {
    title: "Restore the displayed lineup",
    description: "App-only recovery of this exact private Build View after an incomplete host replay.",
    inputSchema: Replay,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
  }, async (input: z.infer<typeof Replay>) => restoreLineup((await loadConfig()).config, input));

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
          "openai/widgetDescription": "Compare all five stats, gross SP, percentiles and reasons for each pick. Select a trainee to switch full builds in place. Each trainee has independent deck options, training, skills, legacy and evidence. Choose All builds to compare decks. Save HTML downloads an illustrated report for the whole roster, including both linked groups. Markdown and Copy are also available.",
        },
      }],
    }),
  );

  registerAppTool(
    server,
    "build.present_lineup",
    {
      ...presentationOptions,
      title: "Show a team of 2–5 Umamusume trainees",
      description: "Use for every multi-trainee build, team, or selection of runners, including reserves and trainees you suggest. One call with the entire ordered builds array. Each entry has a trainee, role, six supports, its own rental, guidance and optional deck variants. Check Widget roster against the names in your answer. Select style from evolution_fit before comparing raw scores. Pass race_target per trainee. Supply five stat goals and a simulation per deck (job_id or full finish summary), or unsimulated_reason for a static plan. For a split lineup or 6–10 trainees make two calls using append_to with the first Build View UUID on the second. Verify Combined roster. Always attach both original files to the reply, illustrated HTML and Markdown. Use the report receipt even without the widget. Reports, proposal leads and replay data are cached privately for up to one day.",
      inputSchema: LineupInput,
      outputSchema: LineupResult,
    },
    present,
  );

  registerAppTool(
    server,
    "build.present_recommendation",
    {
      ...presentationOptions,
      title: "Open the interactive Umamusume Build View",
      description: "Call before answering for one trainee, including revised or saved builds and requests to show the deck again. Displays the six game cards, skills and deck variants. Give each support_id a reason. Set owned:false for one rental with proposed LB. For multiple trainees use build.present_lineup or additional_builds. If one call per finalist is required, start lineup with the ordered outfit IDs, then use each returned draft UUID on the next call. Select style from evolution_fit before comparing raw scores. Pass race_target per trainee. Supply five stat goals and a simulation per deck (job_id or full finish summary), or unsimulated_reason for a static plan. For a split lineup or 6–10 trainees make two calls using append_to with the first Build View UUID on the second. Verify Combined roster. Always attach both original files to the reply, illustrated HTML and Markdown. Use the report receipt even without the widget. Reports, proposal leads and replay data are cached privately for up to one day.",
      inputSchema: PresentationInput,
      outputSchema: PresentationResult,
    },
    present,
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
