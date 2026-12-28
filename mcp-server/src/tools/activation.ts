import { ID } from "../types/recommendation.js";
import type { AdvisorConfig } from "../config.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { getRecord, type CatalogRecord } from "../repositories/catalog-reader.js";
import { compare, courseGrid, type Track } from "./course.js";
import { weights } from "./trials-courses.js";

// Source notes and assumptions in docs/activation.md. This estimates one
// credited trigger. It does not roll races or use skill rarity as a proxy.
export const sources = [
  "https://umamusu.wiki/Game%3AMechanics",
  "https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data2/SkillData.kt#L151-L313",
  "https://owadablog.com/team-arena-trend/",
  "https://owadablog.com/team-arena-trend-c6/",
  "https://owadablog.com/team-arena-summary/",
  "https://umamusumeschool.com/position_keep/",
  "https://kamigame.jp/umamusume/page/235690043149153771.html",
];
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
type Settings = z.infer<typeof RaceConditions> & { place_probabilities?: number[] };
type Context = Record<string, number | undefined>;
export async function resolveTarget(
  config: AdvisorConfig,
  t: z.infer<typeof TargetFields>,
  objective?: string,
) {
  const course = t.course_id ? await getRecord(config, "ja", "race_course", t.course_id) : null;
  if (t.course_id && !course) throw Error("Unknown JP race course.");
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
type Term = [string, string, number];
type Count = [number, number];
type Timing = [number, number, number];
type Point = Record<string, number>;
type Window = { start: Point; length: number; time: Timing; end: number; midpoint: number; fraction: number };
export type Estimate = {
  source: "skill override" | "tier override" | "community" | "unresolved" | "impossible";
  chance: number;
  lot: boolean;
  timing: Timing;
  count?: Count;
  gaps?: string[];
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
  if (key === "temptation_opponent_count_behind" && need === 1) return take(0.07, 0.2);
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
  return undefined;
}
const parse = (expr: string) =>
  expr.split("@").map((group) =>
    group
      .split("&")
      .filter(Boolean)
      .map((token): Term => {
        const m = token.trim().match(/^([a-z0-9_]+)(==|!=|>=|<=|>|<)(-?\d+)$/);
        if (!m) return [token, "?", 0];
        return m[1] === "distance_rate_after_random" && m[2] === "=="
          ? ["distance_rate_after_random", ">=", Number(m[3])]
          : [m[1], m[2], Number(m[3])];
      }),
  );
type Scene = { p: number; values: Point };
function scenarios(keys: Set<string>, settings: Settings) {
  let scenes: Scene[] = [{ p: 1, values: {} }];
  for (const [key, freq] of Object.entries({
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

export async function activationModel(context: Context, courseId: string | undefined, settings: Settings) {
  const mood = { awful: 0.96, bad: 0.98, normal: 1, good: 1.02, great: 1.04 }[settings.mood ?? "normal"];
  const style = context.running_style!;
  const geometry: Record<string, { courses: Record<string, Track> }> = JSON.parse(
    await readFile(
      join(
        process.env.UMA_DATA ?? join(homedir(), ".local/share/uma-build-advisor/career-0.9.5/data"),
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
        p.finalCornerStart = t.corners.at(-1)?.start ?? Infinity;
        p.distance_rate_after_random = p.distance_rate;
        const straight = t.straights.find((x) => i + 0.5 >= x.start && i + 0.5 < x.end);
        p.straightWeight = straight ? 1 / (straight.end - straight.start) : 0;
        p.is_lastspurt = +(p.phase >= 2);
        p.motivation = Math.round((mood - 1) * 50) + 3;
      }
      const cache = new Map<string, Window | undefined>();
      function window(terms: Term[]) {
        const key = JSON.stringify(terms);
        if (!cache.has(key)) cache.set(key, courseWindow(grid, terms));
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
    version: "jp-activation-v1",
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
    note: "Best-effort marginal triggers. Historical conditions and approximate traffic, order and timing. Unresolved paths earn no automatic points. Overrides are final rates subject to hard eligibility.",
    sources,
  };
  function estimate(skill: CatalogRecord, perSkill?: number, tier?: number): Estimate {
    const r = skill.raw_game_row;
    const manual = perSkill ?? tier;
    const gaps = new Set<string>();
    const routes = [1, 2, 3].flatMap((n) => {
      const before: string = r["precondition_" + n] ?? "",
        when: string = r["condition_" + n] ?? "";
      if (!(before || when) || (n > 1 && (before + when).includes("is_activate_other_skill_detail")))
        return [];
      return parse(before).flatMap((pre) =>
        parse(when).map((cond) => ({ pre, cond, random: when.includes("random") })),
      );
    });
    const keys = new Set(routes.flatMap((x) => [...x.pre, ...x.cond].map((t) => t[0])));
    const scenes = scenarios(keys, settings);
    let chance = 0,
      possible = false,
      dynamic = false;
    const timing: Timing = [0, 0, 0];
    let count: Count | undefined;
    const countKey = [
      "activate_count_start",
      "activate_count_middle",
      "activate_count_end_after",
      "activate_count_all",
    ];
    if (!routes.length) gaps.add("missing condition");
    if (![0, 1].includes(r.activate_lot)) gaps.add("activate_lot");
    for (const track of tracks)
      for (const scene of scenes) {
        // Integrate over a single latent rank quantile. OR routes cover a
        // union of rank ranges. Nested upgrades cannot award a second trigger.
        const options: { lo: number; hi: number; p: number; timing: Timing }[] = [];
        for (const { pre, cond, random } of routes) {
          const all = [...pre, ...cond];
          if (all.some(([k, op, b]) => Object.hasOwn(scene.values, k) && !compare(scene.values[k], op, b)))
            continue;
          const isGeo = ([k]: Term) => track.keys.has(k);
          const first = track.window(pre.filter(isGeo)),
            win = track.window(cond.filter(isGeo));
          if (!first || !win || first.start.metres > win.end) continue;
          possible = true;
          const tests = all.filter((t) => !isGeo(t) && !Object.hasOwn(scene.values, t[0]));
          const when: Timing = [0, 0, 0];
          if (random) for (let i = 0; i < 3; i++) when[i] = win.time[i];
          else when[Math.min(win.start.phase, 2)] = 1;
          const progress = (random ? win.midpoint : win.start.metres) / win.start.course_distance;
          const blend = clamp((progress - 0.35) / 0.65);
          let cursor = 0;
          for (let i = 0; i < 12; i++) {
            const rank = i + 1;
            const lo = cursor;
            cursor += rankPrior[i] * (1 - blend) + (end ? (end[i] ?? 0) : 1 / 12) * blend;
            let p = first.fraction * win.fraction;
            for (const term of tests) {
              const [k, op, b] = term;
              dynamic = true;
              if (k === "order" || k === "order_rate") {
                if (!compare(rank, op, k === "order" ? b : Math.round((12 * b) / 100))) p = 0;
              } else if (
                countKey.includes(k) &&
                op === ">=" &&
                b > 0 &&
                b <= 20 &&
                routes.length === 1 &&
                manual === undefined
              ) {
                count = [countKey.indexOf(k), b];
              } else {
                const v = traffic(term, win, style, random, rank);
                if (v === undefined) {
                  gaps.add(k);
                  p = 0;
                } else p *= v;
              }
            }
            if (p > 0 && cursor > lo) options.push({ lo, hi: cursor, p, timing: when });
          }
        }
        const cuts = [...new Set(options.flatMap((v) => [v.lo, v.hi]))].sort((a, b) => a - b);
        for (let i = 1; i < cuts.length; i++) {
          const match = options
            .filter((v) => v.lo <= cuts[i - 1] && v.hi >= cuts[i])
            .sort((a, b) => b.p - a.p)[0];
          if (!match) continue;
          const mass = track.weight * scene.p * match.p * (cuts[i] - cuts[i - 1]);
          chance += mass;
          for (let j = 0; j < 3; j++) timing[j] += mass * match.timing[j];
        }
      }
    if (chance > 0) for (let j = 0; j < 3; j++) timing[j] = clamp(timing[j] / chance);
    const impossible = !possible && routes.length > 0;
    const override = manual !== undefined && !impossible;
    if (!override && ![0, 1].includes(r.activate_lot)) chance = 0;
    return {
      source: impossible
        ? "impossible"
        : override
          ? perSkill !== undefined
            ? "skill override"
            : "tier override"
          : !chance && gaps.size
            ? "unresolved"
            : "community",
      chance: impossible ? 0 : override ? manual : clamp(chance),
      lot: !override && r.activate_lot === 1,
      timing,
      count: override ? undefined : count,
      dynamic: dynamic || undefined,
      gaps: gaps.size ? [...gaps] : undefined,
    };
  }
  return { estimate, report, mood };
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
  const mass = Array<number>(n + 1).fill(0);
  mass[0] = 1;
  for (const other of others) {
    if (other.count || other.group === group) continue;
    const p = other.chance * (other.lot ? roll : 1) * (other.timing[phase] ?? 1);
    for (let i = n - 1; i >= 0; i--) {
      const moved = mass[i] * p;
      mass[i] -= moved;
      mass[i + 1] += moved;
    }
  }
  return clamp(base * mass[n]);
}
