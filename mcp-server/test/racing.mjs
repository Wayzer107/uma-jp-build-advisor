import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const bundle = await build({
  entryPoints: ["src/tools/racing.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { simulateField, prepareRace } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const track = {
  raceTrackId: 10006,
  distance: 2400,
  distanceType: 3,
  surface: 1,
  turn: 2,
  corners: [{ start: 1450, length: 400 }],
  straights: [
    { start: 0, end: 1450 },
    { start: 1850, end: 2400 },
  ],
  slopes: [{ start: 1600, length: 200, slope: 20000 }],
};
const skill = (id, condition, type = 31, value = 4000) => ({
  id,
  raw_game_row: {
    activate_lot: 0,
    condition_1: condition,
    float_ability_time_1: 30000,
    ability_type_1_1: type,
    float_ability_value_1_1: value,
    target_type_1_1: 1,
  },
});
const stats = [2100, 1800, 1300, 1200, 1200];
const run = () => simulateField(track, "pace", {}, "competitive")(stats, [], 18);
test("deterministic field, placement metrics and stamina", () => {
  const race = simulateField(track, "pace", {}, "competitive");
  const a = race(stats, [], 18);
  assert.deepEqual(a, run());
  assert.equal(a.field_size, 9);
  assert.ok(Math.abs(a.score - (100 * (9 - a.expected_place)) / 8) < 1e-8);
  const tired = race([2100, 50, 1300, 1200, 1200], [], 18);
  assert.ok(tired.stamina_failure > a.stamina_failure);
  assert.ok(tired.finish_s > a.finish_s);
  assert.notEqual(simulateField(track, "late", {}, "competitive")(stats, [], 18).finish_s, a.finish_s);
  assert.notEqual(
    simulateField({ ...track, slopes: [] }, "pace", {}, "competitive")(stats, [], 18).finish_s,
    a.finish_s,
  );
});
test("matched geometry, conditions, timing, unknowns and non-stacking overlap", () => {
  const race = simulateField(track, "pace", { weather: 3 }, "cm");
  const trigger = "phase==2&corner!=0&slope==1&weather==3&running_style==2";
  const a = race(stats, [skill(1, trigger)], 44);
  assert.equal(a.activations, 1);
  assert.equal(a.score, 100 * a.win_chance);
  assert.ok(a.acceleration_overlap_s > 0);
  assert.equal(race(stats, [skill(2, "phase==1")], 44).acceleration_overlap_s, 0);
  assert.equal(race(stats, [skill(3, "weather==1")], 44).activations, 0);
  assert.equal(race(stats, [skill(4, "order>9")], 44).activations, 0);
  assert.deepEqual(race(stats, [skill(5, "unsupported_condition==1")], 44).unknown_skills, [5]);
  assert.ok(
    race(stats, [skill(6, trigger), skill(7, trigger)], 44).acceleration_overlap_s <=
      a.acceleration_overlap_s,
  );
});
test("LoH individual points and required JP course", async () => {
  const a = simulateField(track, "front", {}, "loh")(stats, [], 1);
  assert.equal(a.field_size, 12);
  assert.ok(a.score >= 10 && a.score <= 100);
  await assert.rejects(prepareRace({}, { setup: { server: "ja", race_target: {} } }, "cm"), /course_id/);
  await assert.rejects(
    prepareRace({}, { setup: { server: "global", race_target: { course_id: "10606" } } }, "cm"),
    /JP/,
  );
});
test("a later precondition cannot unlock an earlier trigger within the same second", () => {
  const race = simulateField(track, "pace", {}, "competitive");
  const early = skill(1, "remain_distance==2398");
  early.raw_game_row.precondition_1 = "remain_distance==2397";
  assert.equal(race(stats, [early], 5).activations, 0);
  early.raw_game_row.precondition_1 = "remain_distance==2399";
  assert.equal(race(stats, [structuredClone(early)], 5).activations, 1);
});
test("lower native distance aptitude and recovery", () => {
  const poor = simulateField(track, "pace", {}, "competitive", { proper_distance_middle: 1 })(stats, [], 18);
  assert.ok(poor.finish_s > run().finish_s);
  const race = simulateField(track, "pace", {}, "competitive");
  const worn = [2100, 450, 1300, 1200, 1200];
  assert.ok(race(worn, [skill(8, "phase==1", 9, 2000)], 54).finish_s < race(worn, [], 54).finish_s);
});
test("JP geometry and paid evolution replace a learned prerequisite", async (t) => {
  const { existsSync } = await import("node:fs");
  const { homedir } = await import("node:os");
  if (!existsSync(homedir() + "/.local/share/uma-build-advisor/career-0.15.0/data/geometry.json"))
    return t.skip("optional local JP geometry unavailable");
  const scan = {
    setup: {
      server: "ja",
      objective: "competitive",
      reserve_sp: 0,
      race_target: { course_id: "10606", style: "pace" },
    },
    context: { course_distance: 2400, rotation: 2, ground_type: 1, distance_type: 3, track_id: 10006 },
    caps: [2200, 1800, 1500, 1500, 1500],
    weights: [1, 1, 1, 1, 1],
    innate: new Set([1]),
    native: new Set([2]),
    offers: new Map([
      [
        2,
        {
          group: 1,
          value: 200,
          compatible: "eligible",
          style: true,
          distance: true,
          steps: [
            [1, 50],
            [2, 100],
          ],
          evolutions: [{ id: 3, value: 300, conditions: [[1, 1, 1, "基礎能力[スタミナ]が600以上になる"]] }],
        },
      ],
    ]),
    skillRecords: new Map([
      [1, skill(1, "phase==1")],
      [2, skill(2, "weather==0")],
      [3, skill(3, "phase==2&corner!=0")],
    ]),
  };
  const race = await prepareRace({}, scan, "cm");
  const row = { events: { levels: [] }, final: [2900, 2200, 1400, 1200, 1200, 100] };
  const a = race(row, 2);
  assert.equal(a.evolutions, 1);
  assert.equal(a.spent, 100);
  assert.equal(a.activations, 1);
  assert.ok(a.acceleration_overlap_s > 0);
  assert.equal(race(row, 2, [2200, 500, 1400, 1200, 1200]).activations, 0);
  scan.context.rotation = 1;
  await assert.rejects(prepareRace({}, scan, "cm"), /matching JP/);
});
