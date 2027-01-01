import { aptitudeGrade, type Evolution } from "./rating.js";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readIndex, readManifest, type CatalogRecord } from "../repositories/catalog-reader.js";
import { readProfile } from "../repositories/profile-reader.js";
import { traineeProgress } from "../repositories/trainee-progress.js";
import { Constraints, ID } from "../types/recommendation.js";
import { evaluate, effectName, hints, events, readEvidence, type Copy } from "./evidence.js";
import { readEvents, planEvents, eventRevision } from "./jp-events.js";
import { fit } from "./skill-fit.js";
import { statSync } from "node:fs";
import { join } from "node:path";
import { catalogRoot } from "../repositories/catalog-reader.js";
import { RaceConditions, activationModel, resolveTarget, TargetFields, distances } from "./activation.js";
import { createHash } from "node:crypto";

export const Screen = z
  .object({
    server: z.enum(["ja", "global"]),
    trainee_id: ID,
    scenario_id: ID,
    race_target: TargetFields.required({ style: true, distance: true, surface: true }).extend({
      conditions: RaceConditions.optional(),
    }),
    objective: z.enum([
      "rating",
      "team_trials",
      "competitive",
      "default",
      "sprint",
      "mile",
      "medium",
      "long",
    ]),
    rarity: z.number().int().min(1).max(5).optional(),
    unique_level: z
      .number()
      .int()
      .min(1)
      .max(6)
      .optional()
      .describe(
        "JP rating final unique level. Defaults to the rarity tier starting level. No unobserved level-ups assumed.",
      ),
    awakening: z.number().int().min(1).max(5).optional(),
    factors: z
      .array(
        z.object({
          stat: z.enum(["speed", "stamina", "power", "guts", "wit"]),
          stars: z.number().int().min(1).max(3),
        }),
      )
      .max(6)
      .default([]),
    constraints: Constraints.optional(),
    rental_lb: z.number().int().min(0).max(4).default(4),
    relevant_only: z.boolean().default(false),
    reserve_sp: z.number().int().min(0).max(99999).default(0),
    inspect_ids: z
      .array(ID)
      .max(12)
      .default([])
      .describe("Extra diagnostics and matched comparisons only. Never filters the scan."),
    simulation_budget: z
      .number()
      .int()
      .min(0)
      .max(40)
      .default(16)
      .describe("Maximum distinct decks. Zero for an analytical audit only."),
    runs_per_deck: z.number().int().min(10).max(100).default(20),
  })
  .strict();
export type Setting = z.infer<typeof Screen>;
export const types = ["Speed", "Stamina", "Power", "Guts", "Wit", "Pal", "Group"];
export const axes = [
  "training",
  "objective",
  "distance",
  "style",
  "combined",
  "efficiency",
  "complement",
] as const;
export type Axis = (typeof axes)[number];
export type Offer = {
  id: number;
  group: number;
  steps: [number, number][];
  value: number | null;
  compatible: string;
  distance: boolean;
  style: boolean;
  activation: number | null;
  gold: boolean;
  evolution: number | null;
  evolutions: Evolution[];
  native: boolean;
};
export type Card = Record<Axis, number> & {
  id: string;
  name: string;
  type: string;
  rental: boolean;
  lb: number | null;
  chars: number[];
  groups: number[];
  stats: number[];
  sp: number;
  attendance: number;
  unknown: string[];
  skills: Offer[];
  basis: string;
  interpolated: string[];
  bonuses: Record<string, number | null>;
  conditions: string[];
  event_value: number | null;
  diversity: number[][];
  composition: number;
};
type Scan = Awaited<ReturnType<typeof compute>> & {
  revision: string;
  modelSource: { master?: string; events?: string };
  progression: { rarity: string; awakening: string };
};
const cache = new Map<string, Scan>();
// Cache public records independently of private, target-specific scores. A catalog
// edit invalidates all derived rankings for the server even without a new manifest.
const snapshots = new Map<
  string,
  { revision: string; records: Map<string, Promise<CatalogRecord | null>> }
