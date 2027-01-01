import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import type { CatalogRecord } from "../repositories/catalog-reader.js";
import { styles, witRoll, type RaceConditions } from "./activation.js";
import { compare, courseGrid, type Track } from "./course.js";
import type { Sample } from "./career.js";
import type { Screening } from "./screen.js";
import { benchmark, projectStats } from "./runner-conditions.js";
import { purchased } from "./valuation.js";

type Mode = "competitive" | "cm" | "loh";
type Conditions = z.infer<typeof RaceConditions>;
type State = Record<string, number>;
type Effect = { type: number; value: number };
const dynamic = new Set([
  "order",
  "order_rate",
  "hp_per",
  "distance_diff_top",
  "distance_diff_top_float",
  "change_order_onetime",
  "is_overtake",
  "activate_count_all",
  "base_speed",
  "base_stamina",
  "base_power",
  "base_guts",
  "base_wiz",
  "weather",
  "season",
  "ground_condition",
]);
function rng(seed: number) {
  let n = seed >>> 0;
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Compile the exact metre windows once. Check rank, stamina and other changing
// predicates against the field when the runner crosses a window.
function compile(skill: CatalogRecord, grid: State[], size: number) {
  let unknown = false;
  function predicate(expression: string) {
    const groups = expression
      .replace(/distance_rate_after_random==(\d+)/g, "distance_rate>=$1")
      .split("@")
      .map((group) => {
        const fixed: ((p: State) => boolean)[] = [],
          live: ((p: State) => boolean)[] = [];
        let fallback = false;
        for (const term of group.split("&").filter(Boolean)) {
          const m = /^([a-z0-9_]+)(==|!=|>=|<=|>|<)(-?\d+)$/.exec(term);
          if (!m || !(dynamic.has(m[1]) || Object.hasOwn(grid[0], m[1]))) {
            unknown = fallback = true;
            continue;
          }
          const [, key, op, value] = m;
          const cutoff = key === "order_rate" ? Math.round((size * Number(value)) / 100) : Number(value);
          (dynamic.has(key) ? live : fixed).push((p) => compare(p[key], op, cutoff));
        }
        const metres: number[] = [];
        for (let i = 0; i < grid.length; i++) if (fixed.every((f) => f(grid[i]))) metres.push(i);
        return { metres, live, fallback, randomWindow: group.includes("random") };
      });
    return (random: () => number) => {
      const checks = groups.map(({ metres, live, fallback, randomWindow }) => {
        let i = 0;
        const eligible =
          randomWindow && metres.length ? [metres[Math.floor(random() * metres.length)]] : metres;
        const enabled = !fallback || random() < 0.5;
        return (start: number, end: number, state: State) => {
          if (!enabled) return Infinity;
          while (i < eligible.length && eligible[i] < start) i++;
          return i < eligible.length && eligible[i] <= end && live.every((f) => f(state))
            ? eligible[i]
            : Infinity;
        };
      });
      return (start: number, end: number, state: State) => {
        let earliest = Infinity;
        for (const check of checks) earliest = Math.min(earliest, check(start, end, state));
        return earliest;
      };
    };
  }
  const raw = skill.raw_game_row ?? { ...skill.activation, ...skill.effect_components_raw };
  const routes = [1, 2, 3].flatMap((n) => {
    const gate = raw["precondition_" + n] ?? "",
      when = raw["condition_" + n] ?? "";
    const effects: Effect[] = [];
    for (let k = 1; k <= 3; k++) {
      const tag = n + "_" + k,
        type = raw["ability_type_" + tag];
      if (!type) continue;
      if (raw["target_type_" + tag] !== 1 || ![1, 2, 3, 4, 5, 9, 22, 27, 31].includes(type)) {
        unknown = true;
        continue;
      }
      effects.push({ type, value: raw["float_ability_value_" + tag] / 10000 });
    }
    if (!gate && !when && !effects.length) return [];
    if (!gate && !when) unknown = true;
    const before = gate ? predicate(gate) : null,
      trigger = predicate(when || (gate ? "" : "missing"));
    const duration = (Math.max(0, raw["float_ability_time_" + n] || 0) * grid.length) / 1e7;
    return [
      (random: () => number) => {
        const pre = before?.(random),
          match = trigger(random);
        let ready = !pre;
        return (start: number, end: number, state: State) => {
          if (!ready) {
            start = pre!(start, end, state);
            if (!Number.isFinite(start)) return;
            ready = true;
          }
          return Number.isFinite(match(start, end, state)) ? { effects, duration } : undefined;
        };
      },
    ];
  });
  return { unknown: unknown || !routes.length, lot: raw.activate_lot !== 0, routes };
}

// Approximate energy and strategy speeds follow the same pinned umasim
// equations as runner-conditions.ts. Integrate every runner at one-second
// intervals. Traffic, opponent skill boosts and strength spread are priors.
function runner(display: number[], style: number, mood: number, distance: number, random: () => number) {
  const stats = display.map((x) => Math.max(1, (x <= 1200 ? x : 1200 + (x - 1200) / 2) * mood));
  const capacity = distance + 0.8 * stats[1] * [0, 0.95, 0.89, 1, 0.995][style];
  return {
    speedFit: 1,
    accelFit: 1,
    stats,
    style,
    capacity,
    hp: capacity,
    x: -random() * 2,
    v: 3,
    form: (random() - 0.5) * 0.24,
    finish: Infinity,
  };
}
type Runner = ReturnType<typeof runner>;
function advance(
  r: Runner,
  d: number,
  slope: number,
  corner: number,
  ground: number,
  gap: number,
  speed: number,
  acceleration: number,
  t: number,
) {
  const [s, , power, guts, wit] = r.stats,
    base = 22 - d / 1000,
    late = r.x >= (2 * d) / 3;
  const pace = (wit * Math.log10(wit / 10)) / 550000 - 0.00325;
  const early = r.x < d / 6;
  let target = late
    ? (base * ([0, 0.962, 0.975, 0.994, 1][r.style] + 0.01) + r.speedFit * Math.sqrt(s / 500)) * 1.05 +
      r.speedFit * Math.sqrt(500 * s) * 0.002 +
      (450 * guts) ** 0.597 * 0.0001
    : base * ((early ? [0, 1, 0.978, 0.938, 0.931] : [0, 0.98, 0.991, 0.998, 1])[r.style] + pace);
  target += speed + r.form - (slope > 0 ? ((slope / 10000) * 180) / power : slope / 100000) - corner * 0.035;
  if (gap < 1.6) target -= 0.25;
  if (r.hp <= 0) target = base * 0.85;
  const accelerating = late && r.v < target && r.hp > 0 && acceleration > 0;
  const a = Math.max(
    0.05,
    0.0006 * r.accelFit * Math.sqrt(500 * power) + acceleration + (r.v < base * 0.85 ? 18 : 0),
  );
  r.v = Math.max(1, r.v + Math.max(-1.2, Math.min(a, target - r.v)));
  const dt = Math.min(1, (d - r.x) / r.v);
  r.hp -=
    ((dt * 20 * (ground >= 3 ? 1.02 : 1) * (r.v - base + 12) ** 2) / 144) *
    (late ? 1 + 200 / Math.sqrt(600 * guts) : 1);
  r.x += dt * r.v;
  if (r.x >= d - 1e-8) r.finish = t + dt;
  return accelerating ? dt : 0;
}

export function simulateField(
  track: Track,
  style: (typeof styles)[number],
  conditions: Conditions,
  mode: Mode,
  aptitudes: Record<string, number> = {},
) {
  // Native grades G through S. Coefficients from pinned umasim constants.kt,
  // https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data/constants.kt#L148-L196
  const distance =
    aptitudes["proper_distance_" + ["short", "mile", "middle", "long"][track.distanceType - 1]] ?? 7;
  const surface = aptitudes[track.surface === 1 ? "proper_ground_turf" : "proper_ground_dirt"] ?? 7;
  const strategy =
    aptitudes["proper_running_style_" + ["nige", "senko", "sashi", "oikomi"][styles.indexOf(style)]] ?? 7;
  const d = track.distance,
    size = mode === "loh" ? 12 : 9,
    races = 12;
  const grid = courseGrid(
    { track_id: track.raceTrackId, turn_code_raw: track.turn, ground_code_raw: track.surface },
    d,
    { style },
    track,
  );
  const slopes = grid.map(
    (_, i) => track.slopes.find((k) => i + 0.5 >= k.start && i + 0.5 < k.start + k.length)?.slope ?? 0,
  );
  const mood = { awful: 0.96, bad: 0.98, normal: 1, good: 1.02, great: 1.04 }[conditions.mood ?? "normal"];
  const cache = new WeakMap<CatalogRecord, ReturnType<typeof compile>>();
  return (stats: number[], skills: CatalogRecord[], seed: number) => {
    const unknown_skills: number[] = [];
    const plans = skills.map((skill) => {
      if (!cache.has(skill)) cache.set(skill, compile(skill, grid, size));
      const plan = cache.get(skill)!;
      if (plan.unknown) unknown_skills.push(Number(skill.id));
      return plan;
    });
    let places = 0,
      wins = 0,
      points = 0,
      failures = 0,
      passes = 0,
      overlap = 0,
      fired = 0,
      time = 0;
    for (let i = 0; i < races; i++) {
      const random = rng(seed ^ Math.imul(i + 1, 0x9e3779b9));
      const ground = conditions.ground_condition ?? 1;
      const me = runner(stats, styles.indexOf(style) + 1, mood, d, random);
      me.speedFit = [1, 0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1, 1.05][distance] ?? 1;
      me.accelFit =
        ([1, 0.4, 0.5, 0.6, 1, 1, 1, 1, 1][distance] ?? 1) *
        ([1, 0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 1, 1.05][surface] ?? 1);
      me.stats[4] *= [1, 0.1, 0.2, 0.4, 0.6, 0.75, 0.85, 1, 1.1][strategy] ?? 1;
      const rivals = Array.from({ length: size - 1 }, (_, j) => {
        const npc = mode === "loh" && j >= 5;
        const strength = (npc ? 0.72 : 1) + (random() + random() - 1) * 0.18;
        const rival = runner(
          benchmark.map((x) => x * strength),
          1 + Math.floor(random() * 4),
          1,
          d,
          random,
        );
        return { ...rival, boost: (npc ? 0.1 : 0.45) * random(), kick: random() * 0.32 };
      });
      const field = [me, ...rivals];
      const state: State = {
        season: conditions.season ?? 1 + Math.floor(random() * 4),
        weather: conditions.weather ?? 1 + Math.floor(random() * 4),
        ground_condition: ground,
        base_speed: stats[0],
        base_stamina: stats[1],
        base_power: stats[2],
        base_guts: stats[3],
        base_wiz: stats[4],
        activate_count_all: 0,
      };
      const pending = plans
        .filter((p) => !p.lot || random() < witRoll(stats[4], mood))
        .map((p) => p.routes.map((f) => f(random)));
      const active: { effect: Effect; until: number }[] = [];
      let previous = 0,
        start = 0;
      for (let t = 0; t < d && !Number.isFinite(me.finish); t++) {
        field.sort((a, b) => b.x - a.x);
        const rank = field.indexOf(me) + 1,
          end = Math.max(0, Math.floor(me.x));
        state.order = state.order_rate = rank;
        state.change_order_onetime = previous ? rank - previous : 0;
        state.is_overtake = +(state.change_order_onetime < 0);
        passes += Math.max(0, previous - rank);
        previous = rank;
        state.hp_per = (100 * me.hp) / me.capacity;
        state.distance_diff_top = field[0].x - me.x;
        state.distance_diff_top_float = 10 * state.distance_diff_top;
        for (let j = pending.length - 1; j >= 0; j--) {
          for (const check of pending[j]) {
            const hit = check(start, end, state);
            if (!hit) continue;
            pending.splice(j, 1);
            state.activate_count_all++;
            fired++;
            for (const effect of hit.effects) {
              const { type, value } = effect;
              if (type <= 5) {
                me.stats[type - 1] = Math.max(1, me.stats[type - 1] + value);
                if (type === 2) {
                  const gain = 0.8 * value * [0, 0.95, 0.89, 1, 0.995][me.style];
                  me.capacity += gain;
                  me.hp += gain;
                }
              } else if (type === 9) me.hp = Math.min(me.capacity, me.hp + value * me.capacity);
              else active.push({ effect, until: t + hit.duration });
            }
            break;
          }
        }
        start = end + 1;
        let speed = 0,
          accel = 0;
        for (const { effect, until } of active) {
          const value = effect.value * Math.max(0, Math.min(1, until - t));
          if (effect.type === 31) accel += value;
          else speed += value;
        }
        // Back to front so each gap uses the same pre-step snapshot.
        for (let k = field.length - 1; k >= 0; k--) {
          const r = field[k];
          if (Number.isFinite(r.finish)) continue;
          const m = Math.max(0, Math.floor(r.x)),
            gap = k ? field[k - 1].x - r.x : Infinity;
          const rival = r as (typeof rivals)[number];
          const boost = r === me ? speed : rival.boost * (m > d / 2 ? 1 : 0.4);
          const kick = r === me ? accel : m >= (2 * d) / 3 && m < (2 * d) / 3 + 120 ? rival.kick : 0;
          const seconds = advance(r, d, slopes[m], +!!grid[m].corner, ground, gap, boost, kick, t);
          if (r === me) overlap += seconds;
        }
      }
      const place = 1 + rivals.filter((r) => r.finish < me.finish).length;
      time += me.finish;
      failures += +(me.hp <= 0);
      places += place;
      wins += +(place === 1);
      // JP July 2023 individual main-stage schedule, assumed for this simulation.
      points += [0, 100, 60, 40, 30, 20][place] ?? 10;
    }
    return {
      score:
        mode === "cm"
          ? 100 * (wins / races)
          : mode === "loh"
            ? points / races
            : (100 * (size - places / races)) / (size - 1),
      expected_place: places / races,
      win_chance: wins / races,
      stamina_failure: failures / races,
      overtakes: passes / races,
      acceleration_overlap_s: overlap / races,
      activations: fired / races,
      finish_s: time / races,
      field_size: size,
      races,
      unknown_skills,
    };
  };
}

export async function prepareRace(
  config: AdvisorConfig,
  scan: Screening,
  mode: Mode,
  caps: number[] = scan.caps,
) {
  const { race_target: target, server } = scan.setup;
  if (server !== "ja") throw Error("Race simulation requires JP.");
  if (!target.course_id) throw Error("Competitive simulation requires course_id.");
  const c = scan.context;
  const file = join(homedir(), ".local/share/uma-build-advisor/career-0.15.0/data/geometry.json");
  const track: Track | undefined = JSON.parse(await readFile(file, "utf8"))[c.track_id!]?.courses?.[
    target.course_id
  ];
  if (
    !track ||
    track.distance !== c.course_distance ||
    track.turn !== c.rotation ||
    track.surface !== c.ground_type ||
    track.raceTrackId !== c.track_id ||
    track.distanceType !== c.distance_type
  )
    throw Error("No matching JP course geometry for competitive simulation.");
  const race = simulateField(track, target.style, target.conditions ?? {}, mode, scan.aptitudes);
  return (row: Sample, seed: number, limits: number[] = caps) => {
    const ledger = purchased(scan, row, limits);
    const ids = new Set(scan.innate);
    for (const purchase of ledger.purchases) {
      for (const step of purchase.steps) ids.delete(step.id);
      ids.add(purchase.final_id);
    }
    const missing: number[] = [];
    const skills = [...ids].flatMap((id) => {
      const skill = scan.skillRecords.get(id);
      if (!skill) missing.push(id);
      return skill ? [skill] : [];
    });
    const result = race(projectStats(row.final, limits), skills, seed);
    return {
      ...result,
      purchases: ledger.purchases,
      spent: ledger.spent,
      evolutions: ledger.purchases.filter((p) => p.id !== p.final_id).length,
      unknown_skills: [...new Set([...result.unknown_skills, ...missing, ...ledger.omitted])],
      assumptions: [
        "Uncalibrated one-second model, starting aptitudes (A when missing), normal mood and firm by default. Unspecified season/weather sampled uniformly.",
        "Course #" +
          target.course_id +
          " · " +
          target.style +
          " · " +
          track.distance +
          " m · " +
          (target.conditions?.mood ?? "normal") +
          " mood · ground " +
          (target.conditions?.ground_condition ?? 1) +
          " · season " +
          (target.conditions?.season ?? "sampled") +
          " · weather " +
          (target.conditions?.weather ?? "sampled") +
          ".",
        "Uniform strategies, synthetic rival boosts and ±18% triangular spread around 2100/1400/1200/1200/1200. LoH includes six weaker NPCs. No team coordination.",
        "One trigger per skill. Unknown predicates estimated at 50%, unsupported effects omitted. Current and target speed combined. Evolution unlocks depend on modeled purchase requirements.",
        mode === "loh"
          ? "Assumed individual LoH placing points 100/60/40/30/20/10, no hero bonuses."
          : mode === "cm"
            ? "CM individual win percentage."
            : "Mean percentage of rivals beaten.",
      ],
    };
  };
}
