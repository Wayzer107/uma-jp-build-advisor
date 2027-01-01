import type { Sample } from "./career.js";
import type { Screening } from "./screen.js";
import { projectStats } from "./runner-conditions.js";

// Community anchors, interpolated. The last quadratic segment is extrapolated.
// https://gamewith.jp/uma-musume/article/show/279308
// https://note.com/legatus235/n/n0da579ac049c
export function statValue(n: number) {
  const points = [
    0, 66, 181, 352, 577, 847, 1143, 1463, 1808, 2209, 2635, 3171, 3841, 4688, 5665, 6773, 8013,
  ];
  if (n >= 1600) {
    const t = (n - 1600) / 100;
    return 8013 + 1306 * t + 66 * t * t;
  }
  const i = Math.floor(n / 100);
  return points[i] + (points[i + 1] - points[i]) * (n / 100 - i);
}
export function purchased(scan: Screening, row: Sample, caps: number[]) {
  const levels = new Map(row.events.levels);
  const groups = new Map<number, { cost: number; value: number }[]>();
  const omitted: number[] = [];
  const { setup: x } = scan;
  const budget = Math.max(0, row.final[5] - x.reserve_sp);
  for (const id of new Set([...levels.keys(), ...scan.native])) {
    if (scan.innate.has(id)) continue;
    const s = scan.offers.get(id);
    if (!s?.steps.length || s.value == null) {
      omitted.push(id);
      continue;
    }
    if (s.compatible === "blocked" && (x.relevant_only || x.objective !== "rating") && !s.evolution) continue;
    let cost = 0;
    for (const [k, base] of s.steps) {
      if (scan.innate.has(k)) continue;
      const discount = [0, 10, 20, 30, 35, 40][levels.get(k) ?? 0] + (row.events.fast_learner ? 10 : 0);
      cost += Math.floor((base * (100 - discount)) / 100);
    }
    if (!cost || cost > budget) continue;
    // Evolution replaces a base. Half credit for uncertain requirements.
    const value =
      x.objective === "rating"
        ? s.value + 0.5 * Math.max(0, (s.evolution ?? 0) - s.value)
        : (s.gold ? 2 : 1) *
          (1 + Number(s.distance) * 0.25 + Number(s.style) * 0.25) *
          (s.compatible === "unknown" ? 0.5 : 1);
    const choices = groups.get(s.group) ?? [];
    choices.push({ cost, value });
    groups.set(s.group, choices);
  }
  // Multiple-choice knapsack, one terminal branch per skill group.
  const dp = new Float64Array(budget + 1);
  for (const choices of groups.values())
    for (let b = budget; b >= 0; b--)
      for (const o of choices) if (b >= o.cost) dp[b] = Math.max(dp[b], dp[b - o.cost] + o.value);
  let spent = budget;
  while (spent > 0 && dp[spent - 1] === dp[budget]) spent--;
  const stats = projectStats(row.final, caps);
  const stat = stats.reduce(
    (a, n, i) => a + (x.objective === "rating" ? statValue(n) : scan.weights[i] * n),
    0,
  );
  return {
    stat,
    spent,
    skills: dp[budget],
    gross_sp: row.final[5],
    omitted,
    score: stat + dp[budget] * (x.objective === "rating" ? 1 : 45),
  };
}
