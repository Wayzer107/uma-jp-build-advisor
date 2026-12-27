import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig, type AdvisorConfig } from "../config.js";
import { getRecord, matchingIds, readIndex, readManifest, type CatalogRecord, type SupportFilter } from "../repositories/catalog-reader.js";
import { inventorySummary } from "../repositories/inventory-query.js";
import { readProfile } from "../repositories/profile-reader.js";
import { withSharedLinks } from "../repositories/shared-records.js";
import { MCP_REPLY_BUDGET, replyBytes } from "./response-budget.js";

const roles = ["Speed", "Stamina", "Power", "Guts", "Wit", "Pal", "Group"] as const;
const query = z.string().trim().min(1).max(120);
const id = z.string().regex(/^\d{1,12}$/);
const inputSchema = z.object({
  server: z.enum(["ja", "global"]),
  trainee: query.optional().describe("Outfit ID or trainee name. Ambiguous names return multiple outfits."),
  scenario_id: id.optional(),
  support_queries: z.array(query).min(1).max(12).optional().describe("Exact support IDs or names, including type and rarity. Includes unowned cards."),
  support_types: z.array(z.enum(roles)).min(1).max(7).optional().describe("Shortlist by type. Defaults to all types unless support_queries is supplied."),
  skill_ids: z.array(id).min(1).max(10).optional().describe("Prioritize cards teaching these exact skills via hints or events."),
  per_type: z.number().int().min(1).max(4).optional().describe("Owned candidates per type, default 2. Also returns one potential rental per type."),
}).strict();

type Copy = { owned?: boolean; limit_break?: number | null; level?: number | null };
type Candidate = { id: string; card: SupportFilter; hits: number; owned: boolean; lb: number };
const localized = (text: any) => text?.en || text?.ja || null;

function cardFacts(record: CatalogRecord, copy: Copy | undefined, known: boolean) {
  const hints = (record.hints_and_rewards as any[]).filter(link => link.skill_ref_status === "resolved");
  const events = (record.event_skill_links_gametora as any[]).filter(link => link.ref_status === "resolved");
  return {
    id: String(record.id), name: record.name, character_id: record.character_id, type: record.support_type,
    rarity: record.rarity_label, owned: copy?.owned ?? (known ? false : null),
    lb: copy?.limit_break ?? null, level: copy?.level ?? null, url: record.gametora?.url ?? undefined,
    hints: hints.map(link => [link.skill_id, link.skill_name]),
    event_skills: events.map(link => [link.skill_id, link.skill_name]),
    jp_supplement: record.jp_supplement,
    effects: (record.effects as any[]).map(effect => localized(effect.name_text) ?? effect.type_code),
    unique: (record.unique_effect_rows as any[]).map(row => [row.level_requirement_raw, localized(row.description_text)]),
  };
}

function traineeFacts(record: CatalogRecord, owned: boolean | null) {
  const base = record.rarity_data?.find((row: any) => row.rarity === record.rarity);
  return {
    id: String(record.id), name: record.name, character_id: record.chara_id, owned,
    url: record.gametora?.url ?? undefined, growth_rates: record.growth_rates, base_rarity: record.rarity,
    base_stats: base?.base_stats, aptitudes_raw: base?.aptitudes_raw,
    skills: record.available_skills?.map((row: any) => [row.skill_id, row.skill_name, row.need_rank]),
  };
}

