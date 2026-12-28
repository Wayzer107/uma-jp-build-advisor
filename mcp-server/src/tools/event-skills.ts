import { trials as scoreTrials, Trials } from "./trials.js";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readManifest, type CatalogRecord } from "../repositories/catalog-reader.js";
import { readEvidence, hints } from "./evidence.js";
import { ID } from "../types/recommendation.js";
import type { CareerInput, Sample } from "./career.js";
import type { planEvents } from "./jp-events.js";

const distances = ["sprint", "mile", "medium", "long"] as const;
const styles = ["front", "pace", "late", "end"] as const;
const probability = z.number().min(0).max(1);
const TrialAssumptions = Trials.omit({ server: true, skills: true }).extend({
  gold_activation_probability: probability,
  normal_activation_probability: probability,
  skill_probabilities: z
    .array(z.object({ id: ID, probability }).strict())
    .max(100)
    .optional(),
  unique: z
    .object({ level: z.number().int().min(1).max(10), probability })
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
export const RaceTarget = z
  .object({
    distance: z.enum(distances).optional(),
    style: z.enum(styles).optional(),
    surface: z.enum(["turf", "dirt"]).optional(),
    course_id: ID.optional(),
    priority_skill_ids: z.array(ID).max(40).optional(),
    reserve_sp: z.number().int().min(0).max(99999).optional(),
    team_trials: TrialAssumptions.optional().describe(
      "For expected points per race, supply explicit marginal activation and optional finish/bonus assumptions. No race prediction.",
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
) {
  const t = input.race_target ?? {};
  const course = t.course_id ? await getRecord(config, "ja", "race_course", t.course_id) : null;
  if (t.course_id && !course) throw Error("Unknown JP race course.");
  const d: number | undefined = course?.distance_m;
  const objectiveDistance = distances.indexOf(input.objective as (typeof distances)[number]) + 1;
  const distance = t.distance ? distances.indexOf(t.distance) + 1 : objectiveDistance || undefined;
  const courseType = d ? (d <= 1400 ? 1 : d <= 1800 ? 2 : d <= 2400 ? 3 : 4) : undefined;
  const ground = t.surface ? (t.surface === "turf" ? 1 : 2) : undefined;
  if (
    (courseType && distance && courseType !== distance) ||
    (course && ground && ground !== course.ground_code_raw) ||
    (objectiveDistance && distance !== objectiveDistance)
  )
    throw Error("Conflicting objective, course or race target.");
  const context: Context = {
    distance_type: courseType ?? distance,
    running_style: t.style ? styles.indexOf(t.style) + 1 : undefined,
    ground_type: course?.ground_code_raw ?? ground,
    rotation: course?.turn_code_raw,
    course_distance: d,
    track_id: course?.track_id,
  };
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
  const scoring = t.team_trials;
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
  let fixed: Awaited<ReturnType<typeof scoreTrials>> | undefined;
  if (scoring) {
    const {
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
    const uniqueFit = intrinsicSkill ? fit(intrinsicSkill, context) : null;
    if (unique && unique.probability > 0 && uniqueFit !== "eligible")
      throw Error("Unique has incompatible or unknown static requirements. Check target or omit unique.");
    fixed = await scoreTrials(config, {
      server: "ja",
      skills: unique
        ? [
            {
              id: String(intrinsic.skill_id),
              probabilities: [unique.probability],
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
      activation: scoring
        ? (overrides.get(id) ??
          (s.rarity === 2 ? scoring.gold_activation_probability : scoring.normal_activation_probability))
        : undefined,
    };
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
    offers.push({
      id: s.id,
      group: s.group,
      available: s.available,
      steps: s.steps.map((k) => [k.id, k.base]),
      expected: tiers.get(s.gold ? 2 : 1)! * s.activation!,
    });
  }
  if (scoring?.additional_skill_ids?.some((id) => !offers.some((o) => o.id === Number(id))))
    throw Error("Additional skills must have compatible, unambiguous purchase paths.");
  const budget = scoring ? { reserve: t.reserve_sp ?? 0, offers } : undefined;
  return { ...base, legacy, context, fixed, payload: { ...base.payload, skills, trials, budget } };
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
      expected += o.expected;
    }
    if (
      Math.abs(expected - b.points) > 1e-5 ||
      b.spent > Math.max(0, row.final[5] - plan.payload.budget!.reserve)
    )
      throw Error("Invalid budget or Team Trials subtotal.");
    points += b.points;
    spent += b.spent;
    values.push(base.expected_personal + b.points * multiplier);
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
        activation: s.activation,
        mean_points: avg(offers.get(id)!.expected * count * multiplier),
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
      components_before_bonus: { ...base.components, skills: avg(points), unique: base.components.skills },
      bonus_percent: base.personal_bonus_percent,
      team_win_separate: base.expected_team_win_component,
      unique_skill_id: base.skills[0]?.id,
      purchased: credit,
    },
  };
}
