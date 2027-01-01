import type { Sample } from "./career.js";
import type { Screening } from "./screen.js";
import { projectStats } from "./runner-conditions.js";
import { evolutionStatus, statValue } from "./rating.js";
export { statValue, aptitudeGrade } from "./rating.js";

type Choice = {
  id: number;
  final_id: number;
  source: string;
  cost: number;
  value: number;
  steps: {
    id: number;
    base: number;
    hint: number;
    discount_percent: number;
    cost: number;
    learned: boolean;
  }[];
  evolutions: { id: number; status: string }[];
};

// One terminal per group. Descending budgets prevent chaining alternatives.
// Keep a row of decisions per group so the ledger always reconstructs the
// actual plan, including ties and the cheapest budget achieving its value.
function solve(groups: Map<number, Choice[]>, budget: number) {
  const best = [...groups.values()].map((choices) =>
    choices.reduce((a, b) => (b.value > a.value || (b.value === a.value && b.cost < a.cost) ? b : a)),
  );
  if (best.reduce((n, o) => n + o.cost, 0) <= budget) return best;
  const values = new Float64Array(budget + 1);
  const history: [Choice[], Uint16Array][] = [];
  for (const choices of groups.values()) {
    const trace = new Uint16Array(budget + 1);
    for (let b = budget; b >= 0; b--) {
      for (let j = 0; j < choices.length; j++) {
        const o = choices[j];
        if (b >= o.cost && values[b - o.cost] + o.value > values[b]) {
          values[b] = values[b - o.cost] + o.value;
          trace[b] = j + 1;
        }
      }
    }
    history.push([choices, trace]);
  }
  let b = budget;
  while (b > 0 && values[b - 1] === values[budget]) b--;
  const selected: Choice[] = [];
  for (const [choices, trace] of history.reverse()) {
    const o = choices[trace[b] - 1];
    if (o) {
      selected.push(o);
      b -= o.cost;
    }
  }
  return selected.reverse();
}

export function purchased(scan: Screening, row: Sample, caps: number[]) {
  const levels = new Map<number, number>();
  for (const [id, level] of row.events.levels)
    if (level > 0) levels.set(id, Math.max(levels.get(id) ?? 0, Math.min(5, level)));
  const omitted: number[] = [];
  const { setup: x } = scan;
  const rating = x.objective === "rating";
  const unrestricted = rating && !x.relevant_only;
  const budget = Math.max(0, row.final[5] - x.reserve_sp);
  const stats = projectStats(row.final, caps);
  const access = new Map<number, string>();
  for (const id of scan.native) access.set(id, "native");
  for (const id of levels.keys()) access.set(id, "hint");
  for (const id of [...access.keys()]) {
    for (const [k] of scan.offers.get(id)?.steps ?? []) if (!access.has(k)) access.set(k, "prerequisite");
  }
  for (const [id, s] of scan.offers) {
    if (
      !access.has(id) &&
      s.steps.length === 2 &&
      access.has(s.steps[0][0]) &&
      scan.skillRecords?.get(id)?.rarity === 1 &&
      scan.skillRecords.get(id)?.name_text?.ja?.endsWith("◎")
    )
      access.set(id, "normal upgrade");
  }
  const options: Choice[] = [];
  for (const [id, source] of access) {
    if (scan.innate.has(id)) continue;
    const s = scan.offers.get(id);
    if (!s?.steps.length || s.value == null) {
      omitted.push(id);
      continue;
    }
    const last = s.steps.reduce((n, [k], i) => (scan.innate.has(k) ? i : n), -1);
    const steps = s.steps.map(([k, base], i) => {
      const hint = levels.get(k) ?? 0;
      const discount_percent = [0, 10, 20, 30, 35, 40][hint] + (row.events.fast_learner ? 10 : 0);
      const learned = i <= last;
      return {
        id: k,
        base,
        hint,
        discount_percent,
        learned,
        cost: learned ? 0 : Math.floor((base * (100 - discount_percent)) / 100),
      };
    });
    const cost = steps.reduce((n, v) => n + v.cost, 0);
    if (!cost || cost > budget) continue;
    const value = rating
      ? s.value
      : (s.gold ? 2 : 1) *
        (1 + Number(s.distance) * 0.25 + Number(s.style) * 0.25) *
        (s.compatible === "unknown" ? 0.5 : 1);
    options.push({ id, source, cost, value, steps, final_id: id, evolutions: [] });
  }

  // Cross-group unlocks depend on the selected set. Reprice once using the
  // first optimum, then validate each plan against its own terminal skills.
  // This is a bounded heuristic, not a proof of global evolution optimality.
  function evaluate(heldIds: number[], candidates: Choice[]) {
    const held = [...scan.innate, ...heldIds].flatMap((id) => scan.skillRecords?.get(id) ?? []);
    const groups = new Map<number, Choice[]>();
    for (const o of candidates) {
      const s = scan.offers.get(o.id)!;
      const blocked = s.compatible === "blocked" && !unrestricted;
      const alternatives = s.evolutions ?? [];
      const evolutions = alternatives.map((e) => ({
        id: e.id,
        status: evolutionStatus(e.conditions, stats, row, held),
      }));
      const best = alternatives
        .filter((_, i) => evolutions[i].status === "met")
        .sort((a, b) => b.value - a.value)[0];
      if (blocked && !best) continue;
      const evolve = best && (blocked || !rating || best.value > o.value);
      const choice = {
        ...o,
        evolutions,
        final_id: evolve ? best.id : o.id,
        value: evolve && rating ? best.value : o.value,
      };
      const g = groups.get(s.group) ?? [];
      g.push(choice);
      groups.set(s.group, g);
    }
    return groups;
  }
  const first = solve(evaluate([], options), budget);
  const ids = (choices: Choice[]) => choices.map((o) => o.id);
  function confirm(plan: Choice[]): Choice[] {
    const selected = new Set(ids(plan));
    const purchases = [
      ...evaluate(
        ids(plan),
        options.filter((o) => selected.has(o.id)),
      ).values(),
    ].flat();
    // Removing a blocked base can invalidate another count gate.
    if (purchases.length < plan.length) return confirm(purchases);
    return purchases;
  }
  let purchases = confirm(first);
  const total = (p: Choice[]) => p.reduce((a, v) => a + v.value, 0);
  if (options.some((o) => scan.offers.get(o.id)?.evolutions?.length)) {
    const second = confirm(solve(evaluate(ids(purchases), options), budget));
    if (total(second) > total(purchases)) purchases = second;
  }
  const stat = stats.reduce((a, n, i) => a + (rating ? statValue(n) : scan.weights[i] * n), 0);
  const unique = rating && x.server === "ja" ? (scan.uniqueLevel ?? 0) * (x.rarity < 3 ? 120 : 170) : 0;
  const skills = total(purchases);
  return {
    stat,
    unique,
    unique_level: scan.uniqueLevel,
    spent: purchases.reduce((n, p) => n + p.cost, 0),
    skills,
    gross_sp: row.final[5],
    omitted,
    purchases,
    score: stat + unique + skills * (rating ? 1 : 45),
  };
}