async function readBuildContext(config: AdvisorConfig, input: z.infer<typeof inputSchema>) {
  const { server, trainee, support_queries = [], per_type = 2, skill_ids = [], scenario_id } = input;
  const [manifest, saved] = await Promise.all([readManifest(config, server), readProfile(config, server)]);
  const status = {
    server, catalog_status: manifest.coverage_status, catalog_generated_at_utc: manifest.generated_at_utc,
    unavailable_fields: manifest.unavailable_fields, inventory: inventorySummary(saved),
  };
  if (manifest.coverage_status === "source_unavailable") return status;
  const profile = saved.status === "available" ? saved.profile : null;
  const known = (key: "supports" | "trainees") => profile?.[key] != null && !profile.partial_sections.includes(key);
  const copies = new Map<string, Copy>();
  for (const item of profile?.supports ?? []) {
    const copy = item as Copy & { support_id: string };
    copies.set(String(copy.support_id), copy);
  }
  const [index, traineeIds, lookups, scenario, skills] = await Promise.all([
    readIndex(config, server, "support_card"),
    trainee ? matchingIds(config, server, "trainee_outfit", trainee).then(m => m.ids) : [],
    Promise.all(support_queries.map(async query => {
      const { ids } = await matchingIds(config, server, "support_card", query);
      return { query, total: ids.length, ids: ids.slice(0, 4) };
    })),
    scenario_id ? getRecord(config, server, "scenario", scenario_id) : undefined,
    Promise.all([...new Set(skill_ids)].map(async id => {
      const record = await getRecord(config, server, "skill", id);
      return record ? { id, name: record.name, description: localized(record.description_text), activation: record.activation }
        : { id, status: "not_found" };
    })),
  ]);
  const outfits = await Promise.all(traineeIds.slice(0, 5).map(async id => {
    const record = await getRecord(config, server, "trainee_outfit", id);
    const owned = profile?.trainees?.some((t: any) => String(t.trainee_outfit_id) === id && t.owned === true);
    return record ? traineeFacts(record, owned || (known("trainees") ? false : null)) : { id, status: "unavailable" };
  }));
  const excluded = new Set(outfits.flatMap(t => "character_id" in t ? [t.character_id] : []));
  const types = new Set(input.support_types ?? (support_queries.length ? [] : roles));
  const wanted = new Set(skill_ids.map(Number));
  const candidates: Candidate[] = [];
  for (const [id, card] of Object.entries(index.support_filters ?? {})) {
    if (excluded.size === 1 && excluded.has(card.character_id) && card.type !== "Group") continue;
    const copy = copies.get(id);
    candidates.push({ id, card, hits: card.skills.filter(skill => wanted.has(skill)).length,
      owned: copy?.owned === true, lb: copy?.limit_break ?? -1 });
  }
  const rarity = (c: Candidate) => c.card.rarity === "SSR" ? 3 : c.card.rarity === "SR" ? 2 : 1;
  const byFit = (a: Candidate, b: Candidate) => b.hits - a.hits || rarity(b) - rarity(a);
  const recent = (a: Candidate, b: Candidate) => (b.card.released ?? "").localeCompare(a.card.released ?? "") || Number(b.id) - Number(a.id);
  const selected = new Set(lookups.flatMap(match => match.ids));
  const shortlists = [...types].map(type => {
    const pool = candidates.filter(c => c.card.type === type);
    const owned = pool.filter(c => c.owned).sort((a,b) => byFit(a,b) || b.lb - a.lb || recent(a,b));
    const rentals = pool.filter(c => !c.owned || c.lb < 4).sort((a,b) => byFit(a,b) || recent(a,b));
    const ids = owned.slice(0, per_type).map(c => c.id);
    const rental = rentals.find(c => !ids.includes(c.id) && c.hits === rentals[0].hits) ?? rentals[0];
    for (const id of ids) selected.add(id);
    if (rental) selected.add(rental.id);
    return { type, owned_count: known("supports") ? owned.length : null, owned: ids, rental_option: rental?.id ?? null };
  });
  const cards = [];
  const ids = [...selected];
  for (let start = 0; start < ids.length; start += 8) {
    cards.push(...await Promise.all(ids.slice(start, start + 8).map(async id => {
      const record = await withSharedLinks(config, await getRecord(config, server, "support_card", id));
      return record ? cardFacts(record, copies.get(id), known("supports")) : { id, status: "unavailable" };
    })));
  }
  return {
    ...status,
    trainee: trainee ? { query: trainee, total: traineeIds.length, outfits } : undefined,
    scenario: scenario_id ? scenario ?? { id: scenario_id, status: "not_found" } : undefined,
    matches: lookups, shortlists, cards, requested_skills: skills.length ? skills : undefined,
    selection: index.support_filters
      ? "Shortlist only. Ordered by requested skill matches, rarity, owned LB, then release date. Rental options omit maxed copies. Check target fit and current strategy. Only listed subsets are shown."
      : "This catalog has no shortlist index. Use support_queries or inventory.query_records.",
    fields: "LB and level describe saved copies only. Skills are [ID, name], trainee skills add rank. Unique effects are [raw unlock level, description]. JP supplements are unconfirmed on Global. Use reference.get_records for precise effect values.",
  };
}

export function registerBuildContext(server: McpServer) {
  server.registerTool("build.get_context", {
    title: "Plan an Umamusume deck from my collection",
    description: "Start JP or Global Umamusume builds, deck revisions, borrow choices and card comparisons here. One read includes catalog gaps, private collection status, trainee variants, named cards, hints, effects, and owned and rental shortlists. Use exact IDs for specific variants. This is candidate evidence, not a finished recommendation.",
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    inputSchema,
  }, async input => {
    try {
      const { config } = await loadConfig();
      const data = await readBuildContext(config, input);
      if (replyBytes(data) > MCP_REPLY_BUDGET) throw new Error("Narrow the number of support queries or types.");
      return { content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data };
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: String(error) }] };
    }
  });
}
