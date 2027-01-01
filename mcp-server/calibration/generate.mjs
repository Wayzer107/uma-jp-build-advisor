// Run from mcp-server. Only the public catalog and pinned simulator data are inputs.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir, homedir } from "node:os";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { validate } from "./validate.mjs";
const root = mkdtempSync(join(tmpdir(), "uma-corpus-")),
  out = resolve(process.argv[2] ?? "calibration/generated");
mkdirSync(out, { recursive: true });
const config = { publicRepoRoot: resolve(".."), privateRepoRoot: root, autoSyncInventory: false };
await build({
  stdin: {
    contents: `import "./src/tools/career-jobs.ts";
export * from "./src/tools/screen.ts";export * from "./src/tools/jp-events.ts";
export {policies} from "./src/tools/career.ts";export {planSkills} from "./src/tools/event-skills.ts";
export {compatible} from "./src/tools/deck-search.ts";export {projectStats} from "./src/tools/runner-conditions.ts";`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: join(root, "adapter.mjs"),
});
const {
  Screen,
  screen,
  planEvents,
  planSkills,
  policies,
  compatible,
  projectStats,
  eventModel,
  eventRevision,
  readEvents,
  nativeOuting,
} = await import(join(root, "adapter.mjs"));
const cwd = join(homedir(), ".local/share/uma-build-advisor/career-0.15.0"),
  file = (name) =>
    readFileSync(join(cwd, "data", name + ".txt"), "utf8")
      .trim()
      .split("\n")
      .map((v) => v.split("\t"));
const manifest = JSON.parse(readFileSync("../data/ja/manifest.json")),
  lib = await readEvents(config, manifest);
const digest = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const meta = {
  server: "ja",
  scenario: "15",
  master: manifest.source.master_sha256,
  events: eventRevision(lib),
  engine: eventModel,
  binary: digest(join(cwd, "uma-career")),
  sources: Object.fromEntries(
    ["chara", "goal_race", "race", "support_card", "team_member"].map((f) => [
      f,
      digest(join(cwd, "data", f + ".txt")),
    ]),
  ),
};
const manifestPath = join(out, "sources.json");
if (existsSync(manifestPath)) assert.deepEqual(JSON.parse(readFileSync(manifestPath)), meta);
writeFileSync(manifestPath, JSON.stringify(meta));
const goals = new Set(file("goal_race").map((v) => +v[0])),
  cards = new Set(file("support_card").map((v) => v[0] + "/" + v[4]));
const outfits = [
  ...new Set(
    file("chara")
      .filter((v) => v[4] === "3" && v[5] === "5" && goals.has(+v[2]) && lib.trainees[v[0]])
      .map((v) => v[0]),
  ),
].map((id) => JSON.parse(readFileSync("../data/ja/trainees/" + id + ".json")));
const index = JSON.parse(readFileSync("../data/ja/indexes/support_cards.json"));
const ids = Object.keys(index.support_filters).filter((k) => index.support_filters[k].rarity === "SSR");
const child = spawn("./uma-career", [], { cwd, stdio: ["pipe", "pipe", "inherit"] });
const result = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const all = [],
  used = new Set(),
  people = new Set();
try {
  for (let i = 0; i < 64; i++) {
    let state = 1234567 + i;
    const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const d = i % 4,
      t = Math.floor(i / 4) % 4,
      g = Math.floor(i / 16) % 2;
    const distance = ["sprint", "mile", "medium", "long"][d],
      style = ["front", "pace", "late", "end"][t],
      surface = ["turf", "dirt"][g];
    const aptitude = (x) => {
      const a = x.rarity_data.find((v) => v.rarity === 3).aptitudes_raw;
      return (
        a["proper_distance_" + ["short", "mile", "middle", "long"][d]] +
        a["proper_running_style_" + ["nige", "senko", "sashi", "oikomi"][t]] +
        a["proper_ground_" + surface]
      );
    };
    const who = outfits.filter((x) => !people.has(x.chara_id)).sort((a, b) => aptitude(b) - aptitude(a))[0];
    people.add(who.chara_id);
    const outfit = who.id,
      fold = i < 32 ? "fit" : "test",
      n = i < 32 ? 360 : 120,
      runs = 12;
    const checkpoint = join(out, i + ".json");
    if (existsSync(checkpoint)) {
      const done = JSON.parse(readFileSync(checkpoint));
      assert(done.length === n && done[0].outfit === outfit);
      for (const r of done) {
        all.push(r);
        used.add(r.ids.slice().sort().join());
      }
      continue;
    }
    const profile = join(root, String(i));
    mkdirSync(join(profile, "profiles/ja"), { recursive: true });
    writeFileSync(
      join(profile, "profiles/ja/current.json"),
      JSON.stringify({
        server: "ja",
        schema_version: 1,
        partial_sections: [],
        supports: ids.map((support_id, j) => ({ support_id, owned: true, limit_break: (j + i) % 5 })),
      }),
    );
    const race_target = { distance, style, surface };
    const s = await screen(
      { ...config, privateRepoRoot: profile },
      Screen.parse({
        server: "ja",
        trainee_id: String(outfit),
        scenario_id: "15",
        objective: "rating",
        race_target,
        rarity: 3,
        awakening: 5,
      }),
    );
    assert(s.coverage.complete, s.coverage.gaps.join());
    const pool = s.cards.filter(
      (c) => cards.has(c.id + "/" + c.lb) && (!["Pal", "Group"].includes(c.type) || nativeOuting(c.id)),
    );
    const main = pool.filter((c) => !["Pal", "Group"].includes(c.type)),
      outing = pool.filter((c) => !main.includes(c)),
      top = main
        .slice()
        .sort((a, b) => b.objective - a.objective)
        .slice(0, 100);
    const input = { trainee_id: String(outfit), awakening: 5, race_target, objective: "rating" };
    // Resolve skill metadata once per target. Event decks below still contain
    // only their own supports, trainee, outing scripts and event choices.
    const full = planEvents(
      lib,
      String(outfit),
      pool.map((c) => +c.id),
      3,
    );
    const { skills } = (await planSkills(config, input, full, s.caps)).payload;
    const rows = [];
    for (let j = 0; j < n; j += 3) {
      const policy = ["rating", distance, "team_trials", "default"][(j / 3) % 4];
      const decks = [];
      while (decks.length < 3) {
        const deck = [];
        if (rand() < 0.56) deck.push(pick(outing));
        while (deck.length < 6) {
          const c = pick(rand() < ((j / 3) % 3) * 0.4 ? top : main);
          if (compatible(deck, c)) deck.push(c);
        }
        const key = deck
          .map((c) => c.id)
          .sort()
          .join();
        if (used.has(key)) continue;
        used.add(key);
        decks.push(deck);
      }
      const base = planEvents(
        lib,
        String(outfit),
        decks.flat().map((c) => +c.id),
        3,
      );
      // Training policy varies independently of the shared event preference model.
      const plan = { payload: { ...base.payload, skills, trials: false } };
      const seed = 1000000 + i * 5000000 + (j / 3) * 30000;
      const request = {
        outfit,
        rarity: 3,
        rank: 5,
        runs,
        seed,
        factors: [],
        eventPlan: plan.payload,
        weights: policies[policy],
        decks: decks.map((deck) => deck.map((c) => ({ id: +c.id, lb: c.lb }))),
      };
      child.stdin.write(JSON.stringify(request) + "\n");
      const reply = JSON.parse((await result.next()).value);
      assert.equal(reply.model, eventModel, JSON.stringify(reply.error));
      for (const [k, deck] of decks.entries()) {
        const a = reply.samples[k];
        assert.equal(a.length, runs);
        const outputs = Array(6).fill(0);
        for (const row of a)
          [...projectStats(row.final, s.caps), row.final[5]].forEach((v, l) => (outputs[l] += v));
        rows.push({
          outfit,
          fold,
          distance,
          style,
          surface,
          policy,
          runs,
          seed: seed + k * 10000,
          ids: deck.map((c) => +c.id),
          lbs: deck.map((c) => c.lb),
          types: deck.map((c) => c.type),
          outputs: outputs.map((v) => v / runs),
        });
      }
    }
    writeFileSync(checkpoint, JSON.stringify(rows));
    all.push(...rows);
    console.log(i + 1, outfit, all.length, new Date().toISOString());
  }
  console.log(validate(all));
} finally {
  child.kill();
  rmSync(root, { recursive: true, force: true });
}
