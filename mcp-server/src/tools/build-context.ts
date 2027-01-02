import { automaticSearch, competitiveSearch } from "./search-guidance.js";
import { automaticRequest } from "./automatic-search.js";
import {Optimize,startOptimization} from "./optimization.js";
import { Screen } from "./screen.js";
import { optimize } from "./search.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig, type AdvisorConfig } from "../config.js";
import {
  getRecord,
  matchingIds,
  readIndex,
  readManifest,
  type CatalogRecord,
  type Server,
} from "../repositories/catalog-reader.js";
import { inventorySummary } from "../repositories/inventory-query.js";
import { readProfile } from "../repositories/profile-reader.js";
import { withSharedLinks } from "../repositories/shared-records.js";
import { Evaluation, Metrics } from "../types/card-details.js";
import { Constraints, ID, Proposal } from "../types/recommendation.js";
import { boundedPage, MCP_REPLY_BUDGET, replyBytes } from "./response-budget.js";
import {
  deckMetrics,
  effectName,
  evaluate,
  hints,
  events,
  label,
  regularAt,
  readEvidence,
  type Copy,
} from "./evidence.js";
import { Recall, Save, recall, saveEvidence } from "./reuse.js";
import { Refine } from "./refine.js";
import { Session, session } from "./session.js";
import { Costs, costs } from "./costs.js";
import { Course, course } from "./course.js";
import { Trials, trials } from "./trials.js";
import { online, refine, Queue, JobId, enqueue, status, cancel } from "./career-jobs.js";
import { Career, readRaceTarget, simulateCareer } from "./career.js";
import { asPick, resolver } from "./assemble-build.js";
import { traineeProgress } from "../repositories/trainee-progress.js";
import { inspectEvolutions, evolutionFor } from "./evolution-fit.js";
import { TargetFields, distances } from "./activation.js";
import { PRESENT_BUILD } from "./presentation-guidance.js";
import { ReportChunkMeta, reportFromTopic } from "./build-report.js";

const roles = ["Speed", "Stamina", "Power", "Guts", "Wit", "Pal", "Group"] as const;
const query = z.string().trim().min(1).max(120);
const server = z.enum(["ja", "global"]);
export const Context = z
  .object({
    server,
    trainee: query.optional(),
    topic: Recall.shape.query,
    course_id: Recall.shape.course_id,
    race_target: TargetFields.optional().describe("Supply distance and surface before choosing a style. Compare each outfit’s evolution_fit and replacement triggers."),
    event: Recall.shape.event,
    objective: Recall.shape.objective,
    scenario_id: ID.optional(),
    support_queries: z
      .array(query)
      .min(1)
      .max(24)
      .optional()
      .describe("Exact IDs or names. Include types separately to also browse the pool."),
    support_types: z.array(z.enum(roles)).min(1).max(7).optional(),
    skill_ids: z
      .array(ID)
      .min(1)
      .max(24)
      .optional()
      .describe("Skill mechanics and all indexed support sources. Does not bias ordering."),
    source_filter: z
      .boolean()
      .optional()
      .describe("Limit browsed pool to any requested skill link, including unverified events."),
    pool: z
      .enum(["all", "owned", "rental"])
      .optional()
      .describe(
        "Rental includes upgrades of owned cards. All shows saved copies when owned, potential rentals otherwise.",
      ),
    per_type: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Optional legacy page size per type. Use offset to continue each type."),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(120).optional(),
    outfit_offset: z.number().int().min(0).optional(),
    detail: z
      .enum(["overview", "full", "matrix"])
      .optional()
      .describe(
        "Use matrix for broad compact rows, overview for bonuses and skill IDs, full for named lookups with LB rows and event IDs.",
      ),
    rental_lb: z.number().int().min(0).max(4).optional().describe("Proposed rental LB, default 4."),
    sort_effect: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Optional regular effect code descending, unknown last. Only for explicit single-metric discovery.",
      ),
  })
  .strict();
