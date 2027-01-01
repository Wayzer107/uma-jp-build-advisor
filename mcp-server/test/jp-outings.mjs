import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["src/tools/jp-events.ts"], bundle: true, platform: "node", format: "esm", write: false,
});
const { planEvents, nativeOuting } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const read = (file) => JSON.parse(readFileSync(new URL("../../data/" + file, import.meta.url), "utf8"));
const lib = read("supplements/ja/events.json");
const supported = [30021, 30036, 30052, 30067, 30137, 30160, 30180, 30188, 30207, 30241, 30257, 30323];

test("native outings retain the JP story, owner, source and all five visit rewards", () => {
  for (const card of supported) {
    assert(nativeOuting(String(card)));
    const { payload } = planEvents(lib, "109401", [card], 5);
    const script = payload.outings[card];
    const record = read("ja/support-cards/" + card + ".json");
    const owners = new Set([...record.training_event_ids, ...record.character_event_ids]);
    assert.equal(new Set(script.visits).size, 5);
    for (const id of Object.values(script).flat()) {
      assert(owners.has(id), "unexpected event owner #" + id);
      assert.equal(lib.events[id].story, read("ja/events/" + id + ".json").story_id);
      assert.equal(lib.events[id].feed, record.support_type === "Group" ? "group" : "friend");
      assert(payload.events[id]?.length);
      for (const option of payload.events[id]) for (const branch of option.branches)
        for (const hint of branch.hints) assert(hint.name);
    }
  }
});

test("incomplete scripts are excluded and missing source rewards fail closed", () => {
  assert(!nativeOuting("30305"));
  assert.deepEqual(planEvents(lib, "109401", [30305], 5).payload.outings, {});
  const events = { ...lib.events };
  delete events[20700];
  assert.throws(() => planEvents({ ...lib, events }, "109401", [30323], 5), /20700/);
});
