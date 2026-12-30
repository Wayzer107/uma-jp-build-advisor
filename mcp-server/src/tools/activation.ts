import { ID } from "../types/recommendation.js";
import type { AdvisorConfig } from "../config.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { getRecord, type CatalogRecord, type Server } from "../repositories/catalog-reader.js";
import { compare, courseGrid, type Track } from "./course.js";
import { fieldChance } from "./field-conditions.js";
import {
  benchmark, runnerChance, statProfiles, type Runner, type StatCase, type Term, type Timing, type Window,
} from "./runner-conditions.js";
import { weights } from "./trials-courses.js";

import { sources } from "../types/activation-sources.js";
export { sources };

const category = z.number().int().min(1).max(4).optional();
export const RaceConditions = z
  .object({
    mood: z.enum(["awful", "bad", "normal", "good", "great"]).optional(),
    season: category.describe("1 spring, 2 summer, 3 autumn, 4 winter"),
    weather: category.describe("1 sunny, 2 cloudy, 3 rain, 4 snow"),
    ground_condition: category.describe("1 firm, 2 good, 3 soft, 4 heavy"),
  })
  .strict();
export const distances = ["sprint", "mile", "medium", "long"] as const;
export const styles = ["front", "pace", "late", "end"] as const;
export const TargetFields = z
  .object({
    distance: z.enum(distances).optional(),
    style: z.enum(styles).optional(),
    surface: z.enum(["turf", "dirt"]).optional(),
    course_id: ID.optional(),
  })
  .strict();
type Settings = z.infer<typeof RaceConditions> & {
  place_probabilities?: number[];
  runner?: Runner;
  career?: boolean;
};
type Context = Record<string, number | undefined>;
export async function resolveTarget(
  config: AdvisorConfig,
  t: z.infer<typeof TargetFields>,
  objective?: string,
  server: Server = "ja",
) {
  const course = t.course_id ? await getRecord(config, server, "race_course", t.course_id) : null;
  if (t.course_id && !course) throw Error("Unknown " + (server === "ja" ? "JP" : "Global") + " race course.");
  const d: number | undefined = course?.distance_m;
  const objectiveDistance = distances.indexOf(objective as (typeof distances)[number]) + 1;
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
  return context;
}
type Count = [number, number];
type Point = Record<string, number>;
export type Estimate = {
  id: number;
  source: "skill override" | "tier override" | "community" | "estimated" | "fallback" | "impossible";
  stat_cases?: StatCase[];
  heal?: boolean;
  passive?: boolean;
  chance: number;
  lot: boolean;
  timing: Timing;
  count?: Count;
  assumptions?: string[];
  fallback?: string[];
  dynamic?: boolean;
};
const clamp = (x: number) => Math.max(0, Math.min(1, x));
export function witRoll(wit: number, mood: number) {
  return Math.max(0.2, 1 - 90 / Math.max(1, Math.min(2000, wit * mood)));
}
function binomial(n: number, p: number, k: number) {
  let a = (1 - p) ** (n - k) * p ** k;
  for (let i = 1; i <= k; i++) a *= (n - i + 1) / i;
  return a;
}
// A Bernoulli start followed by a run of successful continuations. Track
// probability mass still waiting for the required streak, once per second.
function streak(start: number, keep: number, seconds: number, n = 1) {
  if (n > seconds || n < 1) return 0;
  if (n === 1) return 1 - (1 - start) ** seconds;
  let p = Array<number>(n).fill(0);
  p[0] = 1;
  for (let t = 0; t < seconds; t++) {
    const next = Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const success = i ? keep : start;
      next[0] += p[i] * (1 - success);
      if (i + 1 < n) next[i + 1] += p[i] * success;
    }
    p = next;
  }
  return clamp(1 - p.reduce((a, b) => a + b, 0));
}

