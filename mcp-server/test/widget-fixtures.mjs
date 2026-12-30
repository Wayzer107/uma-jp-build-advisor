import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const trainees = ["100101", "100201", "100301", "100401", "100801", "100901"];
const swaps = [["30242", "30308"], ["30289", "10140"], ["30315", "30285"]];

export async function saveCase(filename, data) {
  const dir = process.env.WIDGET_CASES_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, filename), typeof data === "string" ? data : JSON.stringify(data));
}

// A single purple WebP pixel, checked by the real asset reader. No game files
// or network access are needed for portrait, card and training-icon coverage.
export async function installTestArt(dir, ids) {
  const bytes = Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQpJaVtP+BiOh/AAA=", "base64");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const assets = {};
  function add(kind, id, variant) {
    const key = ["ja", kind, id, variant].join(":");
    assets[key] = { key, kind, catalog_id: id, variant, server: "ja", status: "available",
      relative_path: "pixel.webp", mime_type: "image/webp", bytes: bytes.length, width: 1, height: 1, sha256 };
  }
  for (const variant of ["portrait", "preview", "icon"])
    for (const id of [...trainees, "105302"]) add("trainee", id, variant);
  for (const variant of ["portrait", "preview"])
    for (const id of [...ids, ...swaps.map(x => x[1]), "10001", "10002"]) add("support_card", id, variant);
  for (const id of ["101", "102", "103", "105", "106"]) add("training_type", id, "icon");
  await mkdir(dir);
  await writeFile(join(dir, "pixel.webp"), bytes);
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ schema_version: 1, assets }));
}

function distribution(mean) {
  return { mean, p10: mean - 50, p50: mean, p90: mean + 50 };
}

// Distinct values expose dropped variants, inherited scores and stale selections.
function simulation(runner, plan) {
  const n = 10 * runner + plan;
  return {
    deck_label: "Runner " + (runner + 1) + " plan " + (plan + 1),
    runs_per_deck: 1500,
    estimated_finish: {
      speed: distribution(2100 + n), stamina: distribution(1200 + n), power: distribution(1600 + n),
      guts: distribution(1100 + n), wit: distribution(1550 + n), skill_points: distribution(9000 + n),
    },
    team_trials_points: distribution(28000 + n),
    race_target: { distance: "mile", surface: "turf", style: "pace" },
    activation_model: { source_set: "jp-v2", fallback_count: plan, version: "Synthetic JP model" },
  };
}

function checkRows(rows, start, compact = false) {
  assert.deepEqual(rows.map(b => b.trainee.id), trainees.slice(start, start + 3));
  for (const [i, row] of rows.entries()) {
    const plans = [row, ...row.variants];
    assert.equal(plans.length, 4);
    for (const [j, plan] of plans.entries()) {
      const expected = simulation(start + i, j);
      assert.deepEqual(plan.simulation.team_trials_points, expected.team_trials_points);
      assert.deepEqual(plan.simulation.estimated_finish, expected.estimated_finish);
      const model = plan.simulation.activation_model;
      assert.equal(model.fallback_count, j);
      if (compact) assert.equal(model.source_set, "jp-v2");
      else {
        // A 0.14.2 parser rejects an unfamiliar bibliography key on *any* plan.
        assert.equal(model.source_set, undefined);
        assert.equal(new Set(model.sources).size, 12);
        assert.ok(model.sources.every(link => link.startsWith("https://")));
      }
    }
  }
}

// Exercise the actual cached tool signature. It has no top-level fields for
// simulations, style overrides, grouping or links to an earlier presentation.
function cachedInput(rows, appendTo) {
  const { simulation, variants, user_requested_style, ...lead } = rows[0];
  return {
    ...lead, variants: variants.map(({ simulation, ...v }) => v),
    constraints: { preferences: [
      "append_to=" + appendTo, "user_requested_style=" + user_requested_style,
      "simulations=" + JSON.stringify([simulation, ...variants.map(v => v.simulation)]),
      "additional_builds=" + JSON.stringify(rows.slice(1)),
    ] },
  };
}

