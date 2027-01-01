import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { train, fitModel, evaluate } from "./train.mjs";
const { rows, source } = JSON.parse(gunzipSync(readFileSync("calibration/corpus.json.gz")));
const { model, ...evidence } = train(rows, source);
const baseline = fitModel(rows, true);
const coverage = {},
  validation = {};
for (const fold of ["fit", "test"]) {
  const stages = new Map();
  for (const r of rows.filter((r) => r.fold === fold)) {
    r.ids.forEach((v, i) => {
      const key = v + "/" + r.lbs[i];
      stages.set(key, 1 + (stages.get(key) ?? 0));
    });
  }
  const freq = [...stages.values()].sort((a, b) => a - b);
  coverage[fold] = {
    observed_stages: freq.length,
    min_decks: freq[0],
    median_decks: freq[Math.floor(freq.length / 2)],
    max_decks: freq.at(-1),
  };
}
for (const field of ["distance", "surface", "style", "policy", "context"]) {
  const groups = new Map();
  for (const r of rows.filter((r) => r.fold === "test")) {
    const key = field === "context" ? [r.distance, r.style, r.surface].join("/") : r[field];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  validation[field] = Object.fromEntries(
    [...groups].map(([key, group]) => [
      key,
      { decks: group.length, errors: evaluate(group, model, baseline) },
    ]),
  );
}
console.log(JSON.stringify({ ...evidence, coverage, validation }, null, 2));