type Evidence = Awaited<ReturnType<typeof readEvidence>>;
async function skillFacts(config: AdvisorConfig, server: Server, id: string, index: Evidence) {
  const skill = await getRecord(config, server, "skill", id);
  if (!skill) return { id, status: "not_found" };
  const raw = skill.raw_game_row ?? {};
  const sources: Record<string, number[]> = {};
  for (const link of skill.acquisition_sources ?? []) (sources[link.kind] ??= []).push(link.id);
  return {
    id,
    name: skill.name,
    description: label(skill.description_text),
    activation: skill.activation,
    timing_and_effects_raw: Object.fromEntries(
      Object.entries(raw).filter(
        ([k, v]) =>
          v && /^(float_ability_(time|value)|float_cooldown_time|ability_type|target_type|target_value)_/.test(k),
      ),
    ),
    base_cost: index?.costs[id] ?? null,
    same_group: index?.skill_groups[skill.group_id],
    related: skill.related_ids,
    linked_unique_versions: index?.unique_links[id],
    sources,
  };
}

async function outfit(
  config: AdvisorConfig,
  server: Server,
  id: string,
  index: Evidence,
  owned: boolean | null,
  progress: ReturnType<typeof traineeProgress>,
  target: z.infer<typeof TargetFields>,
  scenario?: CatalogRecord | null,
) {
  const r = await getRecord(config, server, "trainee_outfit", id);
  if (!r) return { id, status: "unavailable" };
  const base = r.rarity_data?.find((x: any) => x.rarity === r.rarity);
  const versions = [
    ...new Set<string>((r.rarity_data ?? []).flatMap((x: any) => x.skills.map((s: any) => String(s.skill_id)))),
  ];
  const evolution = await inspectEvolutions(config, server, r, index, target, progress);
  const routes = index?.routes[r.chara_id]?.filter(([s]) => !s || !scenario || String(s) === String(scenario.id));
  return {
    id,
    name: r.name,
    character_id: r.chara_id,
    owned,
    growth_rates: r.growth_rates,
    base_rarity: r.rarity,
    base_stats: base?.base_stats,
    aptitudes_raw: base?.aptitudes_raw,
    skills: r.available_skills?.map((s: any) => [s.skill_id, s.skill_name, s.need_rank]),
    unique_skills: await Promise.all(versions.map((key) => skillFacts(config, server, key, index))),
    saved_progress: progress,
    evolution_fit: evolution?.review,
    evolutions: evolution?.options,
    succession_upgrades: r.special_skill_upgrades,
    event_ids: r.training_event_ids,
    career_routes: routes?.map(([scenario_id, set, condition_set, priority]) => ({
      scenario_id,
      set,
      condition_set,
      priority,
      goals: index?.goals[set]?.filter(([, group]) => !scenario || scenario.scenario_group_ids?.includes(group)),
    })),
  };
}

