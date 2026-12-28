import {
  resolveTarget,
  TargetFields,
  activationRate,
  activationModel,
  type Estimate,
  RaceConditions,
  witRoll,
} from "./activation.js";
import { trials as scoreTrials, Trials } from "./trials.js";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readManifest, type CatalogRecord } from "../repositories/catalog-reader.js";
import { readEvidence, hints } from "./evidence.js";
import { ID } from "../types/recommendation.js";
import type { CareerInput, Sample } from "./career.js";
import type { planEvents } from "./jp-events.js";

const probability = z.number().min(0).max(1);
const TrialAssumptions = Trials.omit({ server: true, skills: true, activation_target: true }).extend({
  conditions: RaceConditions.optional(),
  gold_activation_probability: probability.optional(),
  normal_activation_probability: probability.optional(),
  skill_probabilities: z
    .array(z.object({ id: ID, probability }).strict())
    .max(100)
    .optional(),
  unique: z
    .object({ level: z.number().int().min(1).max(10), probability: probability.optional() })
    .strict()
    .optional(),
  additional_skill_ids: z
    .array(ID)
    .max(40)
    .optional()
    .describe(
      "Other known purchasable JP skill IDs available to this trainee, e.g. inherited access. Charged at full cost before earned discounts.",
    ),
});
export const RaceTarget = TargetFields.extend({
  priority_skill_ids: z.array(ID).max(40).optional(),
  reserve_sp: z.number().int().min(0).max(99999).optional(),
  team_trials: TrialAssumptions.optional().describe(
    "Automatic JP trigger estimates with a complete Team Trials target. Optional final probability overrides by skill or tier. Supply unique level to include it. Finish and bonuses remain optional.",
  ),
})
  .strict()
  .describe("Supply distance, style and surface even for Team Trials. Unknown restrictions get no credit.");
type Fit = "eligible" | "blocked" | "unknown";
type Context = Record<string, number | undefined>;
const any = (a: Fit[]): Fit =>
  a.includes("eligible") ? "eligible" : a.includes("unknown") ? "unknown" : "blocked";
const all = (a: Fit[]): Fit =>
  a.includes("blocked") ? "blocked" : a.includes("unknown") ? "unknown" : "eligible";
