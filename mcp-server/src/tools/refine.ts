import type { AdvisorConfig } from "../config.js";
import { z } from "zod";
import { ID, Proposal } from "../types/recommendation.js";
import { Career, prepare, runChunk, report, type Prepared, type Sample } from "./career.js";

const metrics = [
  "speed",
  "stamina",
  "power",
  "guts",
  "wit",
  "skill_points",
  "event_golds",
  "team_trials_points",
] as const;
const target = z.number().int().positive().max(99999);
export const Refine = Career.omit({ decks: true, runs_per_deck: true }).extend({
  baseline: Career.shape.decks.element,
  substitutions: z
    .array(z.object({ replace_id: ID, card: Proposal }).strict())
    .min(1)
    .max(12)
    .describe(
      "Legal individual replacements. Supply alternatives across multiple slots to allow automatic recombination. Explicit borrowed:true for a rental.",
    ),
  other_decks: z
    .array(Career.shape.decks.element)
    .max(3)
    .optional()
    .describe("Additional complete proposals, including rental reallocations."),
  metric: z
    .enum(metrics)
    .describe("Maximize this mean after minimizing total average shortfall to any supplied stat floors."),
  floors: z
    .object({
      speed: target.optional(),
      stamina: target.optional(),
      power: target.optional(),
      guts: target.optional(),
      wit: target.optional(),
    })
    .strict()
    .optional(),
  screening_runs: z.number().int().min(10).max(40).optional(),
  confirmation_runs: z.number().int().min(20).max(5000).optional(),
});
type Settings = z.infer<typeof Refine>;
export type Study = {
  first: number;
  pairs: number[][];
  metric: Settings["metric"];
  floors: Settings["floors"];
  screen: number;
  confirm: number;
};
export type JobPlan = Prepared & { study?: Study };

export async function design(config: AdvisorConfig, x: Settings) {
  const {
    baseline,
    substitutions,
    other_decks = [],
    metric,
    floors,
    screening_runs: screen = 30,
    confirmation_runs: confirm = 300,
    ...context
  } = x;
  const make = (indices: number[]) => {
    const cards = baseline.cards.slice();
    for (const i of indices) {
      const change = substitutions[i];
      const slot = baseline.cards.findIndex((c) => c.support_id === change.replace_id);
      if (slot < 0) throw Error("Replacement must target a baseline ID.");
      cards[slot] = change.card;
    }
    return { label: indices.map((i) => "swap" + (i + 1)).join("+"), cards };
  };
  const decks = [baseline, ...substitutions.map((_, i) => make([i])), ...other_decks];
  const first = decks.length;
  const parents = new Map<string, number[]>();
  for (let i = 0; i < substitutions.length; i++)
    for (let j = 0; j < i; j++) {
      if (substitutions[i].replace_id === substitutions[j].replace_id) continue;
      const deck = make([j, i]);
      parents.set(deck.label, [j + 1, i + 1]);
      decks.push(deck);
    }
  // Reject any bad explicit proposal. Skip only invalid generated combinations.
  const plan = await prepare(config, { ...context, decks }, first);
  if (metric === "team_trials_points" && !plan.eventPlan?.fixed)
    throw Error("team_trials_points requires team_trials with a complete race_target.");
  if (
    metric === "event_golds" &&
    (!plan.input.race_target?.style ||
      !(
        plan.input.race_target.course_id ||
        (plan.input.race_target.surface && plan.input.race_target.distance)
      ))
  )
    throw Error("For event_golds provide style plus distance and surface or course_id.");
  const pairs = plan.input.decks.slice(first).map((d) => parents.get(d.label)!);
  for (const [k, v] of Object.entries(floors ?? {})) {
    if (v != null && v > plan.caps[metrics.indexOf(k as typeof metric)])
      throw Error("Target above modeled base cap for " + k);
  }
  const study: Study = { first, pairs, metric, floors, screen, confirm };
  const total = (first + Math.min(3, pairs.length)) * screen + 2 * confirm;
  return { plan: { ...plan, study }, total };
}

type Block = { ids: number[]; samples: Sample[][]; confirm: boolean };
function select(plan: Prepared, ids: number[]): Prepared {
  return {
    ...plan,
    decks: ids.map((i) => plan.decks[i]),
    input: { ...plan.input, decks: ids.map((i) => plan.input.decks[i]) },
  };
}