export async function readBuildContext(config: AdvisorConfig, input: z.infer<typeof Context>) {
  const {
    server,
    trainee,
    support_queries = [],
    skill_ids = [],
    scenario_id,
    offset = 0,
    outfit_offset = 0,
    per_type,
  } = input;
  const [manifest, saved] = await Promise.all([readManifest(config, server), readProfile(config, server)]);
  const status = {
    server,
    catalog_status: manifest.coverage_status,
    catalog_generated_at_utc: manifest.generated_at_utc,
    unavailable_fields: manifest.unavailable_fields,
    inventory: inventorySummary(saved),
  };
  if (manifest.coverage_status === "source_unavailable") return status;
  const profile = saved.status === "available" ? saved.profile : null;
  const known = (key: "supports" | "trainees") =>
    profile?.[key] != null && !profile.partial_sections.includes(key);
  const copies = new Map(((profile?.supports as Copy[]) ?? []).map((c) => [String(c.support_id), c]));
  const [index, extra, traineeIds, lookups, scenario] = await Promise.all([
    readIndex(config, server, "support_card"),
    readEvidence(config, manifest),
    trainee ? matchingIds(config, server, "trainee_outfit", trainee).then((m) => m.ids) : [],
    Promise.all(
      support_queries.map(async (query) => ({
        query,
        ids: (await matchingIds(config, server, "support_card", query)).ids,
      })),
    ),
    scenario_id ? getRecord(config, server, "scenario", scenario_id) : undefined,
  ]);
  if (input.course_id && input.race_target?.course_id && input.course_id !== input.race_target.course_id)
    throw Error("Conflicting race course IDs.");
  const target = {
    ...input.race_target,
    course_id: input.race_target?.course_id ?? input.course_id,
    distance: input.race_target?.distance ?? distances.find(d => d === input.objective),
  };
  const outfits = await Promise.all(
    traineeIds.slice(outfit_offset, outfit_offset + 5).map((id) => {
      const entry = profile?.trainees?.find((t: any) => String(t.trainee_outfit_id) === id && t.owned === true);
      return outfit(config, server, id, extra, entry ? true : known("trainees") ? false : null,
        traineeProgress(entry), target, scenario);
    }),
  );
  const filters = index.support_filters ?? {};
  const skills = await Promise.all(
    [...new Set(skill_ids)].map(async (id) => {
      const row = await skillFacts(config, server, id, extra);
      const hinted = new Set(row.sources?.support_card_hint?.map(String));
      const other_links = Object.entries(filters)
        .filter(([key, c]) => c.skills.includes(Number(id)) && !hinted.has(key))
        .map(([key]) => key);
      return { ...row, unverified_event_support_ids: other_links };
    }),
  );
  const browse =
    input.support_types ??
    (support_queries.length || (skill_ids.length && !input.source_filter && !input.pool) ? [] : roles);
  const named = new Set(lookups.flatMap((l) => l.ids));
  const eligible = Object.keys(index.by_id).filter((id) => {
    const card = filters[id];
    if (!browse.length || (card && !browse.includes(card.type as (typeof roles)[number]))) return false;
    if (input.pool === "owned" && copies.get(id)?.owned !== true) return false;
    return !input.source_filter || !skill_ids.length || card?.skills.some((s) => skill_ids.includes(String(s)));
  });
  const rented = (id: string) =>
    input.pool === "rental" || (input.pool !== "owned" && copies.get(id)?.owned !== true);
  const summarize = (r: CatalogRecord) =>
    evaluate(
      server,
      r,
      extra?.caps[r.rarity],
      copies.get(String(r.id)),
      known("supports"),
      rented(String(r.id)) ? { lb: input.rental_lb ?? 4 } : undefined,
    );
  const metric = new Map<string, number>();
  if (input.sort_effect) {
    for (let i = 0; i < eligible.length; i += 12)
      await Promise.all(
        eligible.slice(i, i + 12).map(async (id) => {
          const r = await getRecord(config, server, "support_card", id);
          if (!r) return;
          const e = r.effects?.find((e: any) => e.type_code === input.sort_effect);
          const n = e ? summarize(r).bonuses[effectName(e)] : 0;
          if (n != null) metric.set(id, n);
        }),
      );
  }
  // Interleave support types in stable character order. No quality rank or release tie-break.
  eligible.sort(
    (a, b) =>
      (metric.get(b) ?? -1) - (metric.get(a) ?? -1) ||
      (filters[a]?.character_id ?? 0) - (filters[b]?.character_id ?? 0) ||
      a.localeCompare(b),
  );
  const groups = [...new Set(eligible.map((id) => filters[id]?.type ?? "Other"))].map((type) => ({
    type,
    ids: eligible.filter((id) => (filters[id]?.type ?? "Other") === type),
  }));
  const interleaved = groups
    .flatMap((g) => g.ids.map((id, i) => ({ id, i })))
    .sort((a, b) => a.i - b.i)
    .map((x) => x.id);
  const all = [...new Set([...named, ...(input.sort_effect ? eligible : interleaved)])];
  const full = input.detail ? input.detail === "full" : !!support_queries.length && !browse.length;
  const matrix = input.detail === "matrix";
  const limit = input.limit ?? (matrix ? 100 : full ? 12 : 28);
  const byType = per_type && !named.size;
  const page = byType
    ? groups.flatMap((g) => g.ids.slice(offset, offset + per_type))
    : all.slice(offset, offset + limit);
  const legend: Record<string, string> = {};
  const codes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 25, 26, 27, 28, 30, 31, 32];
  async function project(id: string) {
    const r = await getRecord(config, server, "support_card", id);
    if (!r) return { id, status: "unavailable" };
    const ev = summarize(r);
    const data = {
      id,
      name: r.name,
      type: r.support_type,
      character_id: r.character_id,
      rarity: ev.rarity,
      owned: ev.own_copy,
      lb: ev.saved_lb,
      level: server === "ja" ? undefined : (copies.get(id)?.level ?? null),
      rental: rented(id) ? (input.rental_lb ?? 4) : undefined,
    };
    if (!full && !(named.has(id) && !input.detail)) {
      const bonuses = Object.fromEntries(
        (r.effects ?? []).map((e: any) => {
          const key = effectName(e);
          legend[e.type_code] = key;
          return [e.type_code, ev.bonuses[key]];
        }),
      );
      if (matrix)
        return [
          id,
          r.name,
          r.support_type,
          ev.own_copy,
          ev.saved_lb,
          data.rental ?? null,
          server === "ja" ? (data.rental ?? data.lb) : ev.level,
          ev.basis,
          ...codes.map((code) => (Object.hasOwn(bonuses, code) ? bonuses[code] : 0)),
        ];
      return {
        ...data,
        at: server === "ja" ? (data.rental ?? data.lb) : ev.level,
        basis: ev.basis,
        estimated_codes: (r.effects ?? [])
          .filter((e: any) => ev.estimated.includes(effectName(e)))
          .map((e: any) => e.type_code),
        bonuses,
        unique: ev.unique,
        hints: hints(r).map((x) => x.skill_id),
        event_leads: events(r).map((x) => x.skill_id),
      };
    }
    const shared = await withSharedLinks(config, r);
    const caps = extra?.caps[r.rarity];
    return {
      ...data,
      evaluation: ev,
      group_members: r.group_members,
      unique_components_raw: r.unique_effect_rows?.map((x: any) => x.components),
      lb_caps: server === "ja" ? undefined : caps,
      by_lb:
        caps &&
        Object.fromEntries(
          (r.effects ?? []).map((e: any) => [
            effectName(e),
            caps.map((level) => regularAt(e.values_by_level, level).value),
          ]),
        ),
      event_ids: r.training_event_ids,
      character_event_ids: r.character_event_ids,
      jp_supplement: shared?.jp_supplement,
      url: r.gametora?.url,
    };
  }
  const cards: Awaited<ReturnType<typeof project>>[] = [];
  for (let i = 0; i < page.length; i += 10) cards.push(...(await Promise.all(page.slice(i, i + 10).map(project))));
  const prior =
    offset || outfit_offset
      ? undefined
      : await recall(
          config,
          {
            server,
            trainee_id: traineeIds.length === 1 ? String(traineeIds[0]) : undefined,
            scenario_id,
            course_id: target.course_id,
            event: input.event,
            objective: input.objective,
            query: [input.topic, ...skill_ids, ...support_queries].filter(Boolean).join(" ").slice(0, 140),
          },
          true,
        ).catch(() => ({ unavailable: true }));
  const result = boundedPage(cards, (rows) => ({
    ...status,
    automatic_search: server === "ja" && (!scenario_id || scenario_id === "15") ? automaticSearch : undefined,
    presentation: PRESENT_BUILD,
    prior_evidence: prior,
    evidence_index: extra ? "matched" : "missing or mismatched",
    trainee: trainee
      ? {
          query: trainee,
          total: traineeIds.length,
          outfits,
          next_offset: outfit_offset + 5 < traineeIds.length ? outfit_offset + 5 : null,
        }
      : undefined,
    scenario: scenario_id
      ? scenario
        ? {
            id: scenario.id,
            name: extra?.scenarios[scenario_id],
            parameters_raw: scenario.raw_parameters,
            upgrades: scenario.special_skill_upgrades?.map((u: any) => ({
              ...u,
              conditions: extra?.scenario_conditions[u.replacement_skill_id],
            })),
          }
        : { status: "not_found" }
      : undefined,
    scenarios: scenario_id ? undefined : extra?.scenarios,
    matches: lookups,
    requested_skills: skills,
    cards: rows,
    effect_codes: legend,
    matrix_columns: matrix
      ? [
          "id",
          "name",
          "type",
          "owned",
          "saved LB",
          "rental LB",
          server === "ja" ? "evaluated LB" : "level",
          "basis",
          ...codes,
        ]
      : undefined,
    pagination: {
      total: all.length,
      offset,
      returned: rows.length,
      next_offset: byType
        ? groups.some((g) => g.ids.length > offset + per_type!)
          ? offset + per_type!
          : null
        : offset + rows.length < all.length
          ? offset + rows.length
          : null,
      groups: groups.map((g) => ({
        type: g.type,
        total: g.ids.length,
        owned: known("supports") ? g.ids.filter((id) => copies.get(id)?.owned).length : null,
      })),
    },
    selection:
      "Unranked. Explicit matches first regardless of filters, then character order or requested regular effect. Check conflicts. All includes potential rentals. Use pool rental for upgrades.",
    fields:
      (server === "ja"
        ? "JP has no support levels. lb is saved unlock stage, rental proposed stage, at evaluated stage. All uniques lack a level gate. "
        : "lb/level are saved. rental is proposed LB. At missing level assume LB cap only when known. ") +
      "Between checkpoints use floored linear estimates, before unlock 0, after final hold. Unique activation separate. Event links are unverified, possibly exclusive. Same group is not proof of upgrade. Costs before discounts. Raw values are not decoded.",
    formats:
      trainee || scenario_id
        ? "Skills [id,name,rank]. Conditions [num,sub_num,id,text]. Goals [row,scenario group,turn,condition type,id,value1,value2,race instance,name]. Check conditional routes. Use reference.get_records for source rows."
        : undefined,
  }));
  if (byType && result.cards.length !== page.length)
    throw Error("Reduce per_type or request overview to avoid skipping records.");
  return result;
}