function fit(skill: CatalogRecord, c: Context): Fit {
  const raw = skill.raw_game_row;
  const matches = (expr: string): Fit =>
    any(
      expr.split("@").map((group) =>
        all(
          group.split("&").map((term) => {
            const m = term.trim().match(/^([a-z0-9_]+)(==|!=|>=|<=|>|<)(-?\d+)$/);
            if (!m) return term.trim() ? "unknown" : "eligible";
            const [, key, op, value] = m;
            if (!Object.hasOwn(c, key)) return "eligible"; // Dynamic race conditions are outside this static check.
            const a = c[key],
              b = Number(value);
            if (a == null) return "unknown";
            return (
              op === "=="
                ? a === b
                : op === "!="
                  ? a !== b
                  : op === ">="
                    ? a >= b
                    : op === "<="
                      ? a <= b
                      : op === ">"
                        ? a > b
                        : a < b
            )
              ? "eligible"
              : "blocked";
          }),
        ),
      ),
    );
  const paths: Fit[] = [];
  for (const n of [1, 2, 3]) {
    const pre = raw?.["precondition_" + n] ?? "",
      cond = raw?.["condition_" + n] ?? "";
    if (!cond && !pre) continue;
    // A dependent second effect cannot make an ineligible primary activate.
    if (n > 1 && (pre + cond).includes("is_activate_other_skill_detail")) continue;
    paths.push(all([matches(pre), matches(cond)]));
  }
  return paths.length ? any(paths) : "unknown";
}
type Step = { id: number; base: number };
type Skill = {
  id: number;
  gold: boolean;
  group: number;
  priority: boolean;
  fit: Fit;
  steps?: Step[];
  activation?: number;
  native_gold: boolean;
  available: boolean;
};
export async function planSkills(
  config: AdvisorConfig,
  input: CareerInput,
  base: ReturnType<typeof planEvents>,
  witCap = 2000,
) {
  const t = input.race_target ?? {};
  const context = await resolveTarget(config, t, input.objective);
  const idx = await readEvidence(config, await readManifest(config, "ja"));
  if (!idx) throw Error("Missing matching JP skill evidence.");
  const ids = new Set<number>();
  for (const options of Object.values(base.payload.events))
    for (const o of options) for (const b of o.branches) for (const h of b.hints) ids.add(h.id);
  let legacy = false;
  for (const id of Object.keys(base.payload.supports)) {
    const card = await getRecord(config, "ja", "support_card", id);
    if (!card) throw Error("Missing JP support #" + id);
    if (["Pal", "Group"].includes(card.support_type) && id !== "30323") legacy = true;
    if (id === "30323") for (const key of [202551, 202552, 204812]) ids.add(key);
    for (const h of hints(card)) if (h.skill_id) ids.add(Number(h.skill_id));
  }
  const scoring =
    t.team_trials ??
    (input.objective === "team_trials" &&
    context.distance_type &&
    context.running_style &&
    context.ground_type
      ? ({} as z.infer<typeof TrialAssumptions>)
      : undefined);
  if (
    scoring &&
    (input.objective !== "team_trials" ||
      !context.distance_type ||
      !context.running_style ||
      !context.ground_type)
  )
    throw Error(
      "Team Trials scoring needs objective team_trials, style and either a course ID or distance plus surface.",
    );
  const who = await getRecord(config, "ja", "trainee_outfit", input.trainee_id);
  if (!who) throw Error("Missing trainee for event skills.");
  const available = new Set<number>(
    (who.available_skills ?? [])
      .filter((x: any) => x.need_rank <= input.awakening && x.ref_status === "resolved")
      .map((x: any) => Number(x.skill_id)),
  );
  for (const id of scoring?.additional_skill_ids ?? []) available.add(Number(id));
  for (const id of available) ids.add(id);
  const overrides = new Map(scoring?.skill_probabilities?.map((x) => [Number(x.id), x.probability]));
  if (overrides.size !== (scoring?.skill_probabilities?.length ?? 0))
    throw Error("Duplicate skill probability.");
  const cache = new Map<number, Promise<CatalogRecord>>();
  const get = (id: number) => {
    if (!cache.has(id))
      cache.set(
        id,
        getRecord(config, "ja", "skill", String(id)).then((s) => {
          if (!s) throw Error("Unknown JP skill #" + id);
          return s;
        }),
      );
    return cache.get(id)!;
  };
  const priorities = new Set(t.priority_skill_ids?.map(Number));
  await Promise.all([...priorities, ...overrides.keys()].map(get));
  const records = await Promise.all([...ids].sort((a, b) => a - b).map(get));
  const nativeGroups = new Set(
    records.filter((s) => s.rarity === 2 && available.has(Number(s.id))).map((s) => s.group_id),
  );
  const tiers = new Map(idx.trials?.filter((r) => r[0] === 8 && r[2] === 0).map((r) => [r[1], r[3]]));
  if (scoring && (!tiers.has(1) || !tiers.has(2))) throw Error("Missing JP Team Trials skill tiers.");
  const model = scoring
    ? await activationModel(context, t.course_id, {
        ...scoring.conditions,
        place_probabilities: scoring.place_probabilities,
      })
    : undefined;
  const estimates: Record<number, Estimate> = {};
  let uniqueEstimate: Estimate | undefined;
  let fixed: Awaited<ReturnType<typeof scoreTrials>> | undefined;
  if (scoring) {
    const {
      conditions,
      gold_activation_probability,
      normal_activation_probability,
      unique,
      additional_skill_ids,
      skill_probabilities,
      ...bonus
    } = scoring;
    const intrinsic = who.rarity_data
      ?.find((r: any) => r.rarity === input.rarity)
      ?.skills?.find((r: any) => r.slot === 1);
    if (unique && !intrinsic?.skill_id) throw Error("Unique skill unavailable at this rarity.");
    const intrinsicSkill = unique ? await get(Number(intrinsic.skill_id)) : null;
    if (intrinsicSkill && unique) {
      uniqueEstimate = model!.estimate(
        intrinsicSkill,
        unique.probability ?? overrides.get(Number(intrinsic.skill_id)),
      );
      if (uniqueEstimate.source === "impossible" && (unique.probability ?? 0) > 0)
        throw Error("Unique incompatible with target.");
    }
    fixed = await scoreTrials(config, {
      server: "ja",
      skills: unique
        ? [
            {
              id: String(intrinsic.skill_id),
              probabilities: [0],
              unique_level: unique.level,
            },
          ]
        : [],
      ...bonus,
    });
  }
  const offers: {
    id: number;
    group: number;
    available: boolean;
    expected: number;
    lot: boolean;
    probability: number;
    timing: Estimate["timing"];
    count?: Estimate["count"];
    steps: [number, number][];
  }[] = [];
  const skills: Record<string, Skill> = {};
  for (const s of records) {
    const id = Number(s.id),
      name = s.name_text.ja;
    if (!name || (skills[name] && skills[name].id !== id)) throw Error("Ambiguous JP skill #" + id);
    const v: Skill = {
      id,
      group: Number(s.group_id) || id,
      gold: s.rarity === 2,
      fit: fit(s, context),
      priority: priorities.has(id),
      native_gold: nativeGroups.has(s.group_id),
      available: available.has(id),
    };
    if (scoring && model && v.fit !== "blocked") {
      const e = (estimates[id] = model.estimate(
        s,
        overrides.get(id),
        v.gold ? scoring.gold_activation_probability : scoring.normal_activation_probability,
      ));
      // The final Wit and purchases are unavailable during events. Rank new
      // hints at the 1200 benchmark, then reprice at actual displayed Wit.
      v.activation = e.chance * (e.lot ? witRoll(1200, model.mood) : 1);
      if (e.source === "impossible") v.fit = "blocked";
      else if (v.fit === "unknown" && e.chance > 0) v.fit = "eligible";
    }
    skills[name] = v;
    const rank = s.raw_game_row.group_rate;
    if (![1, 2].includes(s.rarity) || !(rank >= 1 && rank <= 3) || !(idx.costs[id] > 0)) continue;
    const related = await Promise.all(
      (idx.skill_groups[s.group_id] ?? []).filter((k) => idx.costs[k] > 0).map(get),
    );
    const steps: Step[] = [];
    for (let n = 1; n < rank; n++) {
      const rows = related.filter((r) => r.raw_game_row.group_rate === n);
      if (rows.length !== 1 || rows[0].rarity !== 1) break;
      steps.push({ id: Number(rows[0].id), base: idx.costs[rows[0].id] });
    }
    if (steps.length === rank - 1) v.steps = [...steps, { id, base: idx.costs[id] }];
  }
  const trials = input.objective === "team_trials";
  for (const s of Object.values(skills)) {
    if (!scoring || s.fit !== "eligible" || !s.steps) continue;
    const e = estimates[s.id];
    offers.push({
      id: s.id,
      group: s.group,
      available: s.available,
      steps: s.steps.map((k) => [k.id, k.base]),
      expected: tiers.get(s.gold ? 2 : 1)! * e.chance,
      probability: e.chance,
      lot: e.lot,
      timing: e.timing,
      count: e.count,
    });
  }
  if (scoring?.additional_skill_ids?.some((id) => !offers.some((o) => o.id === Number(id))))
    throw Error("Additional skills must have compatible, unambiguous purchase paths.");
  const budget = scoring
    ? { reserve: t.reserve_sp ?? 0, offers, wit_cap: witCap, mood: model!.mood }
    : undefined;
  const gaps = Object.entries(estimates)
    .filter(([, e]) => e.gaps && (e.source === "community" || e.source === "unresolved"))
    .map(([id, e]) => ({ id: Number(id), unsupported: e.gaps, partial: e.chance > 0 }));
  return {
    ...base,
    legacy,
    context,
    fixed,
    estimates,
    uniqueEstimate,
    activationReport: model ? { ...model.report, gaps } : undefined,
    payload: { ...base.payload, skills, trials, budget },
  };
}