>();
function snapshot(root: string, ids: string[], skills: string[], course?: string) {
  const hash = createHash("sha256");
  for (const file of [
    "manifest",
    "indexes/build_evidence",
    "indexes/skills",
    "indexes/support_cards",
    ...ids.map((id) => "support-cards/" + id),
    ...skills.map((id) => "skills/" + id),
    ...(course ? ["races/courses/" + course] : []),
  ]) {
    const f = statSync(join(root, file + ".json"), { throwIfNoEntry: false });
    hash.update(file + ":" + f?.ino + ":" + f?.ctimeMs + ":" + f?.size + ";");
  }
  const revision = hash.digest("hex");
  if (snapshots.get(root)?.revision !== revision) snapshots.set(root, { revision, records: new Map() });
  return snapshots.get(root)!;
}
type StartingInheritance = { red_stars: Record<number, number>; initial_hints: number[] };
export async function screen(config: AdvisorConfig, x: Setting, inheritance?: StartingInheritance) {
  if (inheritance && x.server !== "ja") throw Error("Starting inheritance is only modeled for JP.");
  const { server } = x;
  if (x.constraints?.rental_count === 0 && (!x.constraints.exception_reason || x.constraints.rental_id))
    throw Error("No rental requires exception_reason and no rental_id.");
  const [manifest, index, profile, who, scenario] = await Promise.all([
    readManifest(config, server),
    readIndex(config, server, "support_card"),
    readProfile(config, server),
    getRecord(config, server, "trainee_outfit", x.trainee_id),
    getRecord(config, server, "scenario", x.scenario_id),
  ]);
  if (!who) throw Error("Unknown trainee outfit");
  const [extra, library] = await Promise.all([readEvidence(config, manifest), readEvents(config, manifest)]);
  const saved = profile.status === "available" ? profile.profile : null;
  const progress = traineeProgress(
    saved?.trainees?.find((r: any) => String(r.trainee_outfit_id) === x.trainee_id),
  );
  const setup = {
    ...x,
    rarity: x.rarity ?? progress.rarity ?? who.rarity,
    awakening: x.awakening ?? progress.awakening ?? 1,
  };
  const progression = {
    rarity: x.rarity != null ? "requested" : progress.rarity != null ? "saved" : "assumed base rarity",
    awakening: x.awakening != null ? "requested" : progress.awakening != null ? "saved" : "assumed rank 1",
  };
  const source = snapshot(
    catalogRoot(config, server),
    Object.keys(index.by_id),
    Object.keys((await readIndex(config, server, "skill")).by_id),
    x.race_target.course_id,
  );
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        config.publicRepoRoot,
        config.privateRepoRoot,
        source.revision,
        manifest.source,
        manifest.generated_at_utc,
        index.support_filters,
        inheritance,
        extra?.master_sha256,
        library && eventRevision(library),
        saved?.supports,
        saved?.partial_sections,
        who,
        scenario,
        setup,
        progression,
      ]),
    )
    .digest("hex");
  const hit = cache.get(key);
  if (hit) return hit;
  const result = await compute(
    config,
    setup,
    who,
    scenario,
    manifest,
    index,
    saved,
    extra,
    library,
    source.records,
    inheritance,
  );
  if (cache.size >= 12) cache.delete(cache.keys().next().value!);
  const scan = {
    ...result,
    progression,
    modelSource: {
      master: typeof manifest.source?.master_sha256 === "string" ? manifest.source.master_sha256 : undefined,
      events: library ? eventRevision(library) : undefined,
    },
    revision: createHash("sha256")
      .update(
        JSON.stringify([
          source.revision,
          manifest.source,
          extra?.master_sha256,
          library && eventRevision(library),
          saved?.supports,
          saved?.partial_sections,
          who,
          scenario,
          inheritance,
        ]),
      )
      .digest("hex"),
  };
  cache.set(key, scan);
  return scan;
}
async function compute(
  config: AdvisorConfig,
  x: Setting & { rarity: number; awakening: number },
  who: CatalogRecord,
  scenario: CatalogRecord | null,
  manifest: Awaited<ReturnType<typeof readManifest>>,
  index: Awaited<ReturnType<typeof readIndex>>,
  saved: import("../repositories/profile-reader.js").InventoryProfile | null,
  extra: Awaited<ReturnType<typeof readEvidence>>,
  library: Awaited<ReturnType<typeof readEvents>>,
  sourcesCache: Map<string, Promise<CatalogRecord | null>>,
  inheritance?: StartingInheritance,
) {
  function record(kind: "skill" | "support_card", id: string) {
    const key = kind + id;
    if (!sourcesCache.has(key))
      sourcesCache.set(
        key,
        getRecord(config, x.server, kind, id).catch((e) => {
          sourcesCache.delete(key);
          throw e;
        }),
      );
    return sourcesCache.get(key)!;
  }
  const { server, objective, constraints: rules } = x;
  const context = await resolveTarget(config, x.race_target, objective, server);
  const activation =
    server === "ja" &&
    objective === "team_trials" &&
    context.distance_type &&
    context.running_style &&
    context.ground_type
      ? await activationModel(context, x.race_target.course_id, { career: true }).catch(() => null)
      : null;
  const tier = who.rarity_data?.find((t: any) => t.rarity === x.rarity);
  const apt: Record<string, number> = { ...tier?.aptitudes_raw };
  // JP initial red factors only. Later inheritance rolls can reach S.
  // https://gamewith.jp/uma-musume/article/show/270279
  for (const [prefix, start, names] of [
    ["proper_ground_", 11, ["turf", "dirt"]],
    ["proper_distance_", 21, ["short", "mile", "middle", "long"]],
    ["proper_running_style_", 31, ["nige", "senko", "sashi", "oikomi"]],
  ] as const) {
    names.forEach((name, i) => {
      const key = prefix + name;
      const stars = inheritance?.red_stars[start + i] ?? 0;
      if (stars > 0 && apt[key] && apt[key] < 7)
        apt[key] = Math.min(7, apt[key] + Math.min(4, Math.ceil(stars / 3)));
    });
  }
  const inherited = new Set(Object.values(extra?.unique_links ?? {}).flat());
  const innate = new Set<number>((tier?.skills ?? []).map((s: any) => s.skill_id));
  const native = new Set<number>(
    (who.available_skills ?? []).filter((s: any) => s.need_rank <= x.awakening).map((s: any) => s.skill_id),
  );
  const initialLevel: number | undefined = tier?.skills?.find((s: any) => s.slot === 1)?.skill_level;
  const uniqueLevel = x.unique_level ?? initialLevel;
  if (x.unique_level && (x.unique_level < (initialLevel ?? 1) || x.unique_level > (x.rarity < 3 ? 5 : 6)))
    throw Error("Unique level outside this rarity tier's range.");
  const replacements = new Map<number, number[]>();
  const requirements = new Map<number, unknown>();
  function add(base: number, id: number) {
    replacements.set(base, [...(replacements.get(base) ?? []), id]);
  }
  for (const s of scenario?.special_skill_upgrades ?? []) {
    add(s.base_skill_id, s.replacement_skill_id);
    requirements.set(s.replacement_skill_id, extra?.scenario_conditions[s.replacement_skill_id]);
  }
  for (const u of extra?.outfit_upgrades[x.trainee_id] ?? [])
    if (u.rank <= x.awakening) {
      requirements.set(u.skill_id, u.conditions);
      const base = who.available_skills?.filter((s: any) => s.need_rank === u.rank);
      if (base?.length === 1) add(base[0].skill_id, u.skill_id);
    }
  const records = new Map<number, Promise<CatalogRecord | null>>();
  function load(id: number) {
    if (!records.has(id)) records.set(id, record("skill", String(id)));
    return records.get(id)!;
  }
  for (const id of innate) await load(id);
  const offers = new Map<number, Offer>();
  const attributes: Record<string, string[]> = {
    distance_type: ["short", "mile", "middle", "long"],
    running_style: ["nige", "senko", "sashi", "oikomi"],
    ground_type: ["turf", "dirt"],
  };
  function grade(s: CatalogRecord) {
    if (server === "ja") return aptitudeGrade(s, apt);
    let multiplier = Infinity;
    for (const [, key, n] of predicates(s).matchAll(/(distance_type|running_style|ground_type)==(\d+)/g)) {
      const level = apt?.["proper_" + key.replace("_type", "") + "_" + attributes[key][Number(n) - 1]];
      if (level == null) return null;
      multiplier = Math.min(multiplier, [0, 0.7, 0.8, 0.8, 0.8, 0.9, 0.9, 1.1, 1.1][level] ?? 1);
    }
    return s.grade_value_raw > 0
      ? Math.round(s.grade_value_raw * (Number.isFinite(multiplier) ? multiplier : 1))
      : null;
  }
  function predicates(s: CatalogRecord) {
    return Object.entries(s.raw_game_row ?? s.activation ?? {})
      .filter(([k]) => /^(pre)?condition_/.test(k))
      .map(([, v]) => v)
      .join(" ");
  }
  async function offer(id: number) {
    if (offers.has(id)) return offers.get(id)!;
    const s = await load(id);
    if (!s) return;
    const raw = predicates(s),
      group = Number(s.group_id) || id;
    const related = await Promise.all(
      (extra?.skill_groups[group] ?? []).filter((k) => extra!.costs[k] > 0).map(load),
    );
    const steps: [number, number][] = [];
    // A linked inherited unique is a standalone purchase, even where the
    // raw rank is 2. Its original outfit unique is not an SP prerequisite.
    const rank = inherited.has(id) && s.category_code === 5 ? 1 : s.raw_game_row?.group_rate;
    for (let i = 1; i < rank; i++) {
      const lower = related.filter((r) => r?.raw_game_row?.group_rate === i && r?.rarity === 1);
      if (lower.length !== 1) break;
      const k = Number(lower[0]!.id);
      steps.push([k, extra!.costs[k]]);
    }
    if (
      [1, 2].includes(s.rarity) &&
      rank >= 1 &&
      rank <= 3 &&
      steps.length === rank - 1 &&
      extra &&
      extra.costs[id] > 0
    )
      steps.push([id, extra.costs[id]]);
    else steps.length = 0;
    const evolutions: Evolution[] = [];
    let evolution: number | null = null;
    for (const k of replacements.get(id) ?? []) {
      const e = await load(k);
      if (!e) continue;
      const value = grade(e);
      if (value == null) continue;
      const compatible = fit(e, context, true) !== "blocked";
      if (compatible) evolution = Math.max(evolution ?? 0, value);
      if (compatible || (x.objective === "rating" && !x.relevant_only))
        evolutions.push({ id: k, value, conditions: requirements.get(k) });
    }
    const result = {
      id,
      group,
      activation: activation?.estimate(s).chance ?? null,
      steps,
      value: grade(s),
      compatible: fit(s, context, true),
      distance: /distance_type|course_distance/.test(raw),
      style: /running_style/.test(raw),
      gold: s.rarity === 2,
      evolution,
      evolutions,
      native: native.has(id),
    };
    offers.set(id, result);
    return result;
  }
  for (const id of native) await offer(id);
  for (const id of inheritance?.initial_hints ?? []) await offer(id);
  const ids = Object.keys(index.by_id),
    gaps: string[] = [];
  if (!saved?.supports || saved.partial_sections.includes("supports")) gaps.push("Inventory incomplete");
  if (ids.length !== manifest.counts?.support_cards || !ids.length) gaps.push("Catalog count mismatch");
  if (!context.distance_type || !context.running_style || !context.ground_type)
    gaps.push("Incomplete race target");
  if (!scenario || !tier || !extra) gaps.push("Missing scenario, rarity or mechanics");
  const copies = new Map<string, Copy>();
  for (const c of (saved?.supports ?? []) as Copy[])
    if (c.owned) {
      const id = String(c.support_id);
      if (copies.has(id) || !index.by_id[id]) gaps.push("Duplicate or unknown owned #" + id);
      copies.set(id, c);
    }
  const catalog: CatalogRecord[] = [];
  for (let i = 0; i < ids.length; i += 24) {
    const batch = await Promise.all(ids.slice(i, i + 24).map((id) => record("support_card", id)));
    batch.forEach((c, j) => {
      if (!c || !c.rarity_label) gaps.push("Missing support " + ids[i + j]);
      else if (c.rarity_label === "SSR") catalog.push(c);
    });
  }
  const eventPlan = library?.trainees[x.trainee_id]
    ? planEvents(
        library,
        x.trainee_id,
        catalog.map((c) => Number(c.id)),
        x.rarity,
      ).payload
    : null;
  // Populate prices for every obtainable hint. Only a sampled hint or native
  // access grants purchase permission, regardless of which event supplied it.
  for (const options of Object.values(eventPlan?.events ?? {}))
    for (const o of options) for (const branch of o.branches) for (const h of branch.hints) await offer(h.id);
  const caps = ["speed", "stamina", "pow", "guts", "wiz"].map((k) =>
    scenario?.raw_parameters?.["max_" + k] == null ? null : 1200 + scenario.raw_parameters["max_" + k],
  );
  const weights = [
    [1.3, 0.35, 1.3, 1.1, 1],
    [1.2, 0.65, 1.2, 1, 1.1],
    [1.1, 1.05, 1.08, 1, 1],
    [1, 1.6, 1, 0.9, 1],
  ][distances.indexOf(x.race_target.distance)] ?? [1, 1, 1, 1, 1];
  if (objective === "rating") weights.fill(1);
  if (objective === "team_trials") weights[4] *= 1.3;
  const cards: Card[] = [],
    exclusions: { id: string; rental: boolean; reason: string }[] = [];
  for (const c of catalog) {
    const id = String(c.id),
      copy = copies.get(id),
      type = c.support_type;
    const chars: number[] =
      type === "Group" ? (c.group_members ?? []).map((m: any) => m.character_id) : [c.character_id];
    const chain = eventPlan?.supports[id]?.chain ?? [],
      sources = new Set<number>(hints(c).map((h) => Number(h.skill_id)));
    const common = eventPlan?.supports[id]?.common ?? [];
    for (const k of common)
      for (const o of eventPlan!.events[k] ?? [])
        for (const b of o.branches) for (const h of b.hints) sources.add(h.id);
    let eventValue = 0,
      knownEvents = 0;
    for (const [i, k] of chain.entries()) {
      const options = eventPlan!.events[k] ?? [];
      if (!options.length) continue;
      knownEvents++;
      const rewards = options.map((o) =>
        o.branches.reduce((a, b) => {
          for (const h of b.hints) sources.add(h.id);
          const v = b.values as number[];
          return (
            a +
            (v.slice(0, 5).reduce((a, n, j) => a + n * weights[j], 0) +
              v[5] * 0.6 +
              v[6] * 0.7 +
              v[7] * 5 +
              v[9] * 0.4) /
              o.branches.length
          );
        }, 0),
      );
      eventValue += (Math.max(...rewards) - 6) * 0.82 ** (i + 1);
    }
    const unknown: string[] = [];
    if (objective === "team_trials" && !activation) unknown.push("Activation model unavailable");
    if (c.unresolved_hint_skill_ids?.length) unknown.push("Unresolved hints");
    if (server === "ja" && id === "30323" && x.scenario_id === "15")
      for (const k of [202551, 202552, 204812]) sources.add(k);
    if (common.length) unknown.push("Common event hints conditional on scheduling and branch");
    if (knownEvents !== chain.length || !chain.length) unknown.push("Incomplete event chain");
    if (events(c).some((e) => !sources.has(Number(e.skill_id)))) unknown.push("Unverified event leads");
    const skills: Offer[] = [];
    for (const k of sources) {
      const s = await offer(k);
      if (s) skills.push(s);
      if (!s?.steps.length || s.value == null || s.compatible === "unknown") unknown.push("Skill #" + k);
    }
    for (const rental of [false, true]) {
      if (!rental && !copy) continue;
      const reason = chars.includes(who.chara_id)
        ? "trainee conflict"
        : rules?.excluded_ids?.includes(id)
          ? "user exclusion"
          : rental && rules?.rental_count === 0
            ? "no rental"
            : rental && rules?.rental_id && rules.rental_id !== id
              ? "required rental"
              : null;
      if (reason) {
        exclusions.push({ id, rental, reason });
        continue;
      }
      const lb = rental ? x.rental_lb : (copy?.limit_break ?? null);
      const ev = evaluate(
        server,
        c,
        extra?.caps[c.rarity],
        copy,
        true,
        rental ? { lb: x.rental_lb } : undefined,
      );
      const missing = unknown.slice();
      if (lb == null || ev.basis === "unknown" || !c.effects?.length) {
        gaps.push("Unknown effects or LB #" + id);
        missing.push("Unknown stage or effects");
      }
      const b: Record<number, number> = {};
      for (const e of c.effects ?? []) {
        const n = ev.bonuses[effectName(e)];
        if (n == null) {
          missing.push(effectName(e));
          gaps.push("Missing bonus #" + id);
        } else b[e.type_code] = n;
      }
      // A missing effect row means no such regular bonus. Unknown values stay null in evidence.
      const get = (k: number) => b[k] ?? 0,
        plus = (k: number, n: number) => {
          if (k === 41) for (let j = 3; j <= 7; j++) b[j] = get(j) + n;
          else if (k > 0) b[k] = get(k) + n;
        };
      const uptime = (threshold: number) =>
        Math.max(0.15, Math.min(1, 1 - Math.max(0, threshold - get(14)) / 150));
      const diversity: number[][] = [];
      let composition = 0;
      for (const row of c.unique_effect_rows ?? []) {
        if (server === "global" && (ev.level ?? 0) < row.level_requirement_raw) continue;
        for (const effect of row.components ?? []) {
          const k = effect.type_code,
            [a, v, w, d, e] = effect.values;
          if (k < 100) plus(k, a);
          else if (k === 101) {
            plus(v, w * uptime(a));
            plus(d, e * uptime(a));
          } else if (k === 102) plus(8, v * uptime(a) * 0.5);
          else if (k === 103) diversity.push([a, v]);
          else if (k === 106) plus(v, Math.min(3, a) * w);
          else if (k === 109) plus(a, 400 / v);
          else if (k === 110) plus(a, 2 * v);
          else if (k === 111) plus(a, 3 * v);
          else if (k === 113) plus(a, v * uptime(80) * 0.5);
          else if (k === 116) plus(v, w * Math.min(d, 2));
          else if (k === 117) plus(8, Math.min(15, w));
          else if (k === 120) composition = uptime(v);
          else missing.push("Conditional effect " + k);
        }
      }
      const attendance = type === "Pal" ? 1 / 6 : (100 + get(19)) / (550 + get(19));
      if (type === "Pal" || type === "Group")
        missing.push("Outing opportunity cost and scenario-specific schedule require a supported simulator");
      const training =
        (1 + get(8) / 100) * (1 + get(2) * 0.002) * (1 + (get(1) * uptime(80)) / 100) * (1 + attendance) +
        get(14) / 500;
      const stats = types.slice(0, 5).map((t, j) => {
        const main = type === t,
          growth = who.growth_rates?.[t.toLowerCase()] ?? 0;
        return (
          get(9 + j) +
          (1 + growth / 100) *
            (training * (main ? 145 : 34) +
              get(3 + j) * (main ? 17 : 9) +
              get(15) * 0.6 +
              (get(31) + get(27) + get(28)) * 0.5 +
              (knownEvents ? eventValue / 5 : 0))
        );
      });
      const sp = get(32) + get(30) * 19 + get(15) * 2 + training * 27;
      const useful = skills.filter(
        (s) => (s.compatible !== "blocked" || s.evolution != null) && !innate.has(s.id),
      );
      const credit = (s: Offer) =>
        (s.activation ?? 1) *
        (s.gold ? 1.6 : 1) *
        (s.native ? 0.45 : 1) *
        (s.compatible === "unknown" ? 0.5 : 1);
      const sum = (fn: (s: Offer) => boolean) => useful.filter(fn).reduce((a, s) => a + credit(s), 0);
      const distance = sum((s) => s.distance),
        style = sum((s) => s.style),
        combined = Math.min(distance, style) + sum((s) => s.distance && s.style);
      const hint =
        (1 + get(18) / 100) *
        (1 + get(33)) *
        (1 + [0, 0.1, 0.2, 0.3, 0.35, 0.4][Math.min(5, Math.round(get(17) + 1))]);
      const priced =
        objective === "rating" && !x.relevant_only ? skills.filter((s) => !innate.has(s.id)) : useful;
      const efficiency =
        sp +
        hint *
          priced.reduce(
            (a, s) =>
              a +
              credit(s) *
                (s.value == null || !s.steps.length
                  ? 1
                  : Math.max(s.value, s.evolution ?? 0) / s.steps.reduce((a, v) => a + v[1], 0)),
            0,
          );
      const groups = [...new Set(useful.filter((s) => !s.native).map((s) => s.group))];
      const complement = groups.length + sum((s) => s.gold) + combined;
      const score =
        stats.reduce((a, v, i) => a + v * weights[i], 0) +
        efficiency * (objective === "team_trials" ? 2 : objective === "rating" ? 1.5 : 1) +
        complement * (objective === "competitive" ? 9 : 4);
      cards.push({
        id,
        name: c.name,
        type,
        rental,
        lb,
        chars,
        stats,
        sp,
        attendance,
        training,
        objective: score,
        distance,
        style,
        combined,
        efficiency,
        complement,
        groups,
        skills,
        unknown: missing,
        basis: ev.basis,
        interpolated: ev.estimated,
        bonuses: ev.bonuses,
        conditions: ev.unique,
        event_value: knownEvents ? eventValue : null,
        diversity,
        composition,
      });
    }
  }
  if (rules?.preferences?.length)
    for (const c of cards)
      c.unknown.push("Free-text preferences require review. Encode binding rules as IDs or rental_count.");
  const owned_evaluated = cards.filter((c) => !c.rental).length,
    rental_evaluated = cards.length - owned_evaluated;
  const coverage = {
    total_ssrs: catalog.length,
    owned_evaluated,
    rental_evaluated,
    excluded: exclusions.length,
    rental_excluded: exclusions.filter((e) => e.rental).length,
    exclusions,
    gaps,
    complete:
      !gaps.length &&
      catalog.length > 0 &&
      rental_evaluated + exclusions.filter((e) => e.rental).length === catalog.length,
  };
  // Price both the prerequisite alone and its normal ◎ upgrade. The buyer
  // checks sampled access, so loading a group never unlocks a gold skill.
  for (const pending of records.values()) {
    const s = await pending;
    if (s?.rarity === 1 && s.raw_game_row?.group_rate > 0 && (extra?.costs[s.id] ?? 0) > 0)
      await offer(Number(s.id));
  }
  const skillRecords = new Map<number, CatalogRecord>();
  for (const [id, pending] of records) {
    const record = await pending;
    if (record) skillRecords.set(id, record);
  }
  return {
    cards,
    coverage,
    setup: x,
    offers,
    native,
    innate,
    weights,
    caps,
    context,
    skillRecords,
    uniqueLevel,
    aptitudes: apt,
  };
}
export type Screening = Scan;
