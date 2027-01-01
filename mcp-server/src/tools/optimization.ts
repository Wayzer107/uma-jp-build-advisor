import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { version } from "../version.js";
import type { AdvisorConfig } from "../config.js";
import { Screen, screen, type Screening } from "./screen.js";
import { code, search } from "./deck-search.js";
import { active, connect, transaction, ownerKey } from "./reuse.js";
import { advanceField, statistics, verifyWinner } from "./adaptive.js";
import { corpusFor } from "./corpus.js";
import { explore, resolveDeck, type Seed } from "./exploration.js";
import { prepare, runChunk, report, type Sample, type CareerInput } from "./career.js";
import { trialsSummary } from "./event-skills.js";
import { purchased } from "./valuation.js";
import { prepareRace } from "./racing.js";
import { capGains, lineages, type Family } from "./inheritance.js";

export const Optimize = Screen.omit({ simulation_budget: true, runs_per_deck: true }).extend({
  server: z.literal("ja"),
  scenario_id: z.literal("15"),
  budget: z.enum(["pilot", "standard", "deep"]).default("standard"),
  metric: z.enum(["mean", "rating_p90", "rating_p95", "cm", "loh", "inheritance"]).default("mean"),
  saved_parents: z.boolean().default(false),
  fresh: z.boolean().default(false),
});
type Request = z.infer<typeof Optimize>;
const budgets = {
  pilot: [
    [12, 10],
    [6, 20],
    [3, 40],
    [2, 60],
  ],
  standard: [
    [60, 15],
    [15, 50],
    [5, 200],
    [2, 500],
  ],
  deep: [
    [150, 20],
    [30, 50],
    [10, 200],
    [5, 1000],
  ],
};
type Trial = Seed & {
  family: number;
  scores: number[];
  spent: number;
  gross: number;
  details: Record<string, number>;
  example?: unknown;
};
const trial = ({ cards, features, shape, reason }: Seed, family = 0): Trial => ({
  cards,
  features,
  shape,
  reason,
  family,
  scores: [],
  spent: 0,
  gross: 0,
  details: {},
});
type State = {
  adaptive: true;
  request: Request;
  fingerprint: string;
  families: Family[];
  stage: number;
  field: Trial[];
  history: ReturnType<typeof summary>[][];
  analytical: number[];
  expanded: boolean;
  calibration?: ReturnType<typeof explore>["calibration"];
  unsupported: number;
  best?: ReturnType<typeof report>;
  bestEstimate?: number;
};
const hash = (v: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(v, (_, o) =>
        o && typeof o === "object" && !Array.isArray(o)
          ? Object.fromEntries(
              Object.keys(o)
                .sort()
                .map((k) => [k, o[k]]),
            )
          : o,
      ),
    )
    .digest("hex");
