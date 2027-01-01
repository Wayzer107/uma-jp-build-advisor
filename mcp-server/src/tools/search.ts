import { capGains } from "./inheritance.js";
import { nativeOuting } from "./jp-events.js";
import { prepareRace } from "./racing.js";
import type { AdvisorConfig } from "../config.js";
import { screen, type Setting } from "./screen.js";
import { search, key, code, shape, rounded, compatible, type Deck } from "./deck-search.js";
import { prepare, summarize, runChunk, type CareerInput } from "./career.js";
import { trialsSummary } from "./event-skills.js";
import { purchased } from "./valuation.js";
export async function optimize(config: AdvisorConfig, x: Setting) {
  const s = await screen(config, x),
    q = search(s);
  const { setup } = s;
  const supported = x.server === "ja" && x.scenario_id === "15";
  const race =
    x.objective === "competitive" && x.race_target.course_id && supported && x.simulation_budget
      ? await prepareRace(config, s, "competitive")
      : undefined;
  const possible = (d: Deck) => d.every((c) => !["Pal", "Group"].includes(c.type) || nativeOuting(c.id));
  const tried = new Set<string>(),
    failures: { ids: string[]; reason: string }[] = [];
  const sims: {
    race?: { win_chance: number; expected_place: number; assumptions: string[] };
    estimated_finish: ReturnType<typeof summarize>["estimated_finish"];
    deck: Deck;
    mean: number;
    se: number;
    unique?: number;
    stat: number;
    skill_value: number;
    spent: number;
    gross_sp: number;
    unknown_skills: number[];
    reason: string;
  }[] = [];
  const avg = (values: number[]) => values.reduce((a, v) => a + v, 0) / values.length;
  const target = x.objective === "competitive" ? x.race_target.distance : x.objective;
  async function simulate(d: Deck, reason: string) {
    tried.add(key(d));
    const input: CareerInput = {
      server: "ja",
      scenario_id: "15",
      trainee_id: x.trainee_id,
      rarity: setup.rarity,
      awakening: setup.awakening,
      objective: target,
      race_target: { ...x.race_target, reserve_sp: x.reserve_sp },
      factors: x.factors,
      constraints: x.constraints,
      decks: [
        {
          label: "screen",
          cards: d.map((c) => ({ support_id: c.id, borrowed: c.rental, limit_break: c.lb! })),
        },
      ],
    };
    try {
      const plan = await prepare(config, input);
      const gains = capGains(input.factors);
      plan.caps = plan.caps.map((v, i) => v + gains[i]);
      if (plan.eventPlan?.payload.budget) {
        plan.eventPlan.payload.budget.stat_caps = plan.caps;
        plan.eventPlan.payload.budget.wit_cap = plan.caps[4];
      }
      const [rows] = await runChunk(plan, x.runs_per_deck);
      const rating = x.objective === "team_trials" ? [] : rows.map((row) => purchased(s, row, plan.caps));
      const trials = x.objective === "team_trials" ? trialsSummary(rows, plan.eventPlan!) : undefined;
      if (x.objective === "team_trials" && !trials) throw Error("Team Trials scoring unavailable");
      const races = race ? rows.map((row, i) => race(row, i + 1, plan.caps)) : undefined;
      const scores = races?.map((a) => a.score) ?? trials?.values ?? rating.map((r) => r.score),
        mean = avg(scores);
      const se = Math.sqrt(
        scores.reduce((a, n) => a + (n - mean) ** 2, 0) / (scores.length * (scores.length - 1)),
      );
      sims.push({
        race: races && {
          win_chance: avg(races.map((a) => a.win_chance)),
          expected_place: avg(races.map((a) => a.expected_place)),
          assumptions: races[0].assumptions,
        },
        estimated_finish: summarize(rows, undefined, plan.caps).estimated_finish,
        deck: d,
        mean,
        se,
        reason,
        unique: x.objective === "rating" ? avg(rating.map((r) => r.unique)) : undefined,
        stat: trials ? 0 : avg(rating.map((r) => r.stat)),
        skill_value: trials ? 0 : avg(rating.map((r) => r.skills)),
        spent: trials?.detail.mean_sp_spent ?? avg(rating.map((r) => r.spent)),
        gross_sp: avg(rows.map((r) => r.final[5])),
        unknown_skills: [...new Set(rating.flatMap((r) => r.omitted))],
      });
      sims.sort((a, b) => b.mean - a.mean);
    } catch (e) {
      failures.push({ ids: d.map(code), reason: String(e) });
    }
  }
  const first = q.sorted().filter((v) => possible(v.deck));
  const seeds: Deck[] = [
    ...first
      .filter((v, i) => !i || shape(v.deck) !== shape(first[0].deck))
      .slice(0, 2)
      .map((v) => v.deck),
  ];
  const seenTypes = new Set<string>();
  for (const v of first) {
    const t = v.deck.find((c) => c.rental)?.type;
    if (t && !seenTypes.has(t)) {
      seenTypes.add(t);
      seeds.push(v.deck);
    }
  }
  // Put comparisons on a common legal background. Prefer a supported scenario
  // outing when available so no card gets credit for a different fourth partner.
  const counterfactuals: Deck[] = [];
  if (q.matched.length) {
    const pairs = q.matched.map((d) => d.slice(0, 2));
    const typesToMatch = new Set(pairs.map((p) => p[0].type));
    for (const type of typesToMatch) {
      const group = pairs.filter((p) => p[0].type === type);
      const choices = [...first.filter((v) => v.deck.some((c) => c.type === "Pal")), ...first];
      const common = choices
        .map((v) => v.deck.filter((c) => c.type !== type || c.rental))
        .find(
          (rest) =>
            rest.length === 4 &&
            group.every(
              (pair) =>
                pair.every((c) => compatible(rest, c)) &&
                (x.constraints?.fixed_ids ?? []).every((id) => [...rest, ...pair].some((c) => c.id === id)),
            ),
        );
      if (common) for (const pair of group) counterfactuals.push([...pair, ...common]);
      else counterfactuals.push(...q.matched.filter((d) => d[0].type === type && possible(d)));
    }
  }
  seeds.unshift(...counterfactuals.slice(0, Math.max(3, Math.floor(x.simulation_budget / 2))));
  const budget = supported ? x.simulation_budget : 0;
  // Bound foreground calls even on small hosts. Never start a partial deck.
  const deadline = Date.now() + 42000;
  while (tried.size < budget && failures.length < 4 && Date.now() < deadline) {
    const leader = sims[0]?.deck;
    if (leader) q.review(leader);
    const next = seeds.find((d) => !tried.has(key(d)));
    const challengers = q.sorted().filter((v) => possible(v.deck) && !tried.has(key(v.deck)));
    const overlap = (d: Deck) => (leader ? d.filter((c) => leader.includes(c)).length : 0);
    const challenger =
      leader && tried.size % 3 !== 0
        ? challengers.find((v) => overlap(v.deck) === (tried.size % 2 ? 5 : 4))
        : undefined;
    // Reconsider specialists in the simulated leader's actual surroundings.
    const specialist =
      leader &&
      challengers.find(
        (v) =>
          overlap(v.deck) === 5 &&
          v.deck.some(
            (c) =>
              !leader.includes(c) &&
              !c.rental &&
              leader.some((o) => !v.deck.includes(o) && o.type === c.type) &&
              (x.inspect_ids.includes(c.id) || c.combined > 0 || (c.distance > 0 && c.style > 0)),
          ),
      );
    const choice = (tried.size % 4 === 2 ? specialist : undefined) ?? challenger ?? challengers[0];
    const pick = next ?? choice?.deck;
    if (!pick) break;
    await simulate(pick, next ? "matched pair or distribution/rental comparison" : choice!.reason);
  }
  const ranked = q.sorted();
  const winners = sims.length ? sims.slice(0, 2).map((r) => r.deck) : ranked.slice(0, 2).map((r) => r.deck);
  const finalists = winners.map(q.review);
  const finalPool = q.sorted();
  const shapeCounts = new Map<string, number>();
  for (const v of finalPool) shapeCounts.set(shape(v.deck), (shapeCounts.get(shape(v.deck)) ?? 0) + 1);
  const comparisons = sims.flatMap((a, i) =>
    sims.slice(i + 1).flatMap((b, j) => {
      const removed = b.deck.filter((c) => !a.deck.includes(c));
      if (removed.length !== 1) return [];
      return [
        {
          better_rank: i + 1,
          reference_rank: i + j + 2,
          removed: removed.map(code),
          added: a.deck.filter((c) => !b.deck.includes(c)).map(code),
          delta: rounded(a.mean - b.mean),
          delta_se: rounded(Math.hypot(a.se, b.se)),
        },
      ];
    }),
  );
  const simulated = sims.map(({ deck, mean, se, reason, stat, skill_value, ...r }, i) => {
    const reference =
      sims.find((o) => o.deck !== deck && deck.filter((c) => o.deck.includes(c)).length === 5) ?? sims[0];
    return {
      ...r,
      reason,
      cards: deck.map(code),
      mean: rounded(mean),
      se: rounded(se),
      rank: i + 1,
      ...(x.objective === "team_trials" ? {} : { stat: rounded(stat), skill_value: rounded(skill_value) }),
      reference_rank: sims.indexOf(reference) + 1,
      delta: rounded(mean - reference.mean),
      delta_se: deck === reference.deck ? 0 : rounded(Math.hypot(se, reference.se)),
      removed: reference.deck.filter((c) => !deck.includes(c)).map(code),
      added: deck.filter((c) => !reference.deck.includes(c)).map(code),
    };
  });
  return {
    setup,
    coverage: s.coverage,
    uncertainties: Object.fromEntries(
      s.cards.filter((c) => c.unknown.length).map((c) => [code(c), c.unknown]),
    ),
    progression: s.progression,
    rankings: q.rankings,
    inspected: q.inspected,
    matched_pairs: q.matched_pairs,
    distributions: [...shapeCounts].map(([types, combinations]) => ({ types, combinations })),
    finalists,
    simulated,
    comparisons,
    failures,
    search: {
      reviewed_decks: q.checked.size,
      analytical_decks: finalPool.length,
      unsupported_outing_decks: finalPool.filter((r) => !possible(r.deck)).length,
      remaining: finalPool.filter((r) => possible(r.deck) && !tried.has(key(r.deck))).length,
      stop: !s.coverage.complete
        ? "incomplete screening"
        : !supported
          ? "analytical only, career engine unavailable"
          : !budget
            ? "audit only"
            : failures.length >= 4
              ? "simulation failures"
              : tried.size >= budget
                ? "deck budget reached"
                : Date.now() >= deadline
                  ? "foreground time budget reached"
                  : "no remaining generated challenger",
      comprehensive_optimization: false,
    },
    limitations: [
      "O owned, R rental. Ranked entries are [ID, heuristic score]. Pal means Friend. All legal copies return for slot comparisons. Analytical and simulated scores have different units.",
      "Catalog effects, saved stages and skill prices are inputs. Estimated bond uptime, training attendance, hint access, 82% chain continuation, average branches, opportunity cost, saturation and synergy are uncalibrated. Unknown effects remain gaps, not measured zeros.",
      "Native targeted careers require JP scenario 15 and a supported outing script or no outing. Independent samples, selection bias and model uncertainty. Confirm close choices on fresh careers.",
      x.objective === "rating"
        ? "Estimated rating subtotal. Community stat curve, known native and earned offers, aptitude estimates and conditional evolution checks. Unobserved skill access remains unknown."
        : x.objective === "team_trials"
          ? "JP simulated personal Team Trials points use existing activation and purchase model. Analytical rankings approximate access."
          : race
            ? "Estimated field beaten against synthetic opponents. See race assumptions."
            : "Distance-weighted capped stats and affordable compatible skill coverage proxy, not a race win probability.",
    ],
  };
}
