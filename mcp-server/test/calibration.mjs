import test from "node:test";
import assert from "node:assert/strict";
import { validate } from "../calibration/validate.mjs";
test("rejects leakage, duplicates and inadequate coverage", () => {
  const a = {
    outfit: 100101,
    fold: "fit",
    ids: [1, 2, 3, 4, 5, 6],
    lbs: [1, 2, 3, 4, 4, 4],
    types: Array(6).fill("Speed"),
    outputs: [1, 2, 3, 4, 5, 6],
    seed: 123,
    runs: 12,
  };
  assert.throws(
    () => validate([a, { ...a, ids: a.ids.toReversed(), fold: "test", outfit: 100201, seed: 135 }]),
    /duplicate deck/,
  );
  assert.throws(
    () => validate([a, { ...a, ids: [1, 2, 3, 4, 5, 7], fold: "test", outfit: 100102, seed: 135 }]),
    /character split/,
  );
  assert.throws(() => validate([a]), /coverage/);
});
import { fitModel, evaluate } from "../calibration/train.mjs";
test("unseen people cannot affect fitted weights or baseline", () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({
    ids: [10 + (i % 2), 20, 30, 40, 50, 100 + i],
    lbs: [4, 3, 2, 1, 0, 4],
    types: ["Speed", "Guts", "Wit", "Power", "Speed", "Pal"],
    policy: "rating",
    outputs: Array(6).fill(i % 2 ? 100 : 10),
    fold: i < 80 ? "fit" : "test",
  }));
  const model = fitModel(rows);
  const report = evaluate(rows, model);
  assert.ok(report.every((m) => m.rmse < m.baseline_rmse));
  rows.at(-1).outputs.fill(100000);
  assert.deepEqual(fitModel(rows), model);
});
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { train } from "../calibration/train.mjs";
test("shipped model is reproducible and stale or foreign sources fall back", async () => {
  const { rows, source } = JSON.parse(gunzipSync(readFileSync("calibration/corpus.json.gz")));
  const bundle = await build({
    entryPoints: ["src/tools/corpus.ts"],
    write: false,
    bundle: true,
    platform: "node",
    format: "esm",
  });
  const { corpusFor, corpusEvidence, corpusModel } = await import(
    "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
  const { model, ...evidence } = train(rows, source);
  assert.deepEqual(evidence, corpusEvidence);
  assert.deepEqual(model, corpusModel);
  const setup = { server: "ja", scenario_id: "15", objective: "rating" };
  const scan = { setup, modelSource: source };
  assert.equal(corpusFor(scan, () => true).active, true);
  assert.equal(corpusFor(scan, () => false).active, false);
  assert.equal(corpusFor({ ...scan, setup: { ...setup, server: "global" } }, () => true).active, false);
  assert.equal(corpusFor({ ...scan, modelSource: { ...source, events: "old" } }, () => true).active, false);
  assert.equal(corpusFor({ ...scan, modelSource: { ...source, master: "old" } }, () => true).active, false);
});