// Size the table against this catalog's actual response, so minor changes
// in support-card text don't move the case across the one-copy boundary.
function largeTable(response) {
  const { artwork, ...meta } = response._meta;
  const bytes = Buffer.byteLength(JSON.stringify({
    ...response, _meta: meta, content: response.content.filter(c => c.type !== "resource"),
  }));
  const room = 900 * 1024 - bytes + meta.previous_gzip.length / 2;
  const columns = Array.from({ length: 10 }, (_, i) => "Column " + (i + 1));
  // Each repeated character takes three bytes in UTF-8. Leave space for
  // quotes and delimiters around each of the 1,200 table cells.
  const cell = "例".repeat(Math.floor(room / (120 * columns.length * 3)) - 1);
  return { title: "Synthetic evidence", columns, rows: Array.from({ length: 120 }, () => columns.map(() => cell)) };
}

export async function linkedCases(ok, base) {
  const { server, unsimulated_reason, scenario, evidence_checked_at, ...plan } = base;
  const rows = trainees.map((id, i) => ({
    ...plan, trainee: { id, reason: "Synthetic finalist " + (i + 1) }, target: "Team Trials · Mile turf Pace",
    user_requested_style: "pace", simulation: simulation(i, 0),
    variants: swaps.map(([replace_id, support_id], j) => ({
      label: "Swap " + support_id, tradeoff: "Alternate copy for runner " + (i + 1),
      changes: [{ replace_id, support_id, reason: "Compare training bonuses" }],
      simulation: simulation(i, j + 1),
    })),
  }));
  const common = { server, scenario, evidence_checked_at };
  const first = await ok("build.present_lineup", { ...common, builds: rows.slice(0, 3) });
  const append_to = first._meta.lineup_ref.id;
  const second = await ok("build.present_lineup", { ...common, builds: rows.slice(3), append_to });
  const legacy = await ok("build.present_recommendation", { ...common, ...cachedInput(rows.slice(3), append_to) });
  for (const [i, result] of [first, second].entries()) {
    const name = i ? "second" : "first";
    const replay = await ok("build.restore_lineup", { server, id: result._meta.lineup_ref.id });
    checkRows(result.structuredContent.builds, i * 3);
    checkRows(replay.structuredContent.builds, i * 3);
    assert.deepEqual(replay._meta.lineup_ref, result._meta.lineup_ref);
    await saveCase(name + ".json", result);
    await saveCase("restore-" + name + ".json", replay);
  }
  const { additional_builds, variants, ...lead } = legacy.structuredContent;
  checkRows([{ ...lead, variants: variants.filter(v => !v.lineup_index) }, ...additional_builds], 3);
  const mirrors = variants.filter(v => v.lineup_index);
  assert.deepEqual(mirrors.map(v => v.trainee.id), trainees.slice(4));
  assert.deepEqual(mirrors.map(v => v.simulation), additional_builds.map(v => v.simulation));
  for (const result of [second, legacy]) {
    assert.match(result.content[0].text, /Combined roster \(6\)/);
    const { assets, requested } = result._meta.artwork;
    assert.ok(requested >= trainees.length + base.deck.length + swaps.length);
    assert.equal(assets.length, requested);
    assert.ok(assets.every(asset => asset.status === "available"));
    const row = result.structuredContent.builds?.[0] ?? result.structuredContent;
    for (const [source, compact] of [[result._meta, false], [row.trainee.lineup, true]]) {
      const packed = JSON.parse(gunzipSync(Buffer.from(source.previous_gzip, "base64")));
      assert.deepEqual(packed.current, result._meta.lineup_ref);
      assert.deepEqual(packed.earlier, first._meta.lineup_ref);
      checkRows(packed.builds, 0, compact);
    }
  }
  await saveCase("legacy.json", legacy);
  const large = await ok("build.present_lineup", { ...common, append_to,
    builds: [{ ...rows[3], report_tables: [largeTable(second)] }, ...rows.slice(4)] });
  assert.ok(Buffer.byteLength(JSON.stringify(large)) > 880 * 1024);
  assert.equal(large._meta.previous_gzip, undefined);
  const packed = large.structuredContent.builds[0].trainee.lineup.previous_gzip;
  checkRows(JSON.parse(gunzipSync(Buffer.from(packed, "base64"))).builds, 0, true);
  checkRows(large.structuredContent.builds, 3);
  await saveCase("large.json", large);
  return { second, trainees };
}
