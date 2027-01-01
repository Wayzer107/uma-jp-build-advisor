import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const out = await build({
  entryPoints: ["src/tools/adaptive.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { statistics, advanceField, calibrate, selectSeeds, verifyWinner } = await import(
  "data:text/javascript;base64," + Buffer.from(out.outputFiles[0].contents).toString("base64")
);
test("tail objectives and uncertainty are distinct from averages", () => {
  const a = Array.from({ length: 100 }, (_, i) => i);
  assert.equal(statistics(a, "rating").estimate, 49.5);
  assert.equal(statistics(a, "rating_p90").estimate, 89);
  assert.equal(statistics(a, "rating_p95").estimate, 94);
  assert.ok(statistics(a, "rating_p95").se > 0);
  const field = [
    [10, 10],
    [9, 9],
    [0, 16],
  ].map((scores, i) => ({ scores, id: i }));
  assert.deepEqual(
    advanceField(field, 2, "rating").map((x) => x.id),
    [0, 2],
  );
});
test("calibration learns from measured careers with held-out residuals", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    features: [i, i % 3],
    scores: [i * 2 + 10, i * 2 + 12],
  }));
  const model = calibrate(rows);
  assert.ok(model.rmse < 3);
  assert.ok(model.predict([25, 1]) > model.predict([2, 1]));
  assert.equal(calibrate(rows.slice(0, 3)), undefined);
});
test("receipt binds exact copies, rental, profile and context", () => {
  const winner = { fingerprint: "a", cards: ["1O/4", "2R/3"] };
  verifyWinner(winner, "a", ["2R/3", "1O/4"]);
  for (const [key, cards] of [
    ["b", winner.cards],
    ["a", ["1R/4", "2O/3"]],
    ["a", ["1O/4", "2R/4"]],
  ])
    assert.throws(() => verifyWinner(winner, key, cards));
});
test("local fit keeps repeat family variants of the same deck in one validation fold", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    cards: [String(i % 15) + "O", "8R"],
    features: [i % 15],
    scores: [i % 15, (i % 15) + 1],
  }));
  const result = calibrate(rows);
  assert.equal(result.distinct_decks, 15);
  assert.equal(result.held_out, 6);
  assert.equal(calibrate(rows.map((r) => ({ ...r, cards: ["8R", "3O"] }))), undefined);
});