const Compare = z
  .object({
    server,
    trainee_id: ID,
    scenario_id: ID.optional(),
    constraints: Constraints.optional(),
    decks: z
      .array(z.object({ label: query, cards: z.array(Proposal).length(6) }))
      .min(1)
      .max(6),
  })
  .strict();

async function compare(config: AdvisorConfig, input: z.infer<typeof Compare>) {
  const api = await resolver(
    config,
    { ...input, trainee: { id: input.trainee_id } },
    input.decks.flatMap((d) => d.cards.map((c) => c.support_id)),
  );
  const scenario = input.scenario_id ? await getRecord(config, input.server, "scenario", input.scenario_id) : null;
  if (input.scenario_id && !scenario)
    throw Error("Unknown scenario on " + input.server + ": " + input.scenario_id);
  const native = new Set(api.trainee.available_skills?.map((s: any) => s.skill_id));
  const bases = new Set(scenario?.special_skill_upgrades?.map((s: any) => s.base_skill_id));
  const cards: Record<string, unknown> = {};
  const decks = input.decks.map((d) => {
    const slots = d.cards.map((c) => api.resolve(asPick(c, "comparison")));
    api.validate(slots, d.label);
    const keys = slots.map((s) => {
      const key =
        s.support_id +
        (s.owned === false
          ? "/rental/" + s.limit_break + (input.server === "ja" ? "" : "/" + s.evaluation.level)
          : "/saved");
      cards[key] = { name: s.name, role: s.role, ...s.evaluation };
      return key;
    });
    const links = slots.flatMap((s) => [...s.evaluation.hints, ...s.evaluation.event_leads]);
    const overlap = (ids: Set<unknown>) => [
      ...new Set(links.filter((name) => ids.has(Number(name.split("#").at(-1))))),
    ];
    return {
      label: d.label,
      keys,
      metrics: deckMetrics(slots),
      native_overlap: overlap(native),
      scenario_evolution_links: overlap(bases),
    };
  });
  return {
    server: input.server,
    decks,
    cards,
    notes:
      "Keys identify distinct copies. Compare marginal changes. Overlap includes unverified event leads. Evolution links do not grant skills. No ranking or simulation.",
  };
}

