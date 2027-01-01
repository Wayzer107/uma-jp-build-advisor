import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["src/tools/valuation.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { statValue, purchased, aptitudeGrade } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);

test("JP nonlinear rating bands, high stats and boundaries", () => {
  for (const [stat, grade] of [
    [1, 1],
    [100, 66],
    [600, 1143],
    [1000, 2635],
    [1200, 3841],
    [1201, 3849],
    [1250, 4249],
    [1600, 8013],
    [1700, 9383],
    [1800, 10884],
    [2000, 14280],
    [2100, 16125],
    [2400, 21900],
  ])
    assert.equal(statValue(stat), grade, String(stat));
  for (let n = 1; n <= 2500; n++) assert.ok(statValue(n) >= statValue(n - 1));
});
test("JP aptitude takes the best style alternative and compounds distance, ignoring ground", () => {
  const skill = { grade_value_raw: 200, raw_game_row: { tag_id: "102/103/203/401" } };
  assert.equal(
    aptitudeGrade(skill, {
      proper_running_style_senko: 1,
      proper_running_style_sashi: 7,
      proper_distance_middle: 5,
    }),
    198,
  );
  assert.equal(aptitudeGrade(skill, {}), null);
});
const scan = () => ({
  setup: { objective: "rating", server: "ja", rarity: 3, reserve_sp: 0 },
  uniqueLevel: 3,
  innate: new Set(),
  native: new Set(),
  skillRecords: new Map([
    [1, { raw_game_row: { tag_id: "102" } }],
    [2, { raw_game_row: { tag_id: "102" } }],
  ]),
  offers: new Map([
    [1, { id: 1, group: 1, value: 90, compatible: "eligible", steps: [[1, 101]] }],
    [
      2,
      {
        id: 2,
        group: 1,
        value: 210,
        compatible: "eligible",
        steps: [
          [1, 101],
          [2, 100],
        ],
        evolutions: [
          {
            id: 3,
            value: 310,
            conditions: [
              [1, 1, 1, "基礎能力[スタミナ]が600以上になる"],
              [2, 1, 2, "＜先行＞のスキルを1個以上所持する"],
            ],
          },
        ],
      },
    ],
  ]),
});
const rate = (s, budget, stamina = 600) =>
  purchased(
    s,
    { events: { levels: [[2, 5]], fast_learner: true }, final: [4000, stamina, 0, 0, 0, budget] },
    [1600, 1300, 1500, 1600, 1500],
  );
test("terminal ledger prices every step, permits only unlocked chains and checks evolutions against final purchases", () => {
  const s = scan(),
    r = rate(s, 140);
  assert.equal(r.unique, 510);
  assert.equal(r.score, r.stat + 510 + 310);
  assert.equal(r.purchases[0].final_id, 3);
  assert.deepEqual(
    r.purchases[0].steps.map((x) => x.cost),
    [90, 50],
  );
  assert.equal(rate(s, 139).purchases[0].id, 1);
  assert.equal(rate(s, 140, 599).skills, 210);
  s.offers.get(2).evolutions[0].conditions.push([3, 1, 3, "GⅠを2勝以上する"]);
  assert.equal(rate(s, 140).skills, 210);
  s.offers.get(2).evolutions[0].conditions.push([3, 2, 4, "「切れ者」を持つ状態で育成を完了する"]);
  assert.equal(rate(s, 140).skills, 310);
  s.setup.reserve_sp = 51;
  assert.equal(rate(s, 140).spent, 0);
});

test("JP catalog pricing distinguishes inherited uniques, red factors and cached base state", async () => {
  const output = await build({
    entryPoints: ["src/tools/screen.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  const { Screen, screen } = await import(
    "data:text/javascript;base64," + Buffer.from(output.outputFiles[0].contents).toString("base64")
  );
  const config = {
    publicRepoRoot: process.cwd() + "/..",
    privateRepoRoot: process.cwd() + "/test/nonexistent-profile",
  };
  const x = Screen.parse({
    server: "ja",
    trainee_id: "100101",
    scenario_id: "15",
    objective: "rating",
    awakening: 5,
    race_target: { distance: "medium", style: "late", surface: "turf" },
  });
  const base = await screen(config, x);
  const family = await screen(config, x, {
    red_stars: { 12: 10, 21: 7, 22: 4, 23: 1, 31: 1 },
    initial_hints: [900071],
  });
  assert.equal(base.aptitudes.proper_ground_dirt, 1);
  assert.equal(family.aptitudes.proper_ground_dirt, 5);
  assert.equal(family.aptitudes.proper_distance_short, 5);
  assert.equal(family.aptitudes.proper_distance_mile, 7);
  assert.equal(family.aptitudes.proper_distance_middle, 7);
  assert.equal(family.aptitudes.proper_running_style_nige, 2);
  assert.equal(family.uniqueLevel, 1);
  assert.equal(family.skillRecords.get(100011).name, "Shooting Star");
  assert.deepEqual(family.offers.get(900071).steps, [[900071, 200]]);
  const row = {
    events: { levels: [[900071, 1]], fast_learner: false },
    final: [2000, 1100, 1200, 1200, 1200, 9999],
  };
  const result = purchased(family, row, family.caps);
  assert.equal(result.purchases.find((p) => p.id === 900071).cost, 180);
  assert.equal(result.purchases.find((p) => p.id === 200511).final_id, 200511);
  assert.equal((await screen(config, x)).aptitudes.proper_ground_dirt, 1);
});

test("purchase trace agrees with exhaustive group alternatives, banked SP and duplicate hints", () => {
  const s = scan();
  s.offers.get(2).evolutions = [];
  s.offers.set(3, { id: 3, group: 2, value: 123, compatible: "eligible", steps: [[3, 80]] });
  s.offers.set(4, { id: 4, group: 3, value: 123, compatible: "eligible", steps: [[4, 78]] });
  s.native = new Set([3, 4]);
  for (let budget = 0; budget <= 304; budget++) {
    const result = rate(s, budget);
    const plans = [];
    for (const [cost, v] of [
      [0, 0],
      [90, 90],
      [140, 210],
    ])
      for (const a of [0, 1])
        for (const b of [0, 1])
          if (cost + 72 * a + 70 * b <= budget) plans.push([v + 123 * (a + b), cost + 72 * a + 70 * b]);
    const [points, spent] = plans.sort((a, b) => b[0] - a[0] || a[1] - b[1])[0];
    assert.deepEqual([result.skills, result.spent], [points, spent]);
    assert.equal(
      result.spent,
      result.purchases.flatMap((o) => o.steps).reduce((n, t) => n + t.cost, 0),
    );
  }
});
