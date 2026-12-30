import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Public catalog, synthetic copies. Never load a real account during regression runs.
const root = await mkdtemp(join(tmpdir(), "advisor-test-"));
const client = new Client({ name: "workflow-tests", version: "1" });
after(async () => {
  await client.close();
  await rm(root, { recursive: true, force: true });
});
const ids = ["30242", "30272", "30289", "10005", "10006", "30315"];
const profile = {
  server: "ja",
  schema_version: 1,
  partial_sections: [],
  unresolved_ids: [],
  trainees: null,
  veterans: null,
  supports: [...ids.slice(0, 5), "10140", "10002", "10001", "30020", "10003", "10004", "30308", "30285"].map(
    (support_id) => ({
      support_id,
      owned: true,
      limit_break: support_id === "30272" ? 1 : support_id === "10003" ? null : 4,
      level: support_id === "10001" ? 23 : null,
    }),
  ),
};
const dir = join(root, "profiles", "ja");
await mkdir(dir, { recursive: true });
const save = () => writeFile(join(dir, "current.json"), JSON.stringify(profile));
await save();
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [process.env.TEST_BUNDLE || "dist/index.js"],
    env: {
      UMABUILD_PRIVATE_REPO_ROOT: root,
      UMABUILD_PUBLIC_REPO_ROOT: resolve(".."),
      UMABUILD_ASSET_ROOT: join(root, "empty"),
    },
  }),
);
const call = (name, args) => client.callTool({ name, arguments: args });
async function ok(name, args) {
  const r = await call(name, args);
  assert.ok(!r.isError, r.content[0]?.text?.slice(0, 700));
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= 921600);
  return r;
}
const context = async (args) => (await ok("build.get_context", { server: "ja", ...args })).structuredContent;
const present = "build.present_recommendation";
const base = {
  server: "ja",
  trainee: { id: "105302", reason: "Sprint growth and late unique" },
  scenario: "駿大祭",
  target: "Sprint Late Surger Team Trials",
  deck: ids.map((support_id, i) => ({
    support_id,
    reason: [
      "Regular training and race bonus",
      "Late straight access",
      "Wit and skill points",
      "Power slot",
      "Stamina slot",
      "Sprint hints",
    ][i],
    ...(i === 5 ? { owned: false, limit_break: 4 } : {}),
  })),
  unsimulated_reason: "Static fixture",
  stat_priorities: ["Speed", "Stamina", "Power", "Guts", "Wit"].map(name => ({
    name, target: "primary target", reason: "Sprint",
  })),
  skill_priorities: [{ name: "Sprint Straights", reason: "Course pool" }],
  training: ["Primary training"],
  evolutions: ["Primary evolution"],
  event_choices: ["Verify chain choices before counting gold skills"],
  legacy_candidates: [],
  assumptions: ["Primary assumption"],
  sources: [],
  confidence: { level: "low", explanation: "Synthetic fixture" },
  evidence_checked_at: "2026-12-27T00:00:00Z",
};
const rich = structuredClone(base);
rich.deck[2].comparisons = [
  {
    support_id: "10140",
    verdict: "rejected",
    reason: "Same 13 hints, lower regular friendship and no regular SP bonus.",
  },
];
rich.deck[5].comparisons = [
  {
    support_id: "30285",
    verdict: "conditional",
    when: "Need late hints",
    reason: "More training bonus, lower specialty.",
    limit_break: 3,
  },
];
rich.variants = [
  {
    label: "Borrow Flash",
    tradeoff: "Upgrade Speed and lose Biko hints",
    changes: [
      { replace_id: "30272", support_id: "30272", borrowed: true, limit_break: 4, reason: "Upgrade Flash" },
      { replace_id: "30315", support_id: "10001", borrowed: false, reason: "Saved Guts" },
    ],
    reviews: [
      {
        support_id: "30242",
        reason: "Revised rationale",
        comparisons: [{ support_id: "10002", verdict: "substitute", reason: "Lower race bonus" }],
      },
    ],
    stat_priorities: base.stat_priorities.map(item => item.name === "Guts"
      ? { name: "Guts", target: "variant target", reason: "Recover loss" } : item),
    skill_priorities: [],
    training: ["Variant training"],
    evolutions: ["Variant evolution"],
    event_choices: [],
    assumptions: ["Variant assumption"],
    legacy_candidates: [
      {
        id: null,
        owned: null,
        gametora_url: null,
        name: "Variant parent",
        factors: ["Sprint"],
        skills: [],
        reason: "Cover missing hints",
      },
    ],
  },
];