function traffic([key, op, b]: Term, win: Window, style: number, random: boolean, rank: number) {
  const phase = Math.min(2, win.start.phase);
  const seconds = random ? 1 : Math.max(1, Math.round(win.length / 20));
  const take = (a: number, k: number, n = 1) => streak(a, k, seconds, n);
  const need = op === ">=" ? b : op === ">" ? b + 1 : 0;
  const yes = op === "==" && b === 1;
  const pass = [0, 0.05, 0.15, 0.2, 0.2][style],
    keep = [0, 0.5, 0.55, 0.6, 0.6][style];
  if (key === "change_order_onetime") {
    const chance = [0.2, 0.6, 0.2].reduce((s, p, i) => s + (compare(i - 1, op, b) ? p : 0), 0);
    return take(chance, 0);
  }
  if (key === "is_overtake" && yes) return rank === 1 ? 0 : take(pass, keep);
  // overtake_target_time tracks being the target of an opponent.
  if (key === "overtake_target_time" && need)
    return rank === 12 ? 0 : style <= 2 ? take(0.3, 0.7, need) : take(0.15, 0.5, need);
  if (key === "overtake_target_no_order_up_time" && need) return take(0.8, 0.6, need);
  if (key === "blocked_front" && yes) return take(0.07, 0.5);
  if (key === "behind_near_lane_time_set1" && need) return take(0.2, 0.6, need);
  if (key === "near_infront_count" && need === 1) return take(0.05, 0);
  if (key === "is_other_character_activate_advantage_skill" && op === "==") {
    if (b === 22) return take([0.1, 0.15, 0.2][phase], 0);
    if (b === 31) return take(phase === 1 ? (win.start.phase_firsthalf === 1 ? 0.01 : 0.05) : 0.9, 0);
  }
  if (
    ["change_order_up_middle", "change_order_up_end_after", "change_order_up_finalcorner_after"].includes(
      key,
    ) &&
    need
  ) {
    const d = win.start.course_distance;
    const middle = key === "change_order_up_middle";
    const from = middle
      ? d / 6
      : key === "change_order_up_end_after"
        ? (d * 2) / 3
        : win.start.finalCornerStart;
    const until = Math.min(middle ? (d * 2) / 3 : d, random ? win.midpoint : win.end);
    const trials = Math.max(0, Math.round((until - from) / 20));
    if (need > trials) return 0;
    let tail = 1;
    for (let k = 0; k < need; k++) tail -= binomial(trials, middle ? 0.05 : 0.15, k);
    return clamp(tail);
  }
  if (key === "is_move_lane" && yes) return take(0.1, 0.1);
  if (key === "is_surrounded" && yes) return take(0.05, 0.4);
  if (key === "blocked_front_continuetime" && need) return take(0.07, 0.5, need);
  if (key === "blocked_side_continuetime" && need)
    return take([0.1, 0.08, 0.07][phase], [0.85, 0.75, 0.5][phase], need);
  if (key === "infront_near_lane_time" && need) {
    const i = phase === 2 && win.start.is_finalcorner ? 3 : phase;
    return rank === 1 ? 0 : take([0.05, 0.1, 0.2, 0.07][i], [0.5, 0.5, 0.3, 0.4][i], need);
  }
  if (key === "behind_near_lane_time" && need) return rank === 12 ? 0 : take(0.15, 0.5, need);
  if (key === "near_count") {
    const rates = [
      [0.1, 0.1, 0.2, 0.3, 0.2, 0.1],
      [0.4, 0.3, 0.2, 0.1],
      [0.2, 0.3, 0.3, 0.2],
    ][phase];
    return take(clamp(rates.reduce((s, p, i) => s + (compare(i, op, b) ? p : 0), 0)), 0);
  }
  if (key === "running_style_equal_popularity_one" && yes) return 0.25;
  if (/^running_style_count_(nige|senko|sashi|oikomi)_otherself$/.test(key))
    return Array.from({ length: 12 }, (_, k) => (compare(k, op, b) ? binomial(11, 0.25, k) : 0)).reduce(
      (a, b) => a + b,
      0,
    );
  return fieldChance([key, op, b], win, style, random, rank);
}
const parse = (expr: string) =>
  expr.split("@").map((group) =>
    group
      .split("&")
      .filter(() => expr.length > 0)
      .map((token): Term => {
        const m = token.trim().match(/^([a-z0-9_]+)(==|!=|>=|<=|>|<)(-?\d+)$/);
        // Never let a malformed bare key match a real field with a made-up comparator.
        if (!m) return ["unparsed " + (token.trim() || "empty term"), "?", 0];
        return m[1] === "distance_rate_after_random" && m[2] === "=="
          ? ["distance_rate_after_random", ">=", Number(m[3])]
          : [m[1], m[2], Number(m[3])];
      }),
  );