function fingerprint(config: AdvisorConfig, s: Screening) {
  const { inspect_ids, simulation_budget, runs_per_deck, ...setup } = s.setup;
  const root = join(homedir(), ".local/share/uma-build-advisor/career-0.15.0");
  const files = [
    "uma-career",
    "data/geometry.json",
    "data/support_card.txt",
    "data/chara.txt",
    "data/goal_race.txt",
    "data/race.txt",
    "data/team_member.txt",
  ];
  const mechanics = files.map((name) => {
    const f = statSync(join(root, name), { throwIfNoEntry: false });
    return [f?.ctimeMs, f?.size];
  });
  const factors = statSync(join(config.publicRepoRoot, "data", setup.server, "indexes", "factors.json"), {
    throwIfNoEntry: false,
  });
  const profile = statSync(join(config.privateRepoRoot, "profiles", setup.server, "current.json"), {
    throwIfNoEntry: false,
  });
  const corpus = corpusFor(s);
  return hash([
    version,
    corpus.revision,
    corpus.active,
    s.revision,
    profile?.ctimeMs,
    profile?.size,
    setup,
    mechanics,
    factors?.ctimeMs,
  ]);
}
async function scanRequest(config: AdvisorConfig, r: Request) {
  const s = await screen(config, Screen.parse({ ...Screen.strip().parse(r), simulation_budget: 40 }));
  if (!s.coverage.complete) throw Error("Incomplete SSR screening. Check build.screen_ssrs.");
  return s;
}
export async function startOptimization(config: AdvisorConfig, r: Request, online: boolean) {
  if (r.metric === "inheritance" && r.objective !== "rating")
    throw Error("Farming uses the rating training policy");
  if (r.metric.startsWith("rating") && r.objective !== "rating")
    throw Error("Rating tails require rating objective");
  if ((r.metric === "cm" || r.metric === "loh") && r.objective !== "competitive")
    throw Error("CM and LoH require competitive objective");
  if (r.objective === "competitive" && !r.race_target.course_id)
    throw Error("Competitive simulation requires a course ID.");
  if (r.saved_parents && r.factors.length) throw Error("Choose saved parents or manual factors");
  const s = await scanRequest(config, r),
    fp = fingerprint(config, s),
    owner = ownerKey(config, "ja");
  const families = r.saved_parents ? await lineages(config, s) : [];
  const identity = hash([owner, fp, families, r.budget, r.metric, r.inspect_ids, r.saved_parents]);
  const d = await connect(),
    sizes = budgets[r.budget],
    now = Date.now();
  const total = sizes.reduce((a, [n, k]) => a + n * k, 0);
  const count = Math.floor(sizes[0][0] * (r.budget === "pilot" ? 0.75 : 0.6));
  const corpus = corpusFor(s);
  const seeds = explore(s, count);
  const field = seeds.selected
    .slice(0, Math.max(1, count - Math.max(0, families.length - 1)))
    .map((seed, i) => trial(seed, i < 3 ? 0 : i % Math.max(1, families.length)));
  if (field.length && families.length)
    for (let i = 1; i < families.length && field.length < count; i++) field.push(trial(field[0], i));
  if (field.length < 2) throw Error("Need two distinct supported alternatives");
  const state: State = {
    adaptive: true,
    request: r,
    fingerprint: fp,
    families,
    stage: 0,
    field,
    history: [],
    analytical: [seeds.analytical],
    expanded: false,
    unsupported: seeds.unsupported,
  };
  return transaction(d, () => {
    const prior =
      !r.fresh &&
      d
        .prepare(
          "SELECT j.id FROM jobs j JOIN experiments e ON j.id=e.id WHERE e.fingerprint=? AND e.owner=? AND (" +
            active +
            " OR (state='completed' AND changed>?)) ORDER BY changed DESC LIMIT 1",
        )
        .get(identity, owner, now - 7 * 86400000);
    if (prior) return { job_id: prior.id, reused: true, coverage: s.coverage, corpus };
    if (!online) throw Error("Background worker offline.");
    if (Number(d.prepare("SELECT count(*) n FROM jobs WHERE " + active).get()?.n) >= 4)
      throw Error("Queue full.");
    const id = randomUUID();
    d.prepare("INSERT INTO jobs VALUES(?,?,?,'queued',?,0,?,NULL)").run(
      id,
      now,
      now,
      JSON.stringify(state),
      total,
    );
    d.prepare("INSERT INTO experiments VALUES(?,?,?,?,?,?,?,?,?,?)").run(
      id,
      owner,
      s.revision,
      version,
      identity,
      r.trainee_id,
      r.scenario_id,
      r.objective,
      "optimization",
      JSON.stringify({ budget: r.budget, metric: r.metric }),
    );
    return {
      job_id: id,
      reused: false,
      coverage: s.coverage,
      corpus,
      career_ceiling: total,
      stages: sizes,
      analytical: seeds.analytical,
      follow_up: "build.career_status",
    };
  });
}
function summary(t: Trial, m: string) {
  const n = t.scores.length;
  return {
    cards: t.cards,
    shape: t.shape,
    reason: t.reason,
    family: t.family,
    ...statistics(t.scores, m),
    gross_sp: t.gross / n,
    spent: t.spent / n,
    details: Object.fromEntries(Object.entries(t.details).map(([k, v]) => [k, v / n])),
  };
}
export async function advanceOptimization(config: AdvisorConfig, state: State, partial: Sample[]) {
  const r = state.request,
    s = await scanRequest(config, r),
    sizes = budgets[r.budget],
    metric = r.metric === "mean" ? r.objective : r.metric;
  if (state.fingerprint !== fingerprint(config, s)) throw Error("Stale optimizer setup. Restart the search.");
  const [count, runs] = sizes[state.stage],
    final = state.stage === 3;
  const t = state.field.find((v) => v.scores.length < runs)!;
  const deck = resolveDeck(s, t.cards),
    family = state.families[t.family];
  const { conditions, ...target } = r.race_target;
  const input: CareerInput = {
    server: "ja",
    scenario_id: "15",
    trainee_id: r.trainee_id,
    rarity: s.setup.rarity,
    awakening: s.setup.awakening,
    objective: r.objective === "competitive" ? target.distance : r.objective,
    race_target: { ...target, reserve_sp: r.reserve_sp },
    constraints: r.constraints,
    factors: family?.factors ?? r.factors,
    decks: [
      {
        label: "Adaptive finalist",
        cards: deck.map((c) => ({ support_id: c.id, limit_break: c.lb!, borrowed: c.rental })),
      },
    ],
  };
  const plan = await prepare(config, input);
  const gains = capGains(input.factors);
  plan.caps = plan.caps.map((v, i) => v + gains[i]);
  if (plan.eventPlan?.payload.budget) {
    plan.eventPlan.payload.budget.stat_caps = plan.caps;
    plan.eventPlan.payload.budget.wit_cap = plan.caps[4];
  }
  const adjusted = family ? await screen(config, { ...s.setup, factors: input.factors }, family) : s;
  const race =
    r.objective === "competitive"
      ? await prepareRace(
          config,
          adjusted,
          r.metric === "cm" || r.metric === "loh" ? r.metric : "competitive",
          plan.caps,
        )
      : undefined;
  const [rows] = await runChunk(plan, Math.min(100, runs - t.scores.length), true);
  const points = r.objective === "team_trials" ? trialsSummary(rows, plan.eventPlan!) : undefined;
  if (r.objective === "team_trials" && !points) throw Error("Missing career Team Trials estimates");
  const add = (k: string, v: number) => (t.details[k] = (t.details[k] ?? 0) + v);
  for (const [i, row] of rows.entries()) {
    for (const id of family?.initial_hints ?? [])
      if (!row.events.levels.some(([k]) => k === id)) row.events.levels.push([id, 1]);
    t.gross += row.final[5];
    if (points) {
      t.scores.push(points.values[i]);
      t.spent += points.detail.mean_sp_spent;
      continue;
    }
    if (race) {
      const a = race(row, t.scores.length + 1);
      t.scores.push(a.score);
      t.spent += a.spent;
      for (const [k, v] of Object.entries(a)) if (typeof v === "number") add(k, v);
      t.example ??= a;
      continue;
    }
    const p = purchased(adjusted, row, plan.caps);
    t.spent += p.spent;
    add("stat", p.stat);
    add("skills", p.skills);
    add("unique", p.unique);
    add("omitted", p.omitted.length);
    t.example ??= p;
    t.scores.push(
      metric === "inheritance"
        ? row.final.slice(0, 5).reduce((a, v) => a + Number(v >= 600) + Number(v >= 1200), 0) +
            p.purchases.length / 100
        : p.score,
    );
  }
  const done = t.scores.length === runs;
  if (final && done) {
    const v = statistics(t.scores, metric).estimate;
    if (state.bestEstimate === undefined || v > state.bestEstimate) {
      state.bestEstimate = v;
      state.best = report(plan, [[...partial, ...rows]]);
      state.best.interpretation[4] =
        "See the attached optimization ledger for purchases, inherited effects and objective-specific scoring. Training outcomes remain simulated.";
      state.best.interpretation[1] =
        "Display projection halves raw gains above 1200. Caps include starting blue factor increases only.";
    }
  }
  const progress = {
    result: undefined,
    added: rows.length,
    partial: final && !done ? [...partial, ...rows] : [],
  };
  if (!state.field.every((v) => v.scores.length === runs)) return progress;
  if (!state.stage && !state.expanded) {
    const width = r.budget === "pilot" ? count : Math.ceil(count * 0.2);
    state.expanded = state.field.length + width >= count;
    const ordered = state.field
      .slice()
      .sort((a, b) => statistics(b.scores, metric).estimate - statistics(a.scores, metric).estimate);
    const expansion = explore(s, Math.min(width, count - ordered.length), ordered, metric);
    state.calibration = expansion.calibration;
    state.analytical.push(expansion.analytical);
    for (const v of expansion.selected) state.field.push(trial(v, ordered[0].family));
    if (expansion.selected.length) return progress;
  }
  const ranked = state.field.map((t) => summary(t, metric)).sort((a, b) => b.estimate - a.estimate);
  state.history.push(ranked);
  if (!final) {
    const next = advanceField(state.field, sizes[++state.stage][0], metric);
    state.field = next.map((t) => trial(t, t.family));
    return progress;
  }
  const [winner, other] = ranked,
    delta = winner.estimate - other.estimate,
    se = Math.hypot(winner.se, other.se);
  const q = search(s, true);
  const checks = ranked.map((v) => q.review(resolveDeck(s, v.cards)));
  const selected = state.field.find(
    (x) => x.cards.join() === winner.cards.join() && x.family === winner.family,
  )!;
  const comparisons = state.history.flatMap((h, stage) =>
    h.flatMap((a, i) => {
      const b = h.find(
        (v) => v !== a && a.family === v.family && a.cards.filter((c) => v.cards.includes(c)).length === 5,
      );
      if (!b) return [];
      return [
        {
          stage: stage + 1,
          rank: i + 1,
          reference: h.indexOf(b) + 1,
          added: a.cards.find((c) => !b.cards.includes(c)),
          removed: b.cards.find((c) => !a.cards.includes(c)),
          delta: a.estimate - b.estimate,
          se: Math.hypot(a.se, b.se),
        },
      ];
    }),
  );
  const evidence = {
    fingerprint: state.fingerprint,
    cards: resolveDeck(s, winner.cards).map((c) => code(c) + "/" + c.lb),
    metric,
    budget: r.budget,
    delta,
    se,
    level:
      runs >= 500 &&
      ranked.slice(1).every((v) => winner.estimate - v.estimate > 2.58 * Math.hypot(winner.se, v.se))
        ? "confirmed"
        : "simulated",
    expires: Date.now() + 7 * 86400000,
    winner,
    runner_up: other,
    stages: state.history.map((h) => ({ decks: h.length, runs: h[0].n })),
    analytical: state.analytical,
    corpus: corpusFor(s),
    calibration: state.calibration,
    family: state.families[winner.family],
    example: selected.example,
    unsupported: state.unsupported,
    limitations: [
      "Budget reached. Independent finalist careers, approximate sampling errors, model uncertainty and untested combinations remain.",
      ...(state.calibration
        ? ["Objective calibration uses this study. Local validation error is descriptive."]
        : ["Too few distinct pilot decks for local objective calibration."]),
      ...(r.objective === "rating"
        ? [
            "Community stat curve through 2500. Unknown requirements receive no evolution credit. Unique level defaults to the starting level.",
          ]
        : []),
      ...(state.families[winner.family]?.limitations ?? []),
      ...(metric === "inheritance"
        ? ["Farming proxy counts raw stat thresholds and purchased skill breadth. Factor drops unknown."]
        : []),
    ],
  };
  return {
    ...progress,
    result: {
      optimization: evidence,
      request: r,
      coverage: s.coverage,
      history: state.history,
      comparisons,
      checks,
      families: state.families,
      confirmation: state.best,
      comprehensive_optimization: false,
    },
  };
}
export function matchEvidence(
  config: AdvisorConfig,
  e: { expires: number; fingerprint: string; cards: string[] },
  s: Screening,
  cards: string[],
) {
  if (Date.now() > e.expires) throw Error("Expired optimization evidence.");
  verifyWinner(e, fingerprint(config, s), cards);
}
