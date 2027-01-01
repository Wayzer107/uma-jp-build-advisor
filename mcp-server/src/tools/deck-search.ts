import { types, axes, type Card, type Axis, type Screening } from "./screen.js";
import { statValue } from "./valuation.js";
export type Deck = Card[];
export const key = (d: Deck) =>
  d
    .map((c) => c.id + "/" + c.lb)
    .sort()
    .join(",");
export const code = (c: Card) => c.id + (c.rental ? "R" : "O");
const identity = (d: Deck) => d.map(code).sort().join(",");
export const shape = (d: Deck) =>
  d
    .map((c) => c.type)
    .sort()
    .join("/");
const rank = (cards: Deck, axis: Axis) =>
  [...cards].sort((a, b) => b[axis] - a[axis] || b.objective - a.objective);
export function compatible(d: Deck, c: Card) {
  return !d.some((o) => o.id === c.id || o.chars.some((n) => n && c.chars.includes(n)));
}
export const rounded = (v: number) => Math.round(v * 100) / 100;
export function search(s: Screening, reviewOnly = false) {
  const { cards, setup: x } = s;
  const rentals = x.constraints?.rental_count ?? 1,
    fixed = x.constraints?.fixed_ids ?? [];
  const retained = new Map<Card, string[]>(),
    rankings: Record<string, any> = {};
  for (const t of types) {
    const row = (rankings[t] = {} as Record<string, any>);
    for (const pool of ["owned", "rental", "lower_lb"]) {
      const subset = cards.filter(
        (c) =>
          c.type === t &&
          (pool === "rental" ? c.rental : !c.rental && (pool === "owned" || Number(c.lb) < 4)),
      );
      row[pool] = Object.fromEntries(
        axes.map((a) => {
          const top = rank(subset, a)
            .filter((c) => c[a] > 0)
            .slice(0, 4);
          for (const c of top) retained.set(c, [...(retained.get(c) ?? []), pool + " " + a]);
          return [a, top.map((c) => [c.id, rounded(c[a])])];
        }),
      );
    }
  }
  const pool = [...retained.keys()];
  const inspected = cards
    .filter((c) => x.inspect_ids.includes(c.id))
    .map((c) => ({
      ...c,
      retained_for: retained.get(c) ?? ["outside top four per axis, still eligible for all substitutions"],
    }));
  const valid = (d: Deck) =>
    d.length === 6 &&
    d.filter((c) => c.rental).length === rentals &&
    fixed.every((id) => d.some((c) => c.id === id)) &&
    d.every((c, i) => compatible(d.slice(0, i), c));
  const base = types
    .slice(0, 5)
    .map(
      (t, i) =>
        (s.caps[i] ?? 1500) * 0.62 +
        x.factors.filter((f) => f.stat === t.toLowerCase()).reduce((a, v) => a + v.stars * 7, 0),
    );
  function value(d: Deck) {
    const counts = types.map((t) => d.filter((c) => c.type === t).length),
      kinds = counts.filter(Boolean).length;
    const unique = new Set<number>();
    let redundancy = 0,
      score = 0;
    const projection = base.slice();
    for (const c of d) {
      for (const g of c.groups) {
        if (unique.has(g)) redundancy++;
        unique.add(g);
      }
      const boost = c.diversity.reduce((a, [n, v]) => a + (kinds >= n ? v : 0), 0);
      for (let i = 0; i < 5; i++)
        projection[i] += c.stats[i] * (1 + boost / 100) + c.composition * Math.min(counts[i], 2) * 9;
      score +=
        c.efficiency * (x.objective === "team_trials" ? 2 : x.objective === "rating" ? 1.5 : 1) +
        c.complement * (x.objective === "competitive" ? 9 : 4) +
        c.composition * Math.min(2, counts[5] + counts[6]) * 19;
    }
    return (
      score -
      redundancy * 5 +
      projection.reduce((a, v, i) => {
        const n = Math.min(v, s.caps[i] ?? Infinity);
        return (
          a +
          (x.objective === "rating" ? (statValue(n) - statValue(base[i])) / 10 : (n - base[i]) * s.weights[i])
        );
      }, 0)
    );
  }
  const decks = new Map<string, { deck: Deck; score: number; reason: string }>();
  function save(deck: Deck, reason: string) {
    if (!valid(deck)) return;
    const k = identity(deck);
    if (!decks.has(k)) decks.set(k, { deck, score: value(deck), reason });
    return decks.get(k);
  }
  const ordered = rank(pool, "objective");
  function complete(seed: Deck, axis: Axis = "objective", ban: Deck = []) {
    const d = seed.slice();
    function insert(c: Card) {
      if (
        !compatible(d, c) ||
        !compatible(ban, c) ||
        (c.rental && d.some((o) => o.rental)) ||
        (d.filter((o) => !o.rental).length >= 6 - rentals && !c.rental)
      )
        return false;
      d.push(c);
      return true;
    }
    for (const id of fixed)
      if (!d.some((c) => c.id === id) && !cards.filter((c) => c.id === id).some(insert)) return [];
    const remaining = ordered.filter((c) => !d.includes(c));
    while (d.length < 6) {
      let pick: Card | undefined,
        best = -Infinity;
      for (const c of remaining) {
        if (!insert(c)) continue;
        const merit =
          c.objective +
          0.25 * c[axis] +
          (axis === "distance" || axis === "style" || axis === "combined" ? c[axis] * 26 : 0) -
          d.slice(0, -1).filter((o) => o.type === c.type).length * 100 -
          c.groups.filter((g) => d.slice(0, -1).some((o) => o.groups.includes(g))).length * 4;
        d.pop();
        if (merit > best) {
          best = merit;
          pick = c;
        }
      }
      if (!pick) break;
      d.push(pick);
    }
    return d;
  }
  const matched_pairs: { type: string; ids: string[]; surrounding: string[]; score: number }[] = [];
  const matched: Deck[] = [];
  const automatic: { decks: Deck[]; specialization: number }[] = [];
  if (s.coverage.complete && !reviewOnly) {
    for (const c of ordered) save(complete([c]), "type or specialist seed " + code(c));
    for (const axis of axes) save(complete([], axis), axis);
    for (const t of types) {
      const owned = rank(
        cards.filter((c) => !c.rental && c.type === t),
        "objective",
      );
      const requested = owned.filter((c) => x.inspect_ids.includes(c.id));
      const trio = [
        ...new Set([
          ...requested,
          ...rank(owned, "combined").slice(0, 1),
          ...rank(owned, "style").slice(0, 1),
          ...owned.slice(0, 4),
          ...rank(owned, "training").slice(0, 1),
        ]),
      ].slice(0, 5);
      if (trio.length < 3) continue;
      const probes: Deck[] = [];
      const surround = complete(trio.slice(0, 2), "objective", trio.slice(2)).slice(2);
      for (let i = 0; i < trio.length; i++)
        for (let j = 0; j < i; j++) {
          const pair = [trio[i], trio[j]],
            d = [...pair, ...surround];
          const v = save(d, "matched " + t + " pair");
          if (v) {
            matched_pairs.push({
              type: t,
              ids: pair.map((c) => c.id),
              surrounding: surround.map(code),
              score: rounded(v.score),
            });
            if (pair.every((c) => requested.includes(c))) matched.push(d);
            if (i < 3) probes.push(d);
          }
        }
      if (probes.length === 3 && !["Pal", "Group"].includes(t))
        automatic.push({
          decks: probes,
          specialization: trio.slice(0, 3).reduce((a, c) => a + c.combined * 2 + c.style + c.distance, 0),
        });
    }
    // A matched triplet supplies three independent contrasts without any agent IDs.
    // Allocate the first block to the strongest specialist group in the target.
    const groups = automatic.sort((a, b) => b.specialization - a.specialization);
    const blocks = Math.max(1, Math.floor(x.simulation_budget / 8));
    for (const group of groups.slice(0, blocks)) {
      if (matched.length >= 3 * blocks) break;
      if (!matched.some((d) => d[0].type === group.decks[0][0].type)) matched.push(...group.decks);
    }
  }
  const sorted = () => [...decks.values()].sort((a, b) => b.score - a.score);
  const initial = sorted();
  const shortlist = initial.filter((d, i) => !i || shape(d.deck) !== shape(initial[0].deck)).slice(0, 2);
  if (shortlist.length === 1 && initial[1]) shortlist.push(initial[1]);
  const checked = new Map<string, ReturnType<typeof refine>>();
  function refine(d: Deck) {
    const baseline = value(d),
      top: Deck[] = [];
    const slots = d.map((old, i) => {
      const rest = d.filter((_, k) => k !== i);
      const alternatives = cards
        .filter(
          (c) =>
            c !== old &&
            c.rental === old.rental &&
            compatible(rest, c) &&
            (!fixed.includes(old.id) || old.id === c.id),
        )
        .map((c) => ({ c, delta: value([...rest, c]) - baseline }))
        .sort((a, b) => b.delta - a.delta);
      top.push([
        ...new Set([
          ...alternatives.slice(0, 3).map((v) => v.c),
          ...axes
            .map(
              (a) =>
                rank(
                  alternatives.map((v) => v.c),
                  a,
                )[0],
            )
            .filter(Boolean),
        ]),
      ]);
      for (const { c } of alternatives) save([...rest, c], "single " + code(old) + " to " + code(c));
      return {
        slot: code(old),
        tested: alternatives.length,
        best: alternatives.slice(0, 3).map((v) => [code(v.c), rounded(v.delta)]),
        inspected: alternatives
          .filter((v) => x.inspect_ids.includes(v.c.id))
          .map((v) => [code(v.c), rounded(v.delta)]),
      };
    });
    let pairs = 0;
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < i; j++) {
        const rest = d.filter((_, k) => i !== k && j !== k);
        const tryPair = (a: Card, b: Card) => {
          if (save([...rest, a, b], "pair " + code(d[i]) + " + " + code(d[j]))) pairs++;
        };
        for (const a of top[i]) for (const b of top[j]) tryPair(a, b);
        if (d[i].rental !== d[j].rental) {
          const own = d[i].rental ? j : i;
          const options = [
            ...new Set([
              ...top[own],
              d[own],
              ...cards.filter((c) => !c.rental && c.id === d[d[i].rental ? i : j].id),
            ]),
          ];
          for (const c of cards)
            if (c.rental && compatible(rest, c)) {
              const replacement = options.find((o) => compatible([...rest, c], o));
              if (replacement) tryPair(c, replacement);
            }
        }
      }
    return { cards: d.map(code), score: rounded(baseline), slots, pairs };
  }
  function review(d: Deck) {
    if (!checked.has(identity(d))) checked.set(identity(d), refine(d));
    return checked.get(identity(d))!;
  }
  for (const row of shortlist) review(row.deck);
  for (let i = 0; i < 3; i++) {
    const leader = sorted()[0];
    if (!leader || checked.has(identity(leader.deck))) break;
    review(leader.deck);
  }
  return { sorted, review, checked, initial, matched, rankings, inspected, matched_pairs };
}
