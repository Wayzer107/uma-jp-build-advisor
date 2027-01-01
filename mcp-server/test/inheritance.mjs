import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const out = await build({
  entryPoints: ["src/tools/inheritance.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { rankFamilies, capGains } = await import(
  "data:text/javascript;base64," + Buffer.from(out.outputFiles[0].contents).toString("base64")
);
test("one generation only, character conflicts, blue caps, aptitude and skill factors", () => {
  const factors = [{ factor_id: 103 }, { factor_id: 2302 }, { factor_id: 2000101 }];
  const parent = (id, card) => ({
    veteran_id: id,
    trainee_outfit_id: card,
    factors: { factor_info_array: factors },
    lineage: {
      succession_chara_array: [10, 20, 11].map((position_id) => ({
        position_id,
        card_id: 100000 + position_id,
        factor_info_array: factors,
      })),
    },
  });
  const records = new Map([
    [103, { factor_type_raw: 1, factor_group_id: 1, rarity: 3 }],
    [2302, { factor_type_raw: 2, factor_group_id: 23, rarity: 2 }],
    [2000101, { factor_type_raw: 4, effects_raw: [{ target_type: 41, value_1: 200012 }] }],
  ]);
  const [pair] = rankFamilies(
    [parent(1, 100101), parent(2, 100102), parent(3, 100301), parent(4, 109402)],
    records,
    {
      setup: { trainee_id: "109401", race_target: { distance: "medium", style: "late", surface: "turf" } },
      weights: [1, 1, 1, 1, 1],
      offers: new Map(),
    },
  );
  assert.ok(pair.parents.includes("3") && !pair.parents.includes("4"));
  assert.equal(pair.factors.length, 6);
  assert.equal(capGains(pair.factors)[0], 96);
  assert.equal(pair.red_stars[23], 12);
  assert.deepEqual(pair.skill_ids, [200012]);
});
