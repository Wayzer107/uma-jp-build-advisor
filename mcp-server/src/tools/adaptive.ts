import type { Deck } from "./deck-search.js";
const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
export function statistics(scores: number[], metric: string) {
  if (scores.length < 2 || !scores.every(Number.isFinite)) throw Error("Insufficient independent samples");
  const n = scores.length,
    m = mean(scores),
    p = metric === "rating_p90" ? 0.9 : metric === "rating_p95" ? 0.95 : 0;
  const sorted = scores.slice().sort((a, b) => a - b);
  const quantile = (q: number) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(n * q) - 1))];
  // Approximate order-statistic interval. Short pilot tails cannot resolve rare outcomes.
  const w = 1.96 * Math.sqrt((p * (1 - p)) / n);
  const se = Math.sqrt(scores.reduce((s, v) => s + (v - m) ** 2, 0) / (n * (n - 1)));
  return {
    estimate: p ? quantile(p) : m,
    se: p ? Math.max(se, (quantile(p + w) - quantile(p - w)) / 3.92) : se,
    mean: m,
    n,
  };
}
export function advanceField<T extends { scores: number[] }>(field: T[], count: number, metric: string) {
  const rows = field
    .map((r) => ({ r, ...statistics(r.scores, metric) }))
    .sort((a, b) => b.estimate - a.estimate);
  const lead = rows.splice(0, Math.max(1, Math.floor(count / 2)));
  return lead
    .concat(rows.sort((a, b) => b.estimate + 1.96 * b.se - a.estimate - 1.96 * a.se))
    .slice(0, count)
    .map((x) => x.r);
}
export function features(d: Deck, score: number) {
  const groups = d.flatMap((c) => c.groups);
  return [
    score,
    ...["Speed", "Stamina", "Power", "Guts", "Wit", "Pal", "Group"].map(
      (t) => d.filter((c) => c.type === t).length,
    ),
    ...["training", "combined", "efficiency", "complement", "sp", "attendance"].map((k) =>
      d.reduce((a, c) => a + Number(c[k as keyof typeof c]), 0),
    ),
    new Set(groups).size,
    groups.length - new Set(groups).size,
  ];
}
// Standardized ridge regression by coordinate descent. Fit anew per setup and objective.
export function calibrate(
  rows: { cards?: string[]; features: number[]; scores: number[] }[],
  metric = "rating",
) {
  if (rows.length < 12) return;
  // Group by unordered IDs, ignoring the rental label and lineage, before splitting.
  const keys = rows.map(
    (r, i) =>
      r.cards
        ?.map((c) => c.replace(/[OR]$/, ""))
        .sort()
        .join(",") ?? String(i),
  );
  const distinct = [...new Set(keys)].sort();
  if (distinct.length < 12) return;
  const validation = new Set(distinct.filter((_, i) => i % 5 === 0));
  const data = rows.map((r, i) => ({
    x: r.features,
    y: statistics(r.scores, metric).estimate,
    test: validation.has(keys[i]),
  }));
  function fit(train: typeof data) {
    const y = mean(train.map((r) => r.y)),
      mu = train[0].x.map((_, j) => mean(train.map((r) => r.x[j])));
    const sd = mu.map((u, j) => Math.sqrt(mean(train.map((r) => (r.x[j] - u) ** 2))) || 1);
    const z = (x: number[]) => x.map((v, j) => (v - mu[j]) / sd[j]);
    const xs = train.map((r) => z(r.x)),
      res = train.map((r) => r.y - y),
      beta = mu.map(() => 0);
    for (let pass = 0; pass < 40; pass++)
      for (let j = 0; j < beta.length; j++) {
        let numerator = 0,
          denominator = 2;
        xs.forEach((r, i) => {
          numerator += r[j] * (res[i] + beta[j] * r[j]);
          denominator += r[j] ** 2;
        });
        const change = numerator / denominator - beta[j];
        beta[j] += change;
        xs.forEach((r, i) => (res[i] -= change * r[j]));
      }
    return (x: number[]) => z(x).reduce((s, v, j) => s + v * beta[j], y);
  }
  const validate = fit(data.filter((r) => !r.test)),
    held = data.filter((r) => r.test);
  return {
    predict: fit(data),
    rmse: Math.sqrt(mean(held.map((r) => (r.y - validate(r.x)) ** 2))),
    held_out: held.length,
    training_decks: data.length,
    distinct_decks: distinct.length,
  };
}
export function verifyWinner(
  winner: { fingerprint: string; cards: string[] },
  fingerprint: string,
  cards: string[],
) {
  if (
    winner.fingerprint !== fingerprint ||
    winner.cards.slice().sort().join() !== cards.slice().sort().join()
  )
    throw Error("Optimization evidence does not match the current setup, inventory or exact winning deck.");
}
