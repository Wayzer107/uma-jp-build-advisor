import { compare } from "./course.js";

export type Term = [string, string, number];
export type Runner = (number | undefined)[];
export type Timing = [number, number, number];
export type StatCase = { min: number[]; probability: number; timing?: Timing };
export type Window = {
  start: Record<string, number>;
  length: number;
  time: Timing;
  end: number;
  midpoint: number;
  fraction: number;
};
const base = ["base_speed", "base_stamina", "base_power", "base_guts", "base_wiz"];
const fullSpeed = ["is_run_at_full_speed", "run_at_full_speed_random"];
const endurance = ["hp_per", "lastspurt", "compete_fight_count", ...fullSpeed];
export const benchmark = [2100, 1400, 1200, 1200, 1200];

// Native purchasing and the independently checked ledger use the same
// descending steps. Keep exact catalog cutoffs, including strict inequalities.
// The endurance approximation uses coarser bins to keep queued plans compact.
export function statProfiles(terms: Term[]) {
  const axes = base.map(() => new Set([0]));
  for (const [k, op, b] of terms) {
    const i = base.indexOf(k);
    if (i !== -1) {
      if ([">=", "<", "==", "!="].includes(op)) axes[i].add(b);
      if ([">", "<=", "==", "!="].includes(op)) axes[i].add(b + 1);
    }
    if (fullSpeed.includes(k)) axes[0].add(2001);
    if (k === "is_temptation" || k === "temptation_count")
      for (const x of [600, 900, 1200, 1500, 1800]) axes[4].add(x);
    if (endurance.includes(k)) {
      for (const x of [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200]) axes[1].add(x);
      axes[0].add(1800);
      axes[3].add(1000);
    }
  }
  if (axes.every(a => a.size === 1)) return [];
  let profiles: { min: number[]; stats: number[] }[] = [{ min: [], stats: [] }];
  for (const [i, axis] of axes.entries()) {
    const cuts = [...axis].sort((a, b) => b - a);
    profiles = profiles.flatMap(p => cuts.map((cut, j) => {
      const high = cuts[j - 1] ?? Math.max(cut + 200, benchmark[i] + 1);
      const typical = (i === 1 || i === 4) && axis.size > 2
        ? (cut + high) / 2 : benchmark[i];
      const value = Math.max(cut, Math.min(high - 1, typical));
      return { min: [...p.min, cut], stats: [...p.stats, value] };
    }));
  }
  return profiles;
}

export function projectStats(raw: number[], caps: number[]) {
  return caps.map((cap, i) => Math.min(cap, raw[i] <= 1200 ? raw[i] : 1200 + Math.floor((raw[i] - 1200) / 2)));
}

// Simplified flat-course stamina budget using the pinned umasim A-aptitude
// speed/consumption equations. Smooth the margin for unknown recovery, pacing,
// slopes and traffic. The logistic width is an assumption, not measured odds.
function energy(win: Window, runner: Runner, style: number, mood: number, ground?: number) {
  function effective(i: number) {
    const x = runner[i] ?? benchmark[i];
    return Math.max(1, Math.floor((x <= 1200 ? x : 1200 + Math.floor((x - 1200) / 2)) * mood));
  }
  const speed = effective(0), sta = effective(1), guts = effective(3), wit = effective(4);
  const d = win.start.course_distance;
  const hp = d + 0.8 * sta * [0, 0.95, 0.89, 1, 0.995][style];
  const v = 22 - d / 1000;
  const pace = wit * Math.log10(wit / 10) / 550000 - 0.00325;
  const early = v * ([0, 1, 0.978, 0.938, 0.931][style] + pace);
  const middle = v * ([0, 0.98, 0.991, 0.998, 1][style] + pace);
  const max = (v * ([0, 0.962, 0.975, 0.994, 1][style] + 0.01) + Math.sqrt(speed / 500)) * 1.05
    + Math.sqrt(500 * speed) * 0.002 + (450 * guts) ** 0.597 * 0.0001;
  const surface = ground === 3 && win.start.ground_type === 2 ? 1.01 : ground && ground >= 3 ? 1.02 : 1;
  const cost = (s: number) => 20 * surface * (s - v + 12) ** 2 / (144 * s);
  const lateCost = cost(max) * (1 + 200 / Math.sqrt(600 * guts));
  const balance = (m: number) => hp - cost(early) * Math.min(m, d / 6)
    - cost(middle) * Math.min(Math.max(0, m - d / 6), d / 2) - lateCost * Math.max(0, m - 2 * d / 3);
  const above = (m: number, percent: number) => 1 / (1 + Math.exp((percent / 100 - balance(m) / hp) / 0.035));
  return { above, maxSpurt: above(d - 60, 0) };
}

export function runnerChance(
  [key, op, b]: Term, win: Window, stats: Runner, style: number, random: boolean,
  mood: number, assumptions: Set<string>, ground?: number,
): number | undefined {
  const i = base.indexOf(key);
  if (i >= 0) {
    const value = stats[i];
    if (value !== undefined) return +compare(value, op, b);
    assumptions.add(key + " missing (50%)");
    return 0.5;
  }
  if ((key === "temptation_count" || key === "is_temptation") && op === "==" && b === 0) {
    assumptions.add(key + " (estimated rushing risk)");
    const wit = Math.max(1, stats[4] ?? benchmark[4]);
    const v = Math.min(wit, 1200) + Math.floor(Math.max(0, wit - 1200) / 2);
    return 1 - Math.min(0.99, (6.5 / Math.log10(0.1 * v * mood + 1)) ** 2 / 100);
  }
  if (!endurance.includes(key)) return;
  const d = win.start.course_distance;
  const hp = energy(win, stats, style, mood, ground);
  assumptions.add(key + " (estimated endurance)");
  if (key === "lastspurt" && op === "==" && b === 2) return hp.maxSpurt;
  if (fullSpeed.includes(key) && op === "==" && b === 1) {
    if (stats[0] == null) assumptions.add("Speed > 2000 unknown (50%)");
    return (stats[0] == null ? 0.5 : +(stats[0] > 2000)) * hp.maxSpurt;
  }
  if (key === "hp_per") {
    const m = random ? win.midpoint : ["<", "<="].includes(op) ? win.end : win.start.metres;
    if (op === ">=" || op === ">") return hp.above(m, b + +(op === ">"));
    if (op === "<=" || op === "<") return 1 - hp.above(m, b + +(op === "<="));
  }
  if (key === "compete_fight_count" && op === ">" && b === 0) {
    // At least one duel before the end of the eligible interval. A duel
    // can start before the skill window (e.g. the last 200 m restriction).
    const start = win.start.finalStraightStart, end = random ? win.midpoint : win.end + 1;
    let none = 1;
    for (let m = start; m < Math.min(end, d); m += 20) {
      none *= 1 - 0.4 * hp.above(m, 15) * Math.min(1, (end - m) / 20);
    }
    return 1 - none;
  }
}