type Route = { pre: Term[]; cond: Term[]; all: Term[] };

// Complementary branches can change the strength of the effect without
// changing the chance to trigger. For example, #110151 has either ≥7 or
// ≤6 earlier activations, and #210311 has either ≥1200 or <1200 Guts.
function mergeTiers(routes: Route[]): Route[] {
  const cutoff = ([, op, b]: Term) => b + +(op === ">" || op === "<=");
  for (const part of ["pre", "cond"] as const) {
    const seen = new Map<string, { route: Route; lower: boolean }>();
    for (const route of routes) {
      for (const term of route[part]) {
        const [k, op] = term;
        if (!(k.startsWith("base_") || k.startsWith("activate_count_")) || !/^[<>]=?$/.test(op)) continue;
        const pre = route.pre.filter(t => t !== term), cond = route.cond.filter(t => t !== term);
        const key = JSON.stringify([k, cutoff(term), pre, cond]);
        const found = seen.get(key), lower = op.startsWith(">");
        if (found && found.lower !== lower) {
          const rest = routes.filter(r => r !== route && r !== found.route);
          return mergeTiers([...rest, { pre, cond, all: [...pre, ...cond] }]);
        }
        seen.set(key, { route, lower });
      }
    }
  }
  return routes;
}

type Scene = { p: number; values: Point };
// Exclusive alternatives (e.g. popularity and a shared lottery) need a
// single draw per race, not separate probabilities for overlapping routes.
function scenarios(keys: Set<string>, settings: Settings) {
  let scenes: Scene[] = [{ p: 1, values: {} }];
  for (const [key, freq] of Object.entries({
    popularity: Array<number>(12).fill(1),
    post_number: [1, 1, 1, 1, 2, 2, 2, 2],
    season: [169, 65, 91, 75],
    weather: [1192, 598, 188, 22],
    ground_condition: [1530, 267, 95, 108],
  })) {
    if (!keys.has(key)) continue;
    const fixed = settings[key as "season" | "weather" | "ground_condition"];
    const total = freq.reduce((a, b) => a + b);
    scenes = scenes.flatMap(({ p, values }) =>
      fixed
        ? [{ p, values: { ...values, [key]: fixed } }]
        : freq.map((f, i) => ({ p: (p * f) / total, values: { ...values, [key]: i + 1 } })),
    );
  }
  if (keys.has("is_badstart") || keys.has("is_goodstart")) {
    scenes = scenes.flatMap(({ p, values }) => [0.5, 0.3, 0.2].map((rate, i) => ({
      p: p * rate, values: { ...values, is_goodstart: +(i === 0), is_badstart: +(i === 2) },
    })));
  }
  return scenes;
}

// A random trigger is drawn before the race. A later time restriction
// cannot move it into the eligible part of the window. For straight_random
// weight whole straights equally, then metres within a straight equally.
function courseWindow(grid: Point[], terms: Term[]): Window | undefined {
  const time: Timing = [0, 0, 0];
  const draws = terms.filter(([k]) => k.includes("random"));
  const straight = draws.some(([k, op, b]) => k === "straight_random" && op === "==" && b === 1);
  let start: Point | undefined,
    end = 0,
    length = 0,
    total = 0,
    mass = 0,
    position = 0;
  for (const m of grid) {
    if (draws.some(([k, op, b]) => !compare(m[k], op, b))) continue;
    const weight = straight ? m.straightWeight : 1;
    total += weight;
    if (terms.some(([k, op, b]) => !compare(m[k], op, b))) continue;
    start ??= m;
    time[Math.min(m.phase, 2)] += weight;
    position += weight * m.metres;
    mass += weight;
    end = m.metres;
    length++;
  }
  if (!start || !mass) return;
  for (let i = 0; i < 3; i++) time[i] /= mass;
  return { start, length, time, end, midpoint: position / mass, fraction: draws.length ? mass / total : 1 };
}