type Plan = Awaited<ReturnType<typeof planSkills>>;
export function goldSummary(rows: Sample[], plan: Plan, input: CareerInput) {
  const skillById = new Map(Object.entries(plan.payload.skills).map(([name, s]) => [s.id, { ...s, name }]));
  const reserve = input.race_target?.reserve_sp ?? 0;
  const seen = new Map<number, number>(),
    forced = new Map<number, number>();
  const counts: number[] = [],
    access: number[] = [];
  for (const r of rows) {
    const levels = new Map(r.events.levels);
    const price = new Map<number, number>(),
      groups = new Set<number>();
    for (const id of r.events.forced) forced.set(id, (forced.get(id) ?? 0) + 1);
    for (const id of new Set(r.events.hints)) {
      const s = skillById.get(id);
      if (!s?.gold) continue;
      seen.set(id, (seen.get(id) ?? 0) + 1);
      if (s.fit !== "eligible") continue;
      groups.add(s.group);
      if (!s.steps || !levels.has(id)) continue;
      const cost = s.steps.reduce(
        (sum, k) =>
          sum +
          Math.floor(
            (k.base *
              (100 - [0, 10, 20, 30, 35, 40][levels.get(k.id) ?? 0] - (r.events.fast_learner ? 10 : 0))) /
              100,
          ),
        0,
      );
      price.set(s.group, Math.min(price.get(s.group) ?? Infinity, cost));
    }
    let sp = r.final[5] - reserve,
      n = 0;
    for (const cost of [...price.values()].sort((a, b) => a - b)) {
      if (cost > sp) break;
      sp -= cost;
      n++;
    }
    counts.push(n);
    access.push(groups.size);
  }
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  return {
    counts,
    detail: {
      eligible_groups_mean: avg(access),
      affordable_at_least_two_fraction: counts.filter((n) => n >= 2).length / rows.length,
      reserved_sp: reserve,
      forced_incompatible_option_counts: Object.fromEntries(forced),
      received: [...seen]
        .sort(([a], [b]) => a - b)
        .map(([id, careers]) => {
          const s = skillById.get(id)!;
          return {
            id,
            name: s.name,
            fit: s.fit,
            careers,
            activation_basis: plan.estimates[id]?.source,
            priced: !!s.steps,
            already_available: s.native_gold,
          };
        }),
    },
  };
}

