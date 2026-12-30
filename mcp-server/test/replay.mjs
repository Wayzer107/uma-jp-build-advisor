// Use the same synthetic tool responses as the browser checks. Each damaged
// delivery starts as a real presentation, so a failed parse alone cannot pass.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "esbuild";

const dir = process.env.WIDGET_CASES_DIR;
assert.ok(dir, "Set WIDGET_CASES_DIR to the synthetic workflow fixture directory.");
const fixture = async name => JSON.parse(await readFile(join(dir, name + ".json"), "utf8"));
const [first, second, restoreFirst, restoreSecond] = await Promise.all(
  ["first", "second", "restore-first", "restore-second"].map(fixture),
);
const work = await mkdtemp(join(tmpdir(), "advisor-replay-"));
after(() => rm(work, { recursive: true, force: true }));
const outfile = join(work, "replay.mjs");
await build({ entryPoints: ["src/apps/build-view/replay.ts"], bundle: true, outfile, format: "esm" });
const { receive, combineDelivery } = await import(pathToFileURL(outfile));
globalThis.window = { setTimeout, clearTimeout };

const membership = result => result.structuredContent.builds[0].trainee.lineup;
const ids = [...first._meta.lineup_ids, ...second._meta.lineup_ids];
function checkFull(result) {
  assert.deepEqual(result?.builds.map(b => b.trainee.id), ids);
  assert.deepEqual(result.builds.map(b => 1 + (b.variants?.length ?? 0)), [4, 4, 4, 4, 4, 4]);
  assert.equal(result.reportRef?.report_id, second._meta.report_ref.report_id);
}
function bridge(reply) {
  const calls = [];
  return { calls, async callServerTool(request) {
    calls.push(request);
    if (!reply) throw Error("Host blocked replay");
    return reply;
  } };
}
const request = ({ id, server }) => ({ name: "build.restore_lineup", arguments: { id, server } });

test("conflicting receipt, membership or report references never request a different snapshot", async () => {
  const host = bridge();
  for (const change of [
    link => { link.current.id = link.earlier.id; },
    link => { link.earlier.server = "global"; },
    link => { link.current.count--; },
    link => { link.report_id = first._meta.report_ref.report_id; },
  ]) {
    const delivery = structuredClone(second);
    change(membership(delivery));
    assert.equal(await receive(host, delivery, null), null);
  }
  assert.deepEqual(host.calls, []);
});

test("an invalid inline group cannot be displayed as a complete team", async () => {
  const original = gunzipSync(Buffer.from(membership(second).previous_gzip, "base64"));
  const host = bridge();
  const delivery = { content: [], structuredContent: structuredClone(second.structuredContent) };
  checkFull(await receive(host, delivery, null));
  for (const [reason, change] of Object.entries({
    unrelated: packed => { packed.current.id = packed.earlier.id; },
    truncated: packed => { packed.builds.pop(); },
    crossServer: packed => { packed.builds[0].server = "global"; },
    repeated: packed => { packed.builds[0].trainee.id = second._meta.lineup_ids[0]; },
    incompleteDeck: packed => { packed.builds[0].deck.pop(); },
    // Unknown keys are normally ignored by the parser. Only the inflate limit
    // should distinguish this otherwise valid group from the original one.
    oversized: packed => { packed.padding = "x".repeat(1024 * 1024); },
  })) {
    const packed = JSON.parse(original);
    change(packed);
    membership(delivery).previous_gzip = gzipSync(JSON.stringify(packed)).toString("base64");
    assert.equal(await receive(host, delivery, null), null, reason);
  }
  for (const call of host.calls) assert.deepEqual(call, request(first._meta.lineup_ref));
});

test("a corrupt copy falls back to metadata, then only to the exact earlier snapshot", async () => {
  const damaged = structuredClone(second);
  membership(damaged).previous_gzip = "not gzip";
  const host = bridge(restoreFirst);
  checkFull(await receive(host, damaged, null));
  assert.deepEqual(host.calls, []);
  delete damaged._meta.previous_gzip;
  checkFull(await receive(host, damaged, null));
  assert.deepEqual(host.calls, [request(first._meta.lineup_ref)]);
  assert.equal(await receive(bridge(restoreSecond), damaged, null), null);
});

test("a short echo cannot replace the complete roster or drop alternate decks", async () => {
  const host = bridge();
  const partial = structuredClone(second);
  partial.structuredContent.builds.length = 1;
  const complete = await receive(host, combineDelivery(second, partial), null);
  checkFull(complete);
  assert.equal(await receive(host, first, complete), complete);
  const fewer = structuredClone(second);
  fewer.structuredContent.builds[0].variants.pop();
  // The host can echo all six names but drop a deck while the first
  // delivery is still decompressing, before there is a mounted result.
  checkFull(await receive(host, combineDelivery(second, fewer), null));
  checkFull(await receive(host, combineDelivery(fewer, second), null));
  assert.equal(await receive(host, fewer, complete), complete);
  assert.deepEqual(host.calls, []);
});

test("a mounted presentation rejects different links or members under the same ID", async t => {
  const saved = [];
  window.openai = { setWidgetState(state) { this.widgetState = state; saved.push(state); } };
  t.after(() => { delete window.openai; });
  const host = bridge();
  const complete = await receive(host, second, null);
  checkFull(complete);
  for (const [reason, change] of Object.entries({
    earlier: (link) => { link.earlier.id = first._meta.report_ref.report_id; },
    report: (link) => { link.report_id = first._meta.report_ref.report_id; },
    replacement: (_, rows) => { rows[1].trainee.id = "999999"; },
    reordered: (_, rows) => { [rows[1], rows[2]] = [rows[2], rows[1]]; },
  })) {
    const stale = { content: [], structuredContent: structuredClone(second.structuredContent) };
    delete membership(stale).previous_gzip;
    change(membership(stale), stale.structuredContent.builds);
    const displayed = await receive(host, stale, complete);
    assert.ok(displayed === complete, "Conflicting echo replaced the mounted result: " + reason);
    assert.equal(saved.length, 1, "Conflicting echo rewrote saved references: " + reason);
  }
});

test("a slow restore cannot overwrite the newer widget's saved references", async t => {
  const saved = [];
  window.openai = { setWidgetState(state) { saved.push(state); } };
  t.after(() => { delete window.openai; });
  const pending = Promise.withResolvers();
  const host = bridge(pending.promise);
  const old = receive(host, { content: first.content }, null);
  assert.deepEqual(host.calls, [request(first._meta.lineup_ref)]);
  checkFull(await receive(host, second, null));
  pending.resolve(restoreFirst);
  await old;
  assert.deepEqual(saved.map(s => s.umaLineup), [second._meta.lineup_ref]);
  assert.deepEqual(saved[0].umaEarlierLineup, first._meta.lineup_ref);
});