// Reconstruct each decision from immutable completed samples. Restarting cannot
// draw new screening data or combine exploratory samples with confirmation.
export async function advance(plan: JobPlan, history: Block[]) {
  const s = plan.study!;
  const trials = new Map<number, Sample[]>(),
    confirmation = new Map<number, Sample[]>();
  for (const b of history)
    b.ids.forEach((id, i) => {
      const map = b.confirm ? confirmation : trials;
      if (!map.has(id)) map.set(id, []);
      map.get(id)!.push(...b.samples[i]);
    });
  async function next(ids: number[], runs: number, confirm = false) {
    const samples = await runChunk(select(plan, ids), runs, true);
    return { chunk: { ids, samples, confirm }, added: ids.length * runs };
  }
  const indices = Array.from({ length: s.first }, (_, i) => i);
  const missing = indices.filter((i) => !trials.has(i));
  if (missing.length) return next(missing.slice(0, 3), s.screen);
  const summary = (ids: number[]) =>
    report(
      select(plan, ids),
      ids.map((i) => trials.get(i)!),
    ).decks.map((d, i) => {
      const gaps = Object.fromEntries(
        Object.entries(s.floors ?? {}).map(([k, v]) => [k, Math.max(0, v! - d.estimated_finish[k].mean)]),
      );
      const shortfall = Number(
        Object.values(gaps)
          .reduce((a, b) => a + b, 0)
          .toFixed(1),
      );
      const index = ids[i];
      return {
        index,
        label: d.label,
        shortfall,
        gaps,
        metric_mean:
          s.metric === "event_golds" || s.metric === "team_trials_points"
            ? d[s.metric]!.mean
            : d.estimated_finish[s.metric].mean,
        changes: d.cards.flatMap((c, j) => {
          const prev = plan.decks[0][j];
          return prev.id === Number(c.support_id) && prev.lb === c.limit_break
            ? []
            : [{ from: String(prev.id), to: c.support_id, stage: c.limit_break, borrowed: c.borrowed }];
        }),
        marginal: Object.fromEntries(
          metrics
            .filter(
              (k) =>
                (k !== "event_golds" || d.event_golds) &&
                (k !== "team_trials_points" || d.team_trials_points),
            )
            .map((k) => {
              const f = k === "event_golds" || k === "team_trials_points" ? d[k]! : d.estimated_finish[k];
              return [k, { mean: f.mean, delta: f.delta, se: f.delta_se }];
            }),
        ),
      };
    });
  const initial = summary(indices);
  const pairs = s.pairs
    .map(([a, b], i) => ({
      id: s.first + i,
      shortage: Object.entries(s.floors ?? {}).reduce(
        (sum, [k, v]) =>
          sum +
          Math.max(
            0,
            v! - (initial[a].marginal[k].mean + initial[b].marginal[k].mean - initial[0].marginal[k].mean),
          ),
        0,
      ),
      metric: initial[a].metric_mean + initial[b].metric_mean,
    }))
    .sort((a, b) => a.shortage - b.shortage || b.metric - a.metric)
    .slice(0, 3)
    .map((p) => p.id);
  if (pairs.length && !trials.has(pairs[0])) return next(pairs, s.screen);
  const screening = summary([...indices, ...pairs]);
  const challenger = screening
    .slice(1)
    .sort((a, b) => a.shortfall - b.shortfall || b.metric_mean - a.metric_mean)[0];
  const remaining = s.confirm - (confirmation.get(0)?.length ?? 0);
  const ids = [0, challenger.index];
  if (remaining > 0) return next(ids, Math.min(60, remaining), true);
  const confirmed = report(
    select(plan, ids),
    ids.map((i) => confirmation.get(i)!),
  );
  const floors_met_fraction = ids.map(
    (id) =>
      confirmation.get(id)!.filter((r) =>
        Object.entries(s.floors ?? {}).every(([k, v]) => {
          const index = metrics.indexOf(k as typeof s.metric);
          const raw = r.final[index];
          return Math.min(plan.caps[index], raw <= 1200 ? raw : 1200 + Math.floor((raw - 1200) / 2)) >= v!;
        }),
      ).length / s.confirm,
  );
  return {
    result: {
      metric: s.metric,
      floors: s.floors,
      screening_runs: s.screen,
      screening,
      confirmed_challenger_index: challenger.index,
      rationale:
        "Minimize summed shortfalls of mean displayed stats, then maximize requested mean. Up to three valid two-slot combinations predicted from individual changes were resimulated. Confirmation compares the strongest tested challenger with baseline on fresh independent samples, even if screening favored baseline. Inspect deltas, sampling error and tradeoffs. No optimality claim.",
      confirmation: confirmed,
      confirmation_floor_hit_rates: s.floors ? floors_met_fraction : undefined,
    },
  };
}