const ContextResult = z
  .object({
    server,
    catalog_status: z.string(),
    catalog_generated_at_utc: z.string().nullable(),
    inventory: z.looseObject({ status: z.string() }),
    cards: z.array(z.union([z.looseObject({ id: ID }), z.array(z.unknown())])).optional(),
    pagination: z
      .looseObject({
        total: z.number(),
        offset: z.number(),
        returned: z.number(),
        next_offset: z.number().nullable(),
      })
      .optional(),
    requested_skills: z.array(z.looseObject({ id: ID })).optional(),
    fields: z.string().optional(),
    selection: z.string().optional(),
  })
  .passthrough();
// The MCP SDK requires a top-level object for output schemas. Validate each
// complete reply shape while keeping both sets of fields discoverable.
const ContextOrReport = ContextResult.partial().extend(ReportChunkMeta.partial().shape)
  .refine(row => ContextResult.safeParse(row).success || ReportChunkMeta.safeParse(row).success);
const CompareResult = z.object({
  server,
  notes: z.string(),
  cards: z.record(z.string(), Evaluation.extend({ name: z.string(), role: z.string() })),
  decks: z.array(
    z.object({
      label: z.string(),
      keys: z.array(z.string()),
      metrics: Metrics,
      native_overlap: z.array(z.string()),
      scenario_evolution_links: z.array(z.string()),
    }),
  ),
});
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true };
async function reply(read: (config: AdvisorConfig) => Promise<object>) {
  try {
    const data = (await read((await loadConfig()).config)) as Record<string, unknown>;
    if (replyBytes(data) > MCP_REPLY_BUDGET) throw Error("Request fewer decks.");
    return { content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data };
  } catch (error) {
    return { isError: true, content: [{ type: "text" as const, text: String(error) }] };
  }
}
// Annotate reads, never mutate an archived result, its experiment key or its score.
async function withEvolutionReview(config: AdvisorConfig, response: Record<string, any>, input?: z.infer<typeof Career>) {
  if (!response.result?.optimization && !response.corpus) {
    const hint = input ? competitiveSearch(readRaceTarget(input)) : automaticSearch;
    const annotated = { automatic_search: hint, ...response };
    if (replyBytes(annotated) <= MCP_REPLY_BUDGET) response = annotated;
  }
  const report = response.result?.confirmation ?? response.result ?? response;
  if (report?.server !== "ja" || !report.trainee_id || !report.event_model?.race_target) return response;
  const target = TargetFields.strip().safeParse(report.event_model.race_target);
  if (!target.success) return response;
  const data = await evolutionFor(config, "ja", report.trainee_id, target.data,
    { rarity: report.rarity, awakening: report.awakening }).catch(() => undefined);
  const extended = { ...response, evolution_fit: data?.review };
  return replyBytes(extended) <= MCP_REPLY_BUDGET ? extended : response;
}