export const countNames = ["start", "middle", "end", "all", "later half", "heal", "passive", "skill ID"];
const countKeys = ["activate_count_start", "activate_count_middle", "activate_count_end_after",
  "activate_count_all", "activate_count_later_half", "activate_count_heal", "activate_count_param_skill"];
function counter([k, op, b]: Term): Count | undefined {
  const i = countKeys.indexOf(k);
  if (i >= 0 && op === ">=" && b >= 1 && b <= 80) return [i, b];
  if (op !== "==") return;
  if (k === "is_activate_heal_skill" && b === 1) return [5, 1];
  if (k === "is_activate_any_skill" && b === 1) return [3, 1];
  if ((k === "is_used_skill_id" || k === "is_used_skill_id_with_detail_one") && b > 0) return [7, b];
}
// Only a requirement shared by every route can gate the entire purchase.
function commonCounter(routes: Term[][]): Count | undefined {
  return routes[0]?.map(counter).find(c => c && routes.every(path =>
    path.some(t => counter(t)?.every((v, i) => c[i] === v))));
}

function priorChance([k, op, b]: Term, win: Window, random: boolean) {
  if ((k === "random_lot" || k === "random_lot_shared") && op === "==" && b >= 0 && b <= 100) return b / 100;
  // Context outside a single runner's inputs. These are deliberately
  // exposed priors, not inferred race facts or guaranteed activations.
  if (k === "is_exist_chara_id" && op === "==") return 1 - (1 - 1 / 173) ** 11;
  if (k === "is_exist_skill_id" && op === "==") return 1 - 0.9 ** 11;
  if (k === "remain_distance_viewer_id")
    return +compare(win.start.course_distance - (op.startsWith(">") ? win.start.metres : win.end), op, b);
  if (k === "time" && op === "==" && b === 4) return 0.1;
  if (k === "grade" && op === "==" && b === 100) return 0.25;
  if (k === "fan_count" || k === "succession_skill_count") return 0.5;
  if (k === "activate_count_all_team" && op === ">=") {
    const progress = (random ? win.midpoint : win.end) / win.start.course_distance;
    let p = 0;
    for (let i = b; i <= 30; i++) p += binomial(30, progress, i);
    return clamp(p);
  }
  // An extra counter specific to one alternative may enhance an effect
  // without gating a weaker branch. Never impose it on the whole group.
  if (counter([k, op, b]) || (countKeys.includes(k) && ["==", "<="].includes(op))) return 0.5;
}

