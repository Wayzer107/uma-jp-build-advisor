import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { build as bundle } from "esbuild";
import { test, after } from "node:test";
import { installTestArt, linkedCases, saveCase } from "./widget-fixtures.mjs";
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
const assets = join(root, "assets");
await installTestArt(assets, ids);
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [process.env.TEST_BUNDLE || "dist/index.js"],
    env: {
      HOME: root,
      UMABUILD_PRIVATE_REPO_ROOT: root,
      UMABUILD_PUBLIC_REPO_ROOT: resolve(".."),
      UMABUILD_ASSET_ROOT: assets,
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

const automatic = (action, options) => ({
  server: "ja", scenario_id: "15", trainee_id: "109401", rarity: 3, awakening: 5,
  factors: [], runs_per_deck: 10,
  decks: [{ label: "AUTO", cards: Array.from({length:6}, () => ({support_id:"0"})) }],
  constraints: {preferences: [action + "=" + JSON.stringify(options)]},
});
test("lineage-first clients discover competitive parent search without get_context", async () => {
  const args = {server:"ja", section:"veterans", detail:"lineage", trainee_outfit_id:"105101"};
  const lookup = (await ok("inventory.query_records",args)).structuredContent;
  assert.equal(lookup.automatic_search?.queue_tool,"build.queue_careers");
  assert.match(lookup.automatic_search.instructions,/saved_parents/);
  assert.equal((await ok("inventory.query_records",{...args,server:"global"})).structuredContent.automatic_search,undefined);
  assert.equal((await ok("build.career_status",{})).structuredContent.automatic_search.queue_tool,"build.queue_careers");
});

test("cached queue schema reaches competitive search and refuses ambiguous requests", async () => {
  const request = automatic("optimize_deck", {
    objective:"competitive", metric:"cm", budget:"pilot",
    race_target:{distance:"mile",style:"front",surface:"dirt"}
  });
  const reject = async (args, reason) => {
    const response = await call("build.queue_careers", args);
    assert.ok(response.isError);
    assert.match(response.content[0].text, reason);
  };
  await reject(request, /Competitive simulation requires a course ID/);
  await reject({...request,decks:[{label:"actual", cards:ids.map(support_id=>({support_id}))}]}, /AUTO/);
  await reject({...request,constraints:{preferences:Array(2).fill(request.constraints.preferences[0])}}, /exactly one/);
  await reject({...request,objective:"rating"}, /objective/);
  await reject(automatic("optimize_deck",{server:"global"}), /server/);
  const info = await context({trainee:"109401",scenario_id:"15"});
  assert.equal(info.automatic_search.queue_tool, "build.queue_careers");
});

test("discovery, current and cached resource aliases", async () => {
  const { tools } = await client.listTools();
  for (const name of ["build.get_context", "build.compare_decks", "build.screen_ssrs", "build.optimize_deck", "build.queue_careers", present])
    assert.ok(tools.some((t) => t.name === name));
  const descriptor = tools.find((t) => t.name === present);
  assert.ok(descriptor.inputSchema.properties.variants);
  assert.ok(descriptor.outputSchema.properties.metrics);
  const { version } = JSON.parse(await readFile("package.json", "utf8"));
  assert.equal(client.getServerVersion().version, version);
  assert.equal((await ok("reference.get_manifest", { server: "ja" })).structuredContent.runtime_version, version);
  const baseUri = "ui://uma-build-advisor/build-view";
  const active = baseUri + "-v" + version + ".html";
  for (const name of [present, "build.present_lineup"]) {
    const meta = tools.find(t => t.name === name)._meta;
    assert.equal(meta.ui.resourceUri, active);
    assert.equal(meta["openai/outputTemplate"], active);
    assert.equal(meta["openai/widgetAccessible"], true);
  }
  const { resources } = await client.listResources();
  const views = new Set(resources.map(r => r.uri).filter(uri => uri.startsWith(baseUri)));
  // Removing a registered address breaks a client with a cached descriptor.
  const aliases = ["0.4.1", "0.4.2", "0.4.3", "0.4.4", "0.4.5", "0.4.6", "0.5.0", "0.6.0", "0.7.0", "0.8.0",
    "0.9.0", "0.10.0", "0.10.1", "0.11.0", "0.12.0", "0.12.1", "0.13.0", "0.14.0", "0.14.1", "0.14.2", "0.15.0", "0.15.1", "0.15.2", "0.16.0", "0.23.0", "0.24.0", "0.24.1"];
  for (const uri of [active, baseUri + ".html", ...aliases.map(v => baseUri + "-v" + v + ".html")])
    assert.ok(views.has(uri), "Missing registered widget " + uri);
  const widget = (await client.readResource({ uri: active })).contents[0].text;
  assert.match(widget, /Ask for more comparisons/);
  for (const uri of views) {
    const { contents } = await client.readResource({ uri });
    assert.equal(contents[0].uri, uri);
    assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(contents[0].text === widget, "Stale widget at " + uri);
  }
  await saveCase("widget.html", widget);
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
  assert.ok(primary.ssr_screening.total_ssrs>300);
  assert.equal(primary.ssr_screening.complete,false);
  assert.match(primary.assumptions.join(" "),/SSR screening incomplete/);
  assert.ok((await call(present,{...base,target:"Comprehensively optimized Sprint Late"})).isError);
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
  await saveCase("single.json", r);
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
    assert.match(front._meta.view_extras[trainee].evolution_review[0], /2\/2 compatible/);
    assert.ok(front.structuredContent.evolutions.some(line => line.includes("2/2 compatible")));
    assert.equal("evolution_review" in front.structuredContent, false);
    const off = await ok(present, { ...p, user_requested_style: "late" });
    assert.match(off._meta.view_extras[trainee].evolution_review[0], /User-requested style.*favors Front/);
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
async function checkPair(result, roster) {
  const ref = result._meta.report_ref;
  for (const format of ["html", "markdown"]) {
    const mimeType = format === "html" ? "text/html" : "text/markdown";
    const file = result.content.map(c => c.resource ?? c).find(c => c.mimeType === mimeType);
    assert.ok(file?.uri?.includes(ref.report_id));
    const read = await client.readResource({ uri: file.uri });
    let text = "";
    for (;;) {
      const offset = text.length;
      const native = await ok("build.get_report", { ...ref, format, offset });
      const alias = await ok("build.get_context", { server: ref.server, topic: "report=" + ref.report_id + ":" + format + ":" + offset });
      assert.deepEqual(alias, native);
      text += alias.content[0].text;
      assert.equal(alias.structuredContent.next_offset, text.length);
      if (!alias.structuredContent.has_more) {
        assert.equal(alias.structuredContent.total_chars, text.length);
        break;
      }
    }
    assert.equal(read.contents[0].text, text);
    assert.equal(read.contents[0].mimeType, mimeType);
    for (const id of roster) assert.ok(text.includes("#" + id));
    assert.ok((await call("build.get_context", {
      server: ref.server === "ja" ? "global" : "ja", topic: "report=" + ref.report_id + ":" + format + ":0",
    })).isError);
  }
  assert.ok((await call("build.get_context", { server: ref.server, topic: "report=" + ref.report_id + ":html:-1" })).isError);
}

test("Global dirt and mile builds deliver two complete private files without a widget", async () => {
  const cards = ["10001", "10002", "10003", "10004", "10006", "10007"];
  const global = { ...profile, server: "global", supports: cards.map(support_id =>
    ({ support_id, owned: true, limit_break: 4, level: 40 })) };
  await mkdir(join(root, "profiles", "global"));
  await writeFile(join(root, "profiles", "global", "current.json"), JSON.stringify(global));
  const p = { ...base, server: "global", scenario: "URA", target: "Mile dirt Pace",
    trainee: { id: "100501", reason: "Dirt option" },
    deck: cards.map((support_id, i) => ({ support_id, reason: "Global copy",
      ...(i === 5 ? { owned: false, limit_break: 4 } : {}) })) };
  const display = await ok(present, p);
  await checkPair(display, ["100501"]);
  await saveCase("global.json", display);
  assert.ok(display.structuredContent.deck.some(c => c.evaluation.level === 40));
  assert.ok((await call("build.get_report", { ...display._meta.report_ref, server: "ja" })).isError);
});

test("six finalists retain all 24 JP simulations on direct, cached and restored widget deliveries", async () => {
  const { second, trainees } = await linkedCases(ok, base);
  await checkPair(second, trainees);
});

test("per-trainee draft returns a complete ordered widget only on the last row", async () => {
  const ids = [base.trainee.id, "100101"];
  const draft = await ok(present, { ...base, lineup: ids });
  assert.deepEqual(draft._meta.lineup_progress, { count: 1, total: 2 });
  const id = draft.content[0].text.match(/lineup=([0-9a-f-]{36})/)[1];
  const completed = await ok(present, { ...base, trainee: { id: ids[1], reason: "Second finalist" },
    target: "Long turf Late", lineup: id });
  assert.deepEqual(completed._meta.lineup_ids, ids);
  await saveCase("draft.json", draft);
  await saveCase("completed.json", completed);
});

test("JP linked groups render without a restore tool, including a 1+2 and a 5+5 roster", async () => {
  // Exercise the shipped replay implementation, including its validation, in isolation.
  const path = join(root, "replay.mjs");
  await bundle({ entryPoints: ["src/apps/build-view/replay.ts"], bundle: true, outfile: path, format: "esm" });
  const { receive, hostDelivery } = await import(path);
  const old = globalThis.window;
  globalThis.window = { setTimeout, clearTimeout };
  const plans = [
    ["100101", "Long turf Late"], ["100201", "Mile turf Front"], ["100301", "Medium turf Pace"],
    ["100401", "Mile turf Front"], ["100701", "Long turf End"], ["100801", "Mile turf Late"],
    ["100901", "Medium turf Pace"], ["101001", "Sprint turf Pace"], ["101101", "Long turf Late"],
    ["101201", "Medium turf End"],
  ].map(([id, target]) => ({ ...base, target, trainee: { id, reason: "Course selection" } }));
  // Gold Ship cannot train with her own support.
  plans[4].deck = base.deck.map(c => c.support_id === "10006" ? { support_id: "10001", reason: "Replace Gold Ship" } : c);
  function show(rows, append_to) {
    if (rows.length === 1) return ok(present, { ...rows[0], append_to });
    return ok("build.present_lineup", { server: "ja", append_to, scenario: base.scenario,
      evidence_checked_at: base.evidence_checked_at, builds: rows.map(({ server, ...b }) => b) });
  }
  try {
    for (const [a, b] of [[1, 2], [5, 5]]) {
      const first = await show(plans.slice(0, a));
      const last = await show(plans.slice(a, a+b), first._meta.lineup_ref.id);
      const ids = plans.slice(0, a+b).map(p => p.trainee.id);
      await checkPair(last, ids);
      const packed = JSON.parse(gunzipSync(Buffer.from(last._meta.previous_gzip, "base64")));
      assert.deepEqual(packed.earlier, first._meta.lineup_ref);
      let calls = 0;
      const bridge = { callServerTool: async () => { calls++; throw Error("Blocked"); } };
      for (const delivery of [last, { content: [], ...hostDelivery({ toolResponseMetadata: { mcp_tool_result: last } }) },
        { content: [{ type: "text", text: JSON.stringify(last) }] }]) {
        const r = await receive(bridge, delivery, null);
        assert.deepEqual(r?.builds.map(b => b.trainee.id), ids);
        assert.equal(r.initialIndex, a);
        assert.equal(r.reportRef.report_id, last._meta.report_ref.report_id);
      }
      const cached = await receive(bridge, first, null);
      const damaged = structuredClone(last);
      damaged._meta.previous_gzip = "invalid";
      delete damaged.structuredContent.builds[0].trainee.lineup.previous_gzip;
      assert.deepEqual((await receive(bridge, damaged, cached)).builds.map(b => b.trainee.id), ids);
      assert.equal(calls, 0);
      assert.equal(await receive(bridge, damaged, null), null);
      assert.deepEqual((await receive(bridge, { content: [], structuredContent: last.structuredContent }, null))
        ?.builds.map(b => b.trainee.id), ids);
      const restore = await ok("build.restore_lineup", { server: "ja", id: first._meta.lineup_ref.id });
      globalThis.window.openai = { callTool: async () => restore };
      assert.deepEqual((await receive(bridge, damaged, null)).builds.map(b => b.trainee.id), ids);
      delete globalThis.window.openai;
    }
  } finally { globalThis.window = old; }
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

test("SSR scan covers independent copies, matched Speed pairs and every role across targets", async () => {
  const speed = ["30242", "30265", "30317"];
  const peers = [
    ["sprint", "front", "Power", ["30314", "30321", "30322"]],
    ["mile", "pace", "Wit", ["30310", "30319", "30320"]],
    ["long", "end", "Stamina", ["30307", "30313", "30324"]],
    ["medium", "late", "Guts", ["30316", "30318", "30325"]],
  ];
  const owned = [
    ...speed,
    ...peers.flatMap((p) => p[3]),
    "30272",
    "30289",
    "30315",
    "30308",
    "30285",
    "30323",
    "30020",
  ];
  await writeFile(
    join(dir, "current.json"),
    JSON.stringify({
      ...profile,
      partial_sections: [],
      supports: owned.map((support_id) => ({
        support_id,
        owned: true,
        limit_break: support_id === "30272" ? 1 : 4,
      })),
    }),
  );
  const index = JSON.parse(await readFile("../data/ja/indexes/support_cards.json", "utf8"));
  const count = Object.values(index.support_filters).filter((x) => x.rarity === "SSR").length;
  const scan = async (distance, style, extra = {}) =>
    (
      await ok("build.screen_ssrs", {
        server: "ja",
        trainee_id: "109401",
        scenario_id: "15",
        rarity: 3,
        awakening: 5,
        factors: [],
        race_target: { distance, style, surface: "turf" },
        objective: "rating",
        simulation_budget: 0,
        inspect_ids: [...speed, "30272"],
        ...extra,
      })
    ).structuredContent;
  const r = await scan("medium", "late");
  assert.equal(r.coverage.complete, true);
  assert.equal(r.coverage.total_ssrs, count);
  assert.equal(r.coverage.rental_evaluated + r.coverage.rental_excluded, count);
  for (const id of speed)
    assert.deepEqual(
      r.inspected.filter((c) => c.id === id).map((c) => c.lb),
      [4, 4],
    );
  assert.deepEqual(
    r.inspected.filter((c) => c.id === "30272").map((c) => c.lb),
    [1, 4],
  );
  assert.ok(r.inspected.find((c) => c.id === "30265").combined > 0);
  const pairs = r.matched_pairs.filter((p) => p.type === "Speed");
  for (const id of speed)
    for (const other of speed.filter((x) => x !== id))
      assert.ok(pairs.some((p) => p.ids.includes(id) && p.ids.includes(other) && Number.isFinite(p.score)));
  assert.equal(new Set(pairs.map((p) => p.surrounding.join())).size, 1);
  assert.ok(r.finalists.every((d) => d.slots.length === 6 && d.slots.every((s) => s.tested > 0)));
  assert.ok(r.distributions.length > 1 && r.distributions.filter((d) => d.combinations > 1).length > 1);
  for (const [distance, style, role, ids] of peers) {
    const next = await scan(distance, style, { objective: "competitive", inspect_ids: ids });
    assert.equal(next.coverage.complete, true);
    const matched = next.matched_pairs.filter(
      (p) => p.type === role && p.ids.every((id) => ids.includes(id)),
    );
    assert.equal(matched.length, 3);
    assert.equal(new Set(matched.map((p) => p.surrounding.join())).size, 1);
    assert.ok(next.finalists.length > 0 && next.finalists.every((d) => d.pairs > 0));
    for (const type of ["Speed", "Stamina", "Power", "Guts", "Wit", "Pal", "Group"])
      assert.ok(next.rankings[type].rental.training.length > 0);
    if (distance !== "medium")
      assert.notDeepEqual(next.rankings.Speed.rental.distance, r.rankings.Speed.rental.distance);
  }
  const claim = await call(present, {
    ...base,
    trainee: { id: "109401", reason: "Fixture" },
    target: "Globally optimal Medium Late turf",
    race_target: { distance: "medium", style: "late", surface: "turf" },
    screening: { scenario_id: "15", objective: "rating" },
    deck: r.finalists[0].cards.map((k) => ({
      support_id: k.slice(0, -1),
      owned: k.endsWith("O"),
      reason: "Fixture",
    })),
  });
  assert.deepEqual(
    [
      !!claim.isError,
      ...[
        ["30242", 202742],
        ["30265", 202082],
        ["30317", 200831],
      ].map(([id, hint]) => r.inspected.find((c) => c.id === id).skills.some((s) => s.id === hint)),
    ],
    [true, true, true, true],
  );
  const auto = await scan("medium", "late", { inspect_ids: [] });
  assert.ok(auto.matched_pairs.some((p) => p.ids.includes("30265") && p.ids.includes("30317")));
  assert.ok(auto.matched_pairs.some((p) => p.ids.includes("30242") && p.ids.includes("30317")));
  // Drive the real MCP adapter with controlled samples in the temporary HOME.
  // Change the observed advantage, then require a different winner.
  if (process.platform === "linux") {
    const home = join(root, ".local/share/uma-build-advisor/career-0.15.0");
    await mkdir(home, { recursive: true });
    await writeFile(
      join(home, "uma-career"),
      `#!${process.execPath}
const fs=require("node:fs");
const input=JSON.parse(fs.readFileSync(0,"utf8"));
const pair=JSON.parse(fs.readFileSync("advantage.json","utf8"));
const z=Array(6).fill(0);
const samples=input.decks.map(deck=>{
 const best=pair.every(id=>deck.some(c=>String(c.id)===id));
 return Array.from({length:input.runs},()=>({
  events:{fixed:0,uncertain:0,gains:Array(9).fill(0),steps:z,picked:[],skipped:[],hints:[]},
  final:[best?1600:1100,1000,1000,1000,1000,1000],training:z,sessions:z.slice(1),
  withCard:z,friend:z,failures:0,rainbows:0,rests:0,outings:0,races:0,hints:0
 }));
});
console.log(JSON.stringify({model:"jp-rust-target-v3",samples}));`,
      { mode: 0o700 },
    );
    // Separate minimal three-Speed fixture. No candidate IDs are supplied to search.
    await writeFile(
      join(dir, "current.json"),
      JSON.stringify({
        ...profile,
        partial_sections: [],
        supports: [...speed, "30304", "30289", "30322", "30323"].map((support_id) => ({
          support_id,
          owned: true,
          limit_break: 4,
        })),
      }),
    );
    for (const pair of [speed.slice(1), [speed[0], speed[2]]]) {
      await writeFile(join(home, "advantage.json"), JSON.stringify(pair));
      const simulated = await scan("medium", "late", {
        simulation_budget: 3,
        runs_per_deck: 10,
        inspect_ids: [],
      });
      assert.deepEqual(simulated.failures, []);
      assert.equal(simulated.simulated.length, 3);
      assert.equal(simulated.comparisons.length, 3);
      assert.ok(
        pair.every((id) => simulated.finalists[0].cards.includes(id + "O")),
        JSON.stringify(simulated.simulated.map((r) => r.cards)),
      );
      const swap = simulated.comparisons.find(
        (c) => [...c.removed, ...c.added].sort().join() === "30242O,30265O",
      );
      assert.ok(swap.delta > 0 && swap.delta_se === 0);
    }
    const worker=spawn(process.execPath,["dist/career-worker.js"],{env:{...process.env,HOME:root,UMABUILD_PRIVATE_REPO_ROOT:root,UMABUILD_PUBLIC_REPO_ROOT:resolve("..")},stdio:"inherit"});
    try {
      const request={server:"ja",trainee_id:"109401",scenario_id:"15",objective:"rating",race_target:{distance:"medium",style:"late",surface:"turf"},rarity:3,awakening:5,budget:"pilot"};
      for(let i=0;i<80;i++){if((await ok("build.career_status",{})).structuredContent.worker_online)break;await delay(200)}
      const race={distance:"mile",surface:"dirt",style:"pace",course_id:"10611"};
      const targeted=(await ok("build.refine_deck",{
        server:"ja",scenario_id:"15",trainee_id:"108101",rarity:3,awakening:5,factors:[],
        objective:"mile",metric:"skill_points",screening_runs:10,confirmation_runs:20,
        constraints:{excluded_ids:["30001"],preferences:["race_target="+JSON.stringify(race)]},
        baseline:{label:"A",cards:["30242","30317","30304","30289","30322","30323"].map((support_id,i)=>
          i===5?{support_id,borrowed:true,limit_break:4}:{support_id})},
        substitutions:[{replace_id:"30242",card:{support_id:"30265"}}],
      })).structuredContent;
      const follow=targeted.automatic_search;
      assert.equal(follow.queue_tool,"build.queue_careers");
      assert.deepEqual(follow.saved_parent_request.constraints.excluded_ids,["30001"]);
      assert.deepEqual(follow.saved_parent_request.factors,[]);
      const command=JSON.parse(follow.saved_parent_request.constraints.preferences[0].slice("optimize_deck=".length));
      assert.deepEqual(command.race_target,race);
      assert.equal(command.saved_parents,true);
      assert.equal(command.objective,"competitive");
      const parentError=await call(follow.queue_tool,follow.saved_parent_request);
      assert.match(parentError.content[0].text,/Complete saved veterans required/);
      const full=(await ok(follow.queue_tool,follow.screen_request)).structuredContent;
      assert.equal(full.coverage.complete,true);
      assert.equal(full.setup.trainee_id,"108101");
      assert.equal(full.setup.race_target.course_id,"10611");
      const job=(await ok("build.optimize_deck",request)).structuredContent;
      const opts={objective:request.objective,race_target:request.race_target};
      const audit=(await ok("build.queue_careers",automatic("screen_ssrs",opts))).structuredContent;
      assert.equal(audit.coverage.complete,true);
      assert.equal(audit.simulated.length,0);
      const bridged=(await ok("build.queue_careers",automatic("optimize_deck",{...opts,budget:"pilot"}))).structuredContent;
      assert.equal(bridged.job_id,job.job_id);
      assert.equal(bridged.reused,true);
      const ref={job_id:job.job_id};
      assert.equal((await ok("build.optimize_deck",request)).structuredContent.job_id,job.job_id);
      let result;
      for(let i=0;i<180;i++){
        const info=(await ok("build.career_status",ref)).structuredContent;
        assert.notEqual(info.state,"failed",JSON.stringify(info.result));
        if(info.state==="completed"){result=info.result;break}
        await delay(1000);
      }
      assert.equal(result.optimization.level,"simulated");
      assert.equal(result.optimization.corpus.active,false,"synthetic simulator cannot reuse production calibration");
      assert.ok(result.optimization.corpus.decks>=10000);
      assert.deepEqual(result.optimization.stages.map(x=>x.runs),[10,20,40,60]);
      assert.equal(result.confirmation.runs_per_deck,60);
      assert.ok(result.checks.every(v=>v.slots.length===6));
      const proposal={...base,unsimulated_reason:undefined,trainee:{id:"109401",reason:"Fixture"},target:"Medium Late turf rating",race_target:request.race_target,simulation:ref,
        deck:result.confirmation.decks[0].cards.map(c=>({support_id:c.support_id,reason:"Fixture",...(c.borrowed?{owned:false,limit_break:c.limit_break}:{})}))};
      const verified=(await ok(present,proposal)).structuredContent;
      assert.equal(verified.optimization.job_id,ref.job_id);
      assert.ok((await call(present,{...proposal,race_target:{...request.race_target,style:"pace"}})).isError);
      const fresh=(await ok("build.optimize_deck",{...request,fresh:true})).structuredContent;
      assert.equal((await ok("build.cancel_careers",{job_id:fresh.job_id})).structuredContent.state,"cancelled");
      const file=join(dir,"current.json");
      await writeFile(file,(await readFile(file,"utf8"))+" ");
      assert.ok((await call(present,proposal)).isError);
    } finally {worker.kill()}
  }
  await writeFile(
    join(dir, "current.json"),
    JSON.stringify({
      ...profile,
      partial_sections: [],
      supports: owned.map((support_id) => ({ support_id, owned: true, limit_break: 4 })),
    }),
  );
  const fixed = await scan("medium", "late", {
    constraints: { fixed_ids: ["30242", "30317"], rental_id: "30323" },
  });
  assert.ok(fixed.finalists.length > 0);
  for (const f of fixed.finalists) {
    for (const id of ["30242O", "30317O", "30323R"]) assert.ok(f.cards.includes(id));
    assert.equal(f.slots.find((s) => s.slot === "30242O").tested, 0);
  }
  const changed = await scan("medium", "late", { constraints: { excluded_ids: ["30265"] }, rental_lb: 2 });
  assert.ok(!changed.inspected.some((c) => c.id === "30265"));
  assert.ok(changed.coverage.exclusions.some((e) => e.id === "30265"));
  assert.equal(changed.inspected.find((c) => c.rental).lb, 2);
  await writeFile(join(dir, "current.json"), JSON.stringify({ ...profile, partial_sections: ["supports"] }));
  const incomplete = await scan("medium", "late");
  assert.equal(incomplete.coverage.complete, false);
  assert.equal(incomplete.finalists.length, 0);
  assert.equal(incomplete.search.comprehensive_optimization, false);
});

test("Rating uses capped stats, earned hints, group alternatives, discounts and unlocks", async () => {
  const output = await bundle({
    entryPoints: ["src/tools/valuation.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  const { purchased, statValue } = await import(
    "data:text/javascript;base64," + Buffer.from(output.outputFiles[0].contents).toString("base64")
  );
  const skill = { value: 100, compatible: "eligible", steps: [[1, 100]], group: 1 };
  const scan = {
    native: new Set([1]),
    innate: new Set(),
    setup: { objective: "rating", reserve_sp: 0 },
    offers: new Map([
      [1, skill],
      [
        2,
        {
          ...skill,
          value: 300,
          steps: [
            [1, 100],
            [2, 100],
          ],
        },
      ],
    ]),
  };
  const score = (levels, sp = 160) =>
    purchased(scan, { events: { levels }, final: [4000, 0, 0, 0, 0, sp] }, [1600, 1200, 1200, 1200, 1200]);
  assert.equal(score([]).skills, 100);
  assert.equal(score([[2, 5]]).skills, 300);
  assert.equal(score([[2, 5]]).spent, 160);
  assert.equal(score([[2, 5]], 159).skills, 100);
  assert.equal(score([[2, 5]]).stat, statValue(1600));
  assert.ok(statValue(1600) - statValue(1500) > statValue(1100) - statValue(1000));
  scan.setup.reserve_sp = 10;
  assert.equal(score([[2, 5]]).skills, 100);
});