test("discovery, current and cached resource aliases", async () => {
  const { tools } = await client.listTools();
  for (const name of ["build.get_context", "build.compare_decks", present])
    assert.ok(tools.some((t) => t.name === name));
  const descriptor = tools.find((t) => t.name === present);
  assert.ok(descriptor.inputSchema.properties.variants);
  assert.ok(descriptor.outputSchema.properties.metrics);
  for (const suffix of ["-v0.9.0", "-v0.8.0", "-v0.7.0", "-v0.6.0", "-v0.5.0", ""]) {
    const { contents } = await client.readResource({ uri: "ui://uma-build-advisor/build-view" + suffix + ".html" });
    assert.match(contents[0].text, /Ask for more comparisons/);
  }
});
test("all candidates reachable once on each server, exact IDs, saved levels, missing LB and different unlocks", async () => {
  for (const server of ["ja", "global"]) {
    const total = Object.keys(
      JSON.parse(await readFile("../data/" + server + "/indexes/support_cards.json", "utf8")).by_id,
    ).length;
    const found = new Set();
    let offset = 0;
    do {
      const r = await context({ server, limit: 100, offset });
      for (const row of r.cards) {
        assert.ok(!found.has(row.id));
        found.add(row.id);
      }
      offset = r.pagination.next_offset;
    } while (offset != null);
    assert.equal(found.size, total);
    const r = await context({ server, support_queries: ["30001"], pool: "rental", rental_lb: 0 });
    assert.match(r.cards[0].evaluation.unique[0], server === "ja" ? /^No level gate / : /^Lv 30 /);
  }
  const r = await context({ support_queries: ["10001", "10003", "10002", "30020", "10004", "30272"] });
  const byId = Object.fromEntries(r.cards.map((c) => [c.id, c.evaluation]));
  assert.equal(byId["10001"].level, null);
  assert.equal(byId["10001"].basis, "JP unlock stage");
  assert.equal(byId["10003"].level, null);
  assert.equal(byId["10003"].bonuses["Friendship Bonus"], null);
  assert.ok(byId["10002"].bonuses["Specialty Rate Boost"] > byId["30020"].bonuses["Specialty Rate Boost"]);
  assert.ok(byId["30020"].bonuses["Training Bonus"] > byId["10004"].bonuses["Training Bonus"]);
  assert.equal((await context({ server: "global", support_queries: ["30315"] })).cards.length, 0);
});
test("Summer Bamboo: real activation gates, duplication, scenario upgrade and unverified event links", async () => {
  const r = await context({
    trainee: "105302",
    scenario_id: "15",
    support_queries: ["30242", "30272", "30315", "30285", "30289", "10140"],
    skill_ids: ["200342", "201312", "201382", "202751"],
  });
  const [almond, flash, biko, king, ssr, rare] = r.cards.map((c) => c.evaluation);
  assert.deepEqual([almond.level, flash.level, flash.basis], [null, null, "JP unlock stage"]);
  assert.deepEqual(
    [flash.bonuses["Friendship Bonus"], flash.bonuses["Training Bonus"], flash.bonuses["Specialty Rate Boost"]],
    [27, 11, 57],
  );
  assert.ok(almond.bonuses["Training Bonus"] > flash.bonuses["Training Bonus"]);
  assert.ok(r.requested_skills[3].unverified_event_support_ids.includes("30315"));
  assert.ok(flash.hints.some((h) => h.includes("#201382")) && !almond.hints.some((h) => h.includes("#201382")));
  assert.deepEqual(ssr.hints, rare.hints);
  assert.equal(ssr.hints.length, 13);
  assert.ok(ssr.bonuses["Skill Point Bonus"] > 0 && !rare.bonuses["Skill Point Bonus"]);
  assert.equal(biko.bonuses["Specialty Rate Boost"], 100);
  assert.equal(king.bonuses["Training Bonus"], 15);
  const t = r.trainee.outfits[0];
  assert.ok(t.skills.some(([id]) => id === 200972) && biko.hints.some((h) => h.includes("#200972")));
  assert.ok(t.unique_skills[0].activation.condition_1.includes("remain_distance"));
  assert.ok(t.career_routes[0].goals.length && t.evolutions[0].conditions.length);
  assert.ok(r.scenario.upgrades.some((u) => u.base_skill_id === 202751 && u.conditions.length));
  assert.ok(biko.event_leads.some((h) => h.includes("#202751")));
  assert.equal(r.requested_skills[0].base_cost, 180);
  assert.match(r.requested_skills[1].activation.condition_1, /running_style==2/);
  assert.match(r.requested_skills[2].activation.condition_1, /running_style==3/);
});
test("no fabricated swaps for omitted, empty or legacy inputs, or variants alone", async () => {
  const primary = (await ok(present, base)).structuredContent;
  const legacy = {
    ...base,
    alternatives: [],
    generated_at: primary.generated_at,
    trainee: primary.trainee,
    deck: primary.deck.map(({ evaluation, comparisons, ...slot }) => slot),
  };
  for (const payload of [legacy, { ...base, variants: [] }, { ...base, variants: rich.variants }]) {
    const r = await ok(present, payload);
    assert.equal(r.structuredContent.variants.length, payload.variants?.length ?? 0);
    assert.ok(r.structuredContent.deck.every((s) => !s.comparisons?.length));
    assert.doesNotMatch(r.content[0].text, /10140/);
  }
});
test("rental upgrade, coordinated changes, plan-specific comparisons, bonuses and text", async () => {
  const r = await ok(present, rich);
  const p = r.structuredContent,
    v = p.variants[0];
  assert.equal(v.deck[1].owned, false);
  assert.equal(v.deck[1].evaluation.saved_lb, 1);
  assert.equal(v.deck[1].limit_break, 4);
  assert.equal(v.deck[5].effective_level, null);
  assert.equal(v.deck[2].comparisons, undefined);
  assert.equal(p.deck[2].comparisons[0].verdict, "rejected");
  assert.equal(p.deck[5].comparisons[0].card.limit_break, 3);
  assert.notDeepEqual(v.metrics, p.metrics);
  for (const fragment of [
    "Variant parent",
    "Variant evolution",
    "Variant training",
    "Variant assumption",
    "Revised rationale",
    "rejected",
    "conditional",
  ])
    assert.ok(r.content[0].text.includes(fragment));
  const decks = [p, v].map((plan, i) => ({
    label: String(i),
    cards: plan.deck.map((s) => ({ support_id: s.support_id, borrowed: s.owned === false })),
  }));
  const batch = (await ok("build.compare_decks", { server: "ja", trainee_id: "105302", scenario_id: "15", decks }))
    .structuredContent;
  assert.ok(batch.decks[0].native_overlap.some((s) => s.includes("#200972")));
  assert.ok(batch.decks[0].scenario_evolution_links.some((s) => s.includes("#202751")));
  assert.equal(Object.keys(batch.cards).length, 8);
  assert.deepEqual(batch.decks[1].metrics, v.metrics);
  if (process.env.WIDGET_FIXTURE) await writeFile(process.env.WIDGET_FIXTURE, JSON.stringify(r));
});
test("invalid owned copies, fixed picks, exclusions, trainee, duplicates and extra rentals fail closed", async () => {
  for (const changes of [
    { constraints: { fixed_ids: ["30315"] } },
    { constraints: { excluded_ids: ["30285"] } },
    { constraints: { rental_id: "30315" } },
    { trainee: { id: "112901", reason: "conflict" } },
    {
      variants: [
        {
          label: "invalid",
          tradeoff: "bad",
          changes: [{ replace_id: "30242", support_id: "30020", reason: "collision" }],
        },
      ],
    },
  ]) {
    assert.ok((await call(present, { ...rich, ...changes })).isError);
  }
  for (const edit of [
    { support_id: "9999999" },
    { support_id: "30001" },
    { owned: false },
    { limit_break: 2 },
    { comparisons: [{ support_id: "30001", reason: "missing", verdict: "substitute" }] },
    { comparisons: [{ support_id: "30020", reason: "conflict", verdict: "conditional" }] },
  ]) {
    const p = structuredClone(base);
    Object.assign(p.deck[0], edit);
    assert.ok((await call(present, p)).isError);
  }
});
test("matrix and skill filters are expandable, including lower rarity and locked effects", async () => {
  const matrix = await context({
    detail: "matrix",
    support_queries: ["30272", "10140"],
    pool: "rental",
    rental_lb: 1,
  });
  assert.equal(matrix.cards[0][matrix.matrix_columns.indexOf(19)], 57);
  const list = await context({ source_filter: true, skill_ids: ["200362"], limit: 120 });
  for (const id of ["30242", "30272", "10140"]) assert.ok(list.cards.some((c) => c.id === id));
  const sorted = await context({ pool: "owned", sort_effect: 19, detail: "overview" });
  const numbers = sorted.cards.map((c) => c.bonuses[19]).filter((n) => n != null);
  assert.deepEqual(
    numbers,
    [...numbers].sort((a, b) => b - a),
  );
  const early = await context({ support_queries: ["30242"], pool: "rental", rental_lb: 1 });
  assert.equal(early.cards[0].evaluation.bonuses["Training Bonus"], 0);
});
test("explicit mode exception, deliberate coordinated distribution and revised rental", async () => {
  const p = structuredClone(base);
  p.deck[5] = { support_id: "10001", reason: "Owned Guts" };
  assert.ok((await call(present, p)).isError);
  p.constraints = { rental_count: 0, exception_reason: "User requested owned-only" };
  assert.equal((await ok(present, p)).structuredContent.deck.filter((s) => s.owned === false).length, 0);
  const v = {
    label: "Alternate composition",
    tradeoff: "Power to speed, change the borrowed Guts",
    changes: [
      { replace_id: "10005", support_id: "10002", reason: "Speed" },
      { replace_id: "30315", support_id: "30285", reason: "Late skills", limit_break: 2 },
    ],
  };
  const deck = (await ok(present, { ...base, variants: [v] })).structuredContent.variants[0];
  assert.equal(deck.metrics.types.Speed, 3);
  assert.equal(deck.deck[5].limit_break, 2);
});
test("Kiseki's evolution gates take priority over the opposite base triggers", async () => {
  const trainee = "113701";
  const copy = { trainee_outfit_id: trainee, owned: true, raw_value: { card_id: 113701, rarity: 5, talent_level: 5 } };
  const target = { distance: "long", surface: "turf", style: "late" };
  const outfit = async (race_target) => (await context({ trainee, race_target, limit: 1 })).trainee.outfits[0];
  profile.trainees = [copy];
  await save();
  try {
    const k = await outfit(target);
    assert.deepEqual(k.saved_progress, { rarity: 5, awakening: 5 });
    assert.deepEqual(k.evolution_fit.preferred_styles, ["front"]);
    assert.deepEqual(k.evolution_fit.dominant_styles, ["front"]);
    assert.deepEqual(k.evolution_fit.by_style.find(x => x.style === "front").compatible_ranks, [3, 5]);
    for (const e of k.evolutions) {
      assert.equal(e.base_fit.late, "eligible");
      assert.equal(e.base_fit.front, "blocked");
      assert.equal(e.evolved_fit.late, "blocked");
      assert.equal(e.evolved_fit.front, "eligible");
    }
    for (const [race, fit] of [[{ distance: "medium" }, "unknown"], [{ course_id: "10603" }, "blocked"],
      [{ course_id: "11003" }, "eligible"]]) {
      assert.equal((await outfit(race)).evolutions.find(e => e.skill_id === 113701211).evolved_fit.front, fit);
    }
    const p = { ...base, trainee: { id: trainee, reason: "Evolution check" }, target: "Long turf Late" };
    const blocked = await call(present, p);
    assert.ok(blocked.isError);
    assert.match(blocked.content[0].text, /Late blocks every.*Front/);
    const front = await ok(present, { ...p, target: "Long turf Front" });
    assert.match(front.structuredContent.evolution_review[0], /2\/2 compatible/);
    const off = await ok(present, { ...p, user_requested_style: "late" });
    assert.match(off.structuredContent.evolution_review[0], /User-requested style.*favors Front/);
    copy.raw_value.talent_level = 1;
    await save();
    assert.deepEqual((await outfit(target)).evolution_fit.ranks, []);
    copy.raw_value.card_id = 100101;
    await save();
    assert.deepEqual((await outfit(target)).saved_progress, {});
  } finally {
    profile.trainees = null;
    await save();
  }
});
test("partial support section preserves uncertainty and event choices remain model-authored", async () => {
  profile.partial_sections = ["supports"];
  profile.supports = profile.supports.slice(1);
  await save();
  const events = ["Choose A or B, never both", "Conditional on success"];
  const p = (await ok(present, { ...base, event_choices: events })).structuredContent;
  assert.equal(p.deck[0].owned, null);
  assert.equal(p.deck[0].evaluation.level, null);
  assert.deepEqual(p.event_choices, events);
});
