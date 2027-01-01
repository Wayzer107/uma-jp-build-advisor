import assert from "node:assert/strict";
export function validate(rows) {
  const decks = new Set(),
    people = new Map(),
    seeds = new Set(),
    cards = new Set(),
    shapes = new Set(),
    copies = new Set();
  const counts = {};
  for (const r of rows) {
    assert(["fit", "test"].includes(r.fold) && Number.isInteger(r.outfit), "invalid split");
    assert(
      r.lbs.every((n) => Number.isInteger(n) && n >= 0 && n <= 4),
      "invalid stage",
    );
    const key = r.ids.slice().sort().join();
    assert(!decks.has(key), "duplicate deck");
    decks.add(key);
    const person = Math.floor(r.outfit / 100);
    assert(!people.has(person) || people.get(person) === r.fold, "character split leakage");
    people.set(person, r.fold);
    assert(r.ids.length === 6 && new Set(r.ids).size === 6 && r.types.length === 6 && r.lbs.length === 6);
    assert(r.outputs.length === 6 && r.outputs.every((n) => Number.isFinite(n) && n >= 0));
    assert(Number.isInteger(r.runs) && r.runs >= 10 && Number.isInteger(r.seed));
    for (let k = r.seed; k < r.seed + r.runs; k++) {
      assert(!seeds.has(k), "duplicate career seed");
      seeds.add(k);
    }
    shapes.add(r.types.slice().sort().join("/"));
    r.ids.forEach((v, i) => {
      cards.add(v);
      copies.add(v + "/" + r.lbs[i]);
    });
    const c = (counts[r.fold] ??= {
      decks: 0,
      careers: 0,
      contexts: {},
      types: {},
      stages: {},
      policies: {},
    });
    c.decks++;
    c.careers += r.runs;
    for (const [k, values] of [
      ["contexts", [[r.distance, r.style, r.surface].join("/")]],
      ["types", r.types],
      ["stages", r.lbs],
      ["policies", [r.policy]],
    ])
      for (const v of values) c[k][v] = (c[k][v] ?? 0) + 1;
  }
  assert(
    decks.size >= 10000 &&
      seeds.size >= 100000 &&
      people.size >= 64 &&
      cards.size >= 317 &&
      copies.size === cards.size * 5 &&
      shapes.size >= 300,
    "insufficient coverage",
  );
  for (const fold of ["fit", "test"]) {
    const c = counts[fold];
    assert(
      c &&
        c.decks > 2000 &&
        Object.values(c.contexts).every((n) => n >= 100) &&
        Object.keys(c.policies).length === 7 &&
        Object.keys(c.contexts).length === 32 &&
        Object.keys(c.types).length === 7 &&
        Object.keys(c.stages).length === 5,
      "insufficient split coverage",
    );
  }
  return {
    decks: decks.size,
    careers: seeds.size,
    characters: people.size,
    cards: cards.size,
    copies: copies.size,
    shapes: shapes.size,
    counts,
  };
}