export function trialsSummary(rows: Sample[], plan: Plan) {
  const base = plan.fixed;
  if (!base) return undefined;
  const offers = new Map(plan.payload.budget!.offers.map((o) => [o.id, o]));
  const index = new Map(Object.entries(plan.payload.skills).map(([name, s]) => [s.id, { ...s, name }]));
  const skillCounts = new Map<number, number>();
  const values: number[] = [];
  const totals = new Map<number, number>();
  const budget = plan.payload.budget!;
  let uniqueTriggers = 0,
    uniquePoints = 0,
    rolls = 0;
  let golds = 0,
    normals = 0,
    spent = 0,
    points = 0,
    events = 0;
  const multiplier = 1 + base.personal_bonus_percent / 100;
  for (const row of rows) {
    const b = row.events.purchase;
    if (!b) throw Error("Missing native purchase ledger.");
    const groups = new Set<number>();
    let expected = 0;
    const raw = row.final[4];
    const roll = witRoll(
      Math.min(budget.wit_cap, raw <= 1200 ? raw : 1200 + Math.floor((raw - 1200) / 2)),
      budget.mood,
    );
    rolls += roll;
    const picked = b.skills.map((id) => ({ ...plan.estimates[id], group: offers.get(id)!.group }));
    const rate = (e: Estimate, group?: number) => activationRate(e, roll, picked, group);
    const u = plan.uniqueEstimate ? rate(plan.uniqueEstimate) : 0;
    const unique = u * (base.skills[0]?.per_activation ?? 0);
    uniqueTriggers += u;
    uniquePoints += unique;
    for (const id of b.skills) {
      const o = offers.get(id),
        s = index.get(id);
      if (!o || !s || groups.has(o.group)) throw Error("Invalid scored skill group.");
      if (!o.available && !row.events.levels.some((h) => h[0] === id && h[1] > 0))
        throw Error("Scored a skill without access.");
      groups.add(o.group);
      skillCounts.set(id, (skillCounts.get(id) ?? 0) + 1);
      if (s.gold) {
        golds++;
        if (!s.native_gold && row.events.hints.includes(id)) events++;
      } else normals++;
      const trigger = rate(plan.estimates[id], o.group);
      totals.set(id, (totals.get(id) ?? 0) + trigger);
      expected += o.probability > 0 ? (o.expected * trigger) / o.probability : 0;
    }
    if (
      Math.abs(expected - b.points) > 1e-5 ||
      b.spent > Math.max(0, row.final[5] - plan.payload.budget!.reserve)
    )
      throw Error("Invalid budget or Team Trials subtotal.");
    points += b.points;
    spent += b.spent;
    values.push(base.expected_personal + (b.points + unique) * multiplier);
  }
  const avg = (n: number) => Math.round((n * 100) / rows.length) / 100;
  const credit = [...skillCounts]
    .map(([id, count]) => {
      const s = index.get(id)!;
      return {
        id,
        name: s.name,
        gold: s.gold,
        careers: count,
        activation: Number((totals.get(id)! / count).toFixed(6)),
        basis: plan.estimates[id].source,
        wit_check: plan.estimates[id].lot,
        dynamic_conditions: plan.estimates[id].dynamic,
        count_gate: plan.estimates[id].count
          ? {
              phase: ["start", "middle", "end", "all"][plan.estimates[id].count![0]],
              minimum: plan.estimates[id].count![1],
            }
          : undefined,
        mean_points: avg(
          (offers.get(id)!.expected / offers.get(id)!.probability) * totals.get(id)! * multiplier,
        ),
      };
    })
    .sort((a, b) => b.mean_points - a.mean_points || a.id - b.id);
  return {
    values,
    detail: {
      mean_sp_spent: avg(spent),
      mean_golds: avg(golds),
      mean_event_golds_new: avg(events),
      mean_normals: avg(normals),
      components_before_bonus: { ...base.components, skills: avg(points), unique: avg(uniquePoints) },
      bonus_percent: base.personal_bonus_percent,
      team_win_separate: base.expected_team_win_component,
      mean_wit_roll: Number((rolls / rows.length).toFixed(6)),
      unique_activation: plan.uniqueEstimate ? Number((uniqueTriggers / rows.length).toFixed(6)) : undefined,
      unique_basis: plan.uniqueEstimate?.source,
      unique_gaps: plan.uniqueEstimate?.gaps,
      unique_skill_id: base.skills[0]?.id,
      purchased: credit,
    },
  };
}