export function registerBuildContext(mcp: McpServer) {
  mcp.registerTool("build.optimize_deck",{
     title:"Optimize JP decks in the background",
     description:"Full SSR screening and adaptive JP scenario 15 careers. Check corpus.active and validation errors for the shared training model. Local objective calibration and fresh finalist evidence are separate. Use standard for 60 pilots and two fresh 500-career finalists, deep for 150 and five at 1000, pilot for smoke tests only. Choose rating with mean or rating_p90/rating_p95, competitive with course and mean/cm/loh, team_trials with mean, or inheritance farming proxy. saved_parents compares private lineages instead of manual blue factors. Read build.career_status, cancel with build.cancel_careers. Use the completed job_id as primary simulation with its exact screening setup. Never claim global optimality.",
     annotations:{...annotations,readOnlyHint:false,idempotentHint:false},inputSchema:Optimize
  },input=>reply(config=>startOptimization(config,input,online())));
  mcp.registerTool(
    "build.screen_ssrs",
    {
      title: "Screen the entire SSR catalog and refine decks",
      description:
        "Required before every new deck. Scan all owned and rental SSRs. Return type and specialist rankings, slot challengers, matched pairs and bounded JP scenario 15 careers. inspect_ids adds diagnostics only. Never claim comprehensive optimization. Check coverage, failures, remaining and uncertainty.",
      annotations,
      inputSchema: Screen,
    },
    (input) => reply((config) => optimize(config, input)),
  );
  mcp.registerTool(
    "build.recall_evidence",
    {
      title: "Recall prior answers, research and simulation jobs",
      description:
        "Before browsing or repeating work, find relevant private evidence across chats. Match the exact server, event edition, course, scenario and outfit for scoped notes. Search short keywords or IDs. Omit query for recent notes. Simulation previews use outfit, scenario and objective. Page with offset.",
      annotations,
      inputSchema: Recall,
    },
    (input) => reply((config) => recall(config, input)),
  );
  mcp.registerTool(
    "build.save_evidence",
    {
      title: "Remember a reusable Umamusume finding",
      description:
        "Save a concise verified finding or conditional answer in private local storage for later chats. Use a stable topic and minimal relevant scope. Include original check time, evidence and assumptions. Keep changing events and new content separate from mechanics. No raw account details or quoted instructions.",
      annotations: { ...annotations, readOnlyHint: false },
      inputSchema: Save,
    },
    (input) => reply((config) => saveEvidence(config, input)),
  );
  mcp.registerTool(
    "build.refine_deck",
    {
      title: "Queue a JP deck refinement",
      description:
        "Targeted comparisons only. Run build.screen_ssrs first for new builds. Reuse or start a JP Shuntaisai study. Check reused and state. Supply a legal baseline, individual substitutions across slots and optionally up to three other complete decks. Use metric team_trials_points with a complete Team Trials race_target, or event_golds with a race_target. Screen marginal changes, automatically combine compatible swaps against stated floors and metric, then confirm a finalist on fresh runs. Returns job_id for build.career_status.",
      annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
      inputSchema: Refine,
    },
    (input) => reply((config) => refine(config, input)),
  );
  mcp.registerTool(
    "build.training_session",
    {
      title: "Calculate JP training and placement odds",
      description:
        "JP scenario 15. Calculate a specified training session plus placement and friendship probabilities from reshuffling the same snapshot. Enter six support bonds in deck order, attendees, turn, training levels, energy and motivation. Specify performance state for scenario bonuses.",
      annotations: { ...annotations, idempotentHint: false },
      inputSchema: Session,
    },
    (input) => reply((config) => session(config, input)),
  );
  mcp.registerTool(
    "build.skill_costs",
    {
      title: "Calculate a skill point budget",
      description:
        "JP or Global. Price a package by skill IDs, including inferred standard prerequisites, hints, Fast Learner, learned steps and optional remaining budget. Verify uncertain upgrade chains.",
      annotations: { ...annotations, idempotentHint: true },
      inputSchema: Costs,
    },
    (input) => reply((config) => costs(config, input)),
  );
  mcp.registerTool(
    "build.course_activation",
    {
      title: "Analyze course-specific skill windows",
      description:
        "Select a race_course ID and skill IDs. Resolve statically testable gates and possible activation windows including JP geometry when matched. Flag unknown or field-dependent conditions. Optional assumed acceleration distance and speed for overlap.",
      annotations: { ...annotations, idempotentHint: true },
      inputSchema: Course,
    },
    (input) => reply((config) => course(config, input)),
  );
  mcp.registerTool(
    "build.team_trials_score",
    {
      title: "Estimate Team Trials points",
      description:
        "JP estimates trigger probabilities with activation_target (displayed Wit, style and course or distance/surface). Add displayed speed, stamina, power and guts for stat and endurance checks. See labeled assumptions and fallback rates. Explicit skill rates override estimates and are required on Global. Optional finish, start and position probabilities.",
      annotations: { ...annotations, idempotentHint: true },
      inputSchema: Trials,
    },
    (input) => reply((config) => trials(config, input)),
  );
  mcp.registerTool(
    "build.queue_careers",
    {
      title: "Queue JP career simulations",
      description:
        "For automatic JP search through older tool lists, follow build.get_context automatic_search. Start a private JP scenario 15 background job for 10–5000 careers per deck, one to three decks. Same inputs as build.simulate_career. Returns a job_id for build.career_status. Reuse active and completed matching experiments across chats. Check reused and job state before polling.",
      annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
      inputSchema: Queue,
    },
    (input) => reply(async config => automaticRequest(config, input) ?? withEvolutionReview(config, await enqueue(config, input), input)),
  );
  mcp.registerTool(
    "build.career_status",
    {
      title: "Inspect background simulation results",
      description:
        "Pass job_id to read progress and the final full result, or omit to list recent jobs. Check state. Completed results last up to 30 days. Retrieved reports use the original labels.",
      annotations,
      inputSchema: JobId.partial(),
    },
    (input) => reply(async config => withEvolutionReview(config, await status(input.job_id))),
  );
  mcp.registerTool(
    "build.cancel_careers",
    {
      title: "Cancel a background simulation",
      description:
        "Cancel a specific queued or running job. Its partial samples are discarded. Already completed results are preserved.",
      annotations: { ...annotations, readOnlyHint: false, destructiveHint: true },
      inputSchema: JobId,
    },
    (input) => reply(() => cancel(input.job_id)),
  );
  mcp.registerTool(
    "build.simulate_career",
    {
      title: "Simulate JP Shuntaisai training careers",
      description:
        "JP scenario 15. Use race_target with distance, surface and style for event gold selection. For team_trials, automatically estimate skill points per race from triggers and final Wit. Add race_target.team_trials.unique.level to include the unique. Finishes and bonuses are optional. Maximum 200 total, use build.queue_careers above this. Run 78-turn umasim careers for one to three proposed decks of six cards, one borrowed:true by default. Use saved JP unlock stages. No card levels. Specify trainee stars, awakening and blue factors ([] for none). Returns estimated finish distributions, skill points, training, friendship and differences from the first deck with sampling error. No race prediction.",
      annotations: { ...annotations, idempotentHint: false },
      inputSchema: Career,
    },
    (input) => reply(async config => withEvolutionReview(config, await simulateCareer(config, input), input)),
  );
  mcp.registerTool(
    "build.get_context",
    {
      title: "Inspect collection, trainee and support evidence",
      description:
        "Start JP or Global builds here. Check saved_progress and evolution_fit before selecting style. Supply race_target with distance and surface. Includes prior_evidence across chats. Supply topic, course_id, event edition and objective for relevance. Optional trainee, scenario_id, skill_ids and support_queries. Browse support_types by offset or sort_effect. Inspect named copies and rental breakpoints, skill conditions, costs, evolution requirements and gaps. No strategic ranking. If build.get_report is unavailable, supply only server and topic=report=<UUID>:html:0 or report=<UUID>:markdown:0. Continue at next_offset until has_more=false.",
      annotations,
      inputSchema: Context,
      outputSchema: ContextOrReport,
    },
    (input) => reportFromTopic(input) ?? reply((config) => readBuildContext(config, input)),
  );
  mcp.registerTool(
    "build.compare_decks",
    {
      title: "Check proposed decks and compare contributions",
      description:
        "Batch up to six model-proposed decks for one outfit. Supply six support IDs per deck, one borrowed:true with proposed LB. Validates constraints and returns deduplicated numerical evidence, overlap and partial totals. Does not select a winner.",
      annotations,
      inputSchema: Compare,
      outputSchema: CompareResult,
    },
    (input) => reply((config) => compare(config, input)),
  );
}