export async function activationModel(context: Context, courseId: string | undefined, settings: Settings) {
  const mood = { awful: 0.96, bad: 0.98, normal: 1, good: 1.02, great: 1.04 }[settings.mood ?? "normal"];
  const style = context.running_style!;
  const geometry: Record<string, { courses: Record<string, Track> }> = JSON.parse(
    await readFile(
      join(
        process.env.UMA_DATA ?? join(homedir(), ".local/share/uma-build-advisor/career-0.15.0/data"),
        "geometry.json",
      ),
      "utf8",
    ),
  );
  const pool = Object.values(geometry)
    .flatMap((t) => Object.entries(t.courses))
    .filter(
      ([id, c]) =>
        c.surface === context.ground_type &&
        c.distanceType === context.distance_type &&
        (courseId
          ? id === courseId &&
            c.raceTrackId === context.track_id &&
            c.distance === context.course_distance &&
            c.turn === context.rotation
          : c.raceTrackId < 10200),
    );
  if (!pool.length) throw Error("No matching JP geometry for Team Trials target.");
  const frequencies = weights[context.ground_type === 2 ? 0 : context.distance_type!];
  const sample = courseId ? 0 : pool.reduce((a, [id]) => a + (frequencies[id] ?? 0), 0);
  const tracks = pool
    .filter(([id]) => !sample || frequencies[id])
    .map(([id, t]) => {
      const grid = courseGrid(
        { track_id: t.raceTrackId, turn_code_raw: t.turn, ground_code_raw: t.surface },
        t.distance,
        {},
        t,
      );
      for (const [i, p] of grid.entries()) {
        p.running_style = style;
        p.accumulatetime = (i + 0.5) / 20;
        p.metres = i;
        p.finalStraightStart = t.straights.at(-1)?.start ?? Infinity;
        p.finalCornerStart = t.corners.at(-1)?.start ?? Infinity;
        p.distance_rate_after_random = p.distance_rate;
        const straight = t.straights.find((x) => i + 0.5 >= x.start && i + 0.5 < x.end);
        p.straightWeight = straight ? 1 / (straight.end - straight.start) : 0;
        p.is_lastspurt = +(p.phase >= 2);
        p.motivation = Math.round((mood - 1) * 50) + 3;
      }
      const fixed = new Set(["always", "track_id", "ground_type", "distance_type", "course_distance",
        "is_basis_distance", "rotation", "corner_count", "is_tight_track", "is_dirtgrade", "is_abroad",
        "motivation", "running_style"]);
      const cache = new Map<string, Window | undefined>();
      function window(terms: Term[]) {
        // Test constant course properties once, before scanning metre bins.
        const variable: Term[] = [];
        for (const term of terms) {
          const [k, op, b] = term;
          if (!fixed.has(k)) variable.push(term);
          else if (!compare(grid[0][k], op, b)) return;
        }
        const key = JSON.stringify(variable);
        if (!cache.has(key)) cache.set(key, courseWindow(grid, variable));
        return cache.get(key);
      }
      return {
        weight: sample ? frequencies[id] / sample : 1 / pool.length,
        window,
        keys: new Set(Object.keys(grid[0])),
      };
    });
  const rankPrior = Array.from({ length: 12 }, (_, i) => binomial(11, (style - 0.5) / 4, i));
  const end = settings.place_probabilities;
  const report = {
    version: "jp-activation-v2",
    course_basis: courseId ? "specified course" : sample ? "2021 JP survey" : "equal weight JP courses",
    courses: tracks.length,
    sample_races: sample || undefined,
    mood: settings.mood ?? "normal",
    conditions: {
      season: settings.season,
      weather: settings.weather,
      ground_condition: settings.ground_condition,
    },
    rank_basis: end
      ? "style blended toward supplied finish distribution"
      : "style blended toward uniform finish",
    runner_basis: settings.career
      ? "Displayed stats per career. Exact base thresholds, binned endurance. Event choices use benchmark stats."
      : "Displayed stats when provided. Missing thresholds and endurance inputs use labeled assumptions.",
    endurance_benchmark: { speed: benchmark[0], stamina: benchmark[1], power: benchmark[2], guts: benchmark[3], wit: benchmark[4] },
    fallback_probability: 0.5,
    note: "Estimated triggers, historical conditions and approximate traffic, endurance and timing. Unrecognized requirements use 50% per distinct gate before Wit. Overrides are final rates subject to eligibility.",
    sources,
  };
  function estimate(skill: CatalogRecord, perSkill?: number, tier?: number): Estimate {
    const r = skill.raw_game_row ?? skill.activation ?? {};
    const manual = perSkill ?? tier;
    const fallback = new Set<string>(), assumptions = new Set<string>();
    const routes = mergeTiers([1, 2, 3].flatMap(n => {
      const before = r["precondition_" + n] ?? "", when = r["condition_" + n] ?? "";
      if (!(before || when)) return [];
      return parse(before).flatMap(pre => parse(when).flatMap(cond => {
        // A follow-up effect requiring another branch cannot unlock its own skill.
        const all = [...pre, ...cond];
        return n > 1 && all.some(([k]) => k === "is_activate_other_skill_detail") ? [] : [{ pre, cond, all }];
      }));
    }));
    const terms = routes.flatMap(route => route.all);
    const keys = new Set(terms.map(t => t[0]));
    const scenes = scenarios(keys, settings);
    const profiles = settings.career ? statProfiles(terms) : [];
    const count = commonCounter(routes.map(route => route.all));
    const carnival = !routes.length && skill.category_code === 101 && [501, 502].includes(r.ability_type_1_1);
    let dynamic = false;
    if (carnival) assumptions.add("Racing Carnival event bonus only");
    if (!routes.length && !carnival) fallback.add("missing condition");
    if (![0, 1].includes(r.activate_lot)) assumptions.add("missing lottery flag (assume Wit check)");
    if (keys.has("is_dirtgrade")) assumptions.add("domestic regional dirt track proxy");
    if (keys.has("popularity")) assumptions.add("uniform popularity");
    if (keys.has("post_number")) assumptions.add("random post in a 12-runner field");

    function evaluate(stats: Runner) {
      let chance = 0, possible = false;
      const timing: Timing = [0, 0, 0];
      if (!routes.length) return {
        possible: !carnival, chance: carnival ? 0 : manual ?? report.fallback_probability,
        timing: [1 / 6, 1 / 2, 1 / 3] as Timing,
      };
      for (const track of tracks)
        for (const scene of scenes) {
          // Alternatives cover a union of rank ranges. Nested upgrades
          // cannot pay twice for the same trigger.
          const options: { lo: number; hi: number; p: number; timing: Timing }[] = [];
          for (const { pre, cond, all } of routes) {
            const inScene = (k: string) => Object.hasOwn(scene.values, k);
            if (all.some(([k, op, b]) => inScene(k) && !compare(scene.values[k], op, b))) continue;
            const isGeo = ([k, op]: Term) => op !== "?" && track.keys.has(k);
            const geometry = (terms: Term[]) => {
              const gates = terms.filter(isGeo);
              for (const [k, op, b] of terms) {
                if (op === "==" && ((k === "lastspurt" && b === 2) ||
                    ((k === "is_run_at_full_speed" || k === "run_at_full_speed_random") && b === 1)))
                  gates.push(["is_lastspurt", "==", 1]);
                if (k === "compete_fight_count" && op === ">" && b === 0)
                  gates.push(["is_last_straight", "==", 1]);
              }
              return track.window(gates);
            };
            const first = geometry(pre), win = geometry(cond);
            if (!first || !win || first.start.metres > win.end) continue;
            const drawn = (terms: Term[]) => terms.some(t =>
              (isGeo(t) && t[0].includes("random")) || t[0] === "run_at_full_speed_random");
            const random = drawn(cond);
            const tests = [pre, cond].flatMap((terms, i) => terms
              .filter(t => !isGeo(t) && !inScene(t[0]))
              .map(term => ({ term, window: i ? win : first, draw: i ? random : drawn(pre) })));
            const rankTests: typeof tests = [];
            const defaults = new Set<string>();
            let factor = first.fraction * win.fraction, eligible = true;
            for (const test of tests) {
              const { term, window, draw } = test;
              const [k, op, b] = term;
              dynamic = true;
              const fixed = runnerChance(term, window, stats, style, draw, mood, assumptions, settings.ground_condition);
              if (fixed !== undefined) {
                if (fixed === 0 && (k.startsWith("base_") || k === "is_run_at_full_speed" || k === "run_at_full_speed_random"))
                  eligible = false;
                factor *= fixed;
              } else if (count && counter(term)?.every((x, i) => x === count[i])) {
                // Priced against other actual purchases after the Wit roll.
                continue;
              } else if (k === "order" || k === "order_rate") rankTests.push(test);
              else {
                const prior = priorChance(term, window, draw);
                if (prior !== undefined) {
                  factor *= prior;
                  if (k !== "random_lot" && k !== "random_lot_shared") assumptions.add(k + " (estimated)");
                } else if (traffic(term, window, style, draw, 1) !== undefined) {
                  rankTests.push(test);
                  assumptions.add(k + " (field estimate)");
                } else {
                  // Apply each unknown gate only once on this route. Keep its
                  // other eligibility, probability, timing and Wit constraints.
                  const label = op === "?" ? k : k + op + b;
                  if (!defaults.has(label)) factor *= report.fallback_probability;
                  defaults.add(label);
                  fallback.add(label);
                }
              }
            }
            if (!eligible) continue;
            possible = true;
            const when: Timing = [0, 0, 0];
            if (random) for (let i = 0; i < 3; i++) when[i] = win.time[i];
            else when[Math.min(win.start.phase, 2)] = 1;
            if (!rankTests.length) {
              options.push({ lo: 0, hi: 1, p: factor, timing: when });
              continue;
            }
            const progress = (random ? win.midpoint : win.start.metres) / win.start.course_distance;
            const blend = clamp((progress - 0.35) / 0.65);
            let cursor = 0;
            for (let i = 0; i < 12; i++) {
              const rank = i + 1, lo = cursor;
              cursor += rankPrior[i] * (1 - blend) + (end ? (end[i] ?? 0) : 1 / 12) * blend;
              let p = factor;
              for (const { term, window, draw } of rankTests) {
                const [k, op, b] = term;
                if (k === "order" || k === "order_rate") {
                  if (!compare(rank, op, k === "order" ? b : Math.round((12 * b) / 100))) p = 0;
                } else p *= traffic(term, window, style, draw, rank)!;
              }
              if (p > 0 && cursor > lo) options.push({ lo, hi: cursor, p, timing: when });
            }
          }
          const cuts = [...new Set(options.flatMap(v => [v.lo, v.hi]))].sort((a, b) => a - b);
          for (let i = 1; i < cuts.length; i++) {
            const match = options.filter(v => v.lo <= cuts[i - 1] && v.hi >= cuts[i]).sort((a, b) => b.p - a.p)[0];
            if (!match) continue;
            const mass = track.weight * scene.p * match.p * (cuts[i] - cuts[i - 1]);
            chance += mass;
            for (let j = 0; j < 3; j++) timing[j] += mass * match.timing[j];
          }
        }
      if (chance > 0) for (let j = 0; j < 3; j++) timing[j] = clamp(timing[j] / chance);
      return { chance: possible ? manual ?? clamp(chance) : 0, timing, possible };
    }

    const initial = evaluate(settings.career ? benchmark : settings.runner ?? []);
    let possible = initial.possible;
    const cases = profiles.map(({ min, stats }) => {
      const value = evaluate(stats);
      possible ||= value.possible;
      return {
        min, probability: value.chance,
        timing: value.timing.some((v, i) => v !== initial.timing[i]) ? value.timing : undefined,
      };
    });
    const override = manual !== undefined && possible;
    return {
      id: Number(skill.id),
      source: !possible ? "impossible" : override ? perSkill !== undefined ? "skill override" : "tier override"
        : fallback.size ? "fallback" : assumptions.size || profiles.length ? "estimated" : "community",
      chance: initial.chance,
      lot: !override && r.activate_lot !== 0,
      timing: initial.timing,
      stat_cases: cases.length ? cases : undefined,
      count: override ? undefined : count,
      heal: Object.keys(r).some(k => k.startsWith("ability_type_") && r[k] === 9 &&
        r[k.replace("ability_type_", "float_ability_value_")] > 0) || undefined,
      passive: skill.category_code === 0 || undefined,
      dynamic: dynamic || undefined,
      assumptions: !override && (possible || carnival) && assumptions.size ? [...assumptions] : undefined,
      fallback: !override && possible && fallback.size ? [...fallback] : undefined,
    };
  }
  return { estimate, report, mood };
}

