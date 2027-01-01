import { search, code, shape, type Deck, key } from "./deck-search.js";
import type { Screening } from "./screen.js";
import { corpusFor, prior } from "./corpus.js";
import { features, calibrate } from "./adaptive.js";
import { nativeOuting } from "./jp-events.js";

export type Seed = { cards: string[]; reason: string; features: number[]; shape: string };
export function resolveDeck(s: Screening, cards: string[]) {
  return cards.map((id) => {
    const c = s.cards.find((c) => code(c) === id);
    if (!c) throw Error("Stale support copy");
    return c;
  });
}
export function explore(
  s: Screening,
  count: number,
  history: (Seed & { scores: number[] })[] = [],
  metric = "rating",
) {
  const corpus = corpusFor(s);
  const q = search(s, !!history.length);
  for (const row of history.slice(0, 4)) q.review(resolveDeck(s, row.cards));
  const possible = (d: Deck) => d.every((c) => !["Pal", "Group"].includes(c.type) || nativeOuting(c.id));
  const pool = q.sorted().filter((r) => possible(r.deck)),
    seen = new Set(history.map((r) => key(resolveDeck(s, r.cards))));
  const model = calibrate(history, metric);
  const candidates = pool
    .filter((x) => !seen.has(key(x.deck)))
    .map((x) => {
      const f = features(x.deck, x.score);
      const projection = corpus.active ? prior(x.deck, s) : [];
      f.push(...projection);
      return {
        ...x,
        f,
        projectedTraining: projection.slice(0, 5).reduce((a, v, i) => a + s.weights[i] * v, 0),
        projectedSP: projection[5],
        prediction: model?.predict(f) ?? x.score,
        shape: shape(x.deck),
        training: f[8],
        efficiency: f[10],
        specialist: f[9],
      };
    });
  const selected: Seed[] = [];
  function add(x: (typeof candidates)[number] | undefined, reason?: string) {
    if (!x || selected.length >= count || seen.has(key(x.deck))) return;
    seen.add(key(x.deck));
    selected.push({ cards: x.deck.map(code), features: x.f, reason: reason ?? x.reason, shape: x.shape });
  }
  for (const pair of q.matched)
    add(
      candidates.find((x) => key(x.deck) === key(pair)),
      "controlled pair",
    );
  const ranked = candidates.slice().sort((a, b) => b.prediction - a.prediction);
  add(ranked[0]);
  // Reserve independent exploration lanes. Never prune the eligible pool by this model.
  if (corpus.active) {
    add(
      [...ranked].sort((a, b) => b.projectedTraining - a.projectedTraining)[0],
      "corpus training challenger",
    );
    add([...ranked].sort((a, b) => b.projectedSP - a.projectedSP)[0], "corpus gross SP challenger");
  }
  // Re-enter around a newly measured leader even when the previous beam
  // favored different supports. Preserve the other five exact copies.
  if (history.length) {
    const leader = resolveDeck(s, history[0].cards);
    const singles = ranked.filter((x) => x.deck.filter((c) => leader.includes(c)).length === 5);
    const partners = leader.filter((c) => !c.rental && leader.some((o) => o !== c && o.type === c.type));
    for (const old of partners) {
      const choices = singles.filter(
        (x) => !x.deck.includes(old) && x.deck.some((c) => !leader.includes(c) && c.type === old.type),
      );
      const challenger =
        choices.find((x) => x.deck.some((c) => !leader.includes(c) && s.setup.inspect_ids.includes(c.id))) ??
        choices.sort((a, b) => b.specialist - a.specialist)[0];
      add(challenger, "matched specialist replacing " + code(old));
    }
    for (const old of leader)
      add(
        singles.find((x) => !x.deck.includes(old)),
        "leader swap " + code(old),
      );
    add(
      ranked.find((x) => x.deck.filter((c) => leader.includes(c)).length === 4),
      "coordinated leader change",
    );
  }
  const strata = new Set<string>();
  for (const x of ranked) {
    const role = x.deck.find((c) => c.rental)?.type ?? "none";
    if (!strata.has(role)) {
      strata.add(role);
      add(x, "rental " + role);
    }
  }
  // Keep non-dominated training, hint and specialist alternatives independent of model fit.
  const front: typeof candidates = [];
  for (const x of ranked) {
    if (
      !front.some(
        (v) => v.training >= x.training && v.efficiency >= x.efficiency && v.specialist >= x.specialist,
      )
    )
      front.push(x);
  }
  const shapes = new Set<string>();
  const diverse = ranked.filter((x) => !shapes.has(x.shape) && shapes.add(x.shape));
  const distance = (x: (typeof candidates)[number]) =>
    history[0]?.cards.filter((id) => !x.deck.some((c) => code(c) === id)).length;
  const lanes = [
    ranked,
    front,
    diverse,
    candidates,
    ranked.filter((x) => distance(x) === 1),
    ranked.filter((x) => distance(x) === 2),
  ];
  for (let i = 0; i < ranked.length && selected.length < count; i++)
    for (const lane of lanes)
      add(lane[i], lane === front ? "Pareto specialist" : lane === diverse ? "distribution" : undefined);
  return {
    selected,
    analytical: q.sorted().length,
    unsupported: q.sorted().length - pool.length,
    calibration: model && {
      rmse: model.rmse,
      held_out: model.held_out,
      training_decks: model.training_decks,
      distinct_decks: model.distinct_decks,
    },
  };
}