export function atStats(e: Estimate, stats: number[]): Estimate {
  const match = e.stat_cases?.find(c => c.min.every((x, i) => stats[i] >= x));
  return match ? { ...e, chance: match.probability, timing: match.timing ?? e.timing } : e;
}

// Recompute from the final purchased set for reporting and cross-checking
// against the native ledger. Never use a hint or the gated skill itself.
export function activationRate(
  e: Estimate,
  roll: number,
  others: (Estimate & { group: number })[],
  group?: number,
) {
  const base = e.chance * (e.lot ? roll : 1);
  if (!e.count) return base;
  const [phase, n] = e.count;
  if (phase === 7) {
    const used = others.find(o => o.id === n && !o.count && o.group !== group);
    return used ? base * used.chance * (used.lot ? roll : 1) : 0;
  }
  if (n > others.length) return 0;
  const mass = Array<number>(n + 1).fill(0);
  mass[0] = 1;
  for (const other of others) {
    if (other.count || other.group === group) continue;
    const weight = phase === 4 ? other.timing[2] + other.timing[1] / 3
      : phase === 5 ? +!!other.heal : phase === 6 ? +!!other.passive : (other.timing[phase] ?? 1);
    const p = other.chance * (other.lot ? roll : 1) * weight;
    for (let i = n - 1; i >= 0; i--) {
      const moved = mass[i] * p;
      mass[i] -= moved;
      mass[i + 1] += moved;
    }
  }
  return clamp(base * mass[n]);
}
