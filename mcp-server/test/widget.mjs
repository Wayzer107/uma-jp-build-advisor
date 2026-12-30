import assert from "node:assert/strict";
import { previousReader, reader } from "./widget-history.mjs";
import { current, fixture, widget } from "./widget-host.mjs";

const [single, first, second, legacy, global, large, restoreFirst, restoreSecond] = await Promise.all(
  ["single", "first", "second", "legacy", "global", "large", "restore-first", "restore-second"].map(fixture),
);
const rows = [...first.structuredContent.builds, ...second.structuredContent.builds];
const structured = ({ structuredContent }) => ({ content: [], structuredContent });

for (const width of [320, 390, 760, 1280]) {
  widget("single build, swaps and follow-up messages", { data: single, width }, async ({ page, frame: f, checkWidth }) => {
    const card = (i) => f.locator(".support-card").nth(i).tap();
    const click = (text) => f.getByText(text, { exact: true }).tap();
    const body = () => f.locator("body").innerText();
    await card(2);
    await f.locator(".swap summary").tap();
    assert.match(await body(), /Considered and rejected/);
    assert.equal(await f.locator(".swap button").count(), 0);
    await checkWidth();
    await click("Ask why in chat");
    await card(5);
    await f.locator(".swap summary").tap();
    await click("Request swap in chat");
    await f.locator(".refine-cta").tap();
    await f.locator(".edit textarea").fill("Keep my fixed support");
    await click("Borrow Flash");
    await card(0);
    await f.locator(".swap summary").tap();
    await f.locator(".deck-metrics summary").tap();
    await checkWidth();
    let content = await body();
    for (const tab of ["Skills", "Legacy", "Evidence"]) {
      await f.getByRole("tab", { name: tab }).tap();
      content += "\n" + await body();
    }
    for (const phrase of [
      "Revised rationale",
      "Variant training",
      "Variant parent",
      "Variant evolution",
      "Variant assumption",
      "variant target",
      "Recommended swap",
    ])
      assert.ok(content.includes(phrase), phrase);
    assert.doesNotMatch(content, /Primary training|Primary evolution|Primary assumption|Considered and rejected/);
    await card(1);
    await click("Ask for more comparisons");
    await click("Compare alternatives");
    await page.waitForFunction(() => window.requests.length === 4);
    const requests = await page.evaluate(() => window.requests);
    assert.ok(requests[0].includes("30289") && requests[0].includes("rejected"));
    assert.ok(requests[1].includes("30285") && requests[1].includes('"lb":3'));
    assert.ok(
      requests[2].includes("Borrow Flash") &&
        requests[2].includes("Keep my fixed support") &&
        requests[2].includes("Variant parent"),
    );
    assert.ok(requests[3].includes('"borrow":"30272"'));
  });
}

async function verifyCards(frame, plan) {
  const view = await frame.locator("article").evaluate(el => ({
    ids: [...el.querySelectorAll(".support-card")].map(b => b.title.split("#").at(-1)),
    scores: [...el.querySelectorAll(".personal-score dd")].map(cell => Number(cell.textContent.replaceAll(",", ""))),
    stats: [...el.querySelectorAll(".outcomes tbody tr")].map(row =>
      [...row.querySelectorAll("td")].slice(0, 4).map(cell => Number(cell.textContent))),
  }));
  assert.deepEqual(view.ids, plan.deck.map(c => c.support_id));
  if (plan.simulation) {
    const values = d => [d.mean, d.p10, d.p50, d.p90];
    assert.deepEqual(view.scores, values(plan.simulation.team_trials_points));
    assert.deepEqual(view.stats, ["speed", "stamina", "power", "guts", "wit", "skill_points"]
      .map(metric => values(plan.simulation.estimated_finish[metric])));
  }
}

async function roster({ frame, checkWidth }) {
  await frame.getByText("6 trainees · 24 decks", { exact: true }).waitFor();
  const tabs = frame.locator(".trainees button");
  assert.deepEqual(await tabs.evaluateAll(items => items.map(b => b.title)), [...rows.map(b => b.trainee.name), ""]);
  assert.equal(await tabs.nth(3).getAttribute("aria-pressed"), "true");
  await verifyCards(frame, rows[3]);
  await checkWidth();
}

async function images({ frame }) {
  await frame.locator(".support-card .art img:not(.type)").nth(5).waitFor();
  await frame.locator("main").evaluate(async el => {
    const imgs = [...el.querySelectorAll(".trainees .avatar img, .support-card .art img:not(.type)")];
    if (imgs.length !== 12) throw Error("Expected six avatars and six support images, got " + imgs.length);
    await Promise.all(imgs.map(img => img.decode()));
  });
}

widget("six trainees, 24 independent decks, all builds and report", { data: second }, async ctx => {
  const { page, frame, checkWidth, screenshot } = ctx;
  await roster(ctx);
  await images(ctx);
  await screenshot();
  const tabs = frame.locator(".trainees button"), plans = frame.locator(".plans button");
  for (const [i, row] of rows.entries()) {
    await tabs.nth(i).tap();
    assert.equal(await frame.locator("article").getAttribute("aria-label"), row.trainee.name);
    assert.equal(await plans.count(), 4);
    for (const [j, plan] of [row, ...row.variants].entries()) {
      await plans.nth(j).tap();
      assert.equal(await plans.nth(j).getAttribute("aria-pressed"), "true");
      await verifyCards(frame, plan);
      await images(ctx);
      await checkWidth();
    }
  }
  await tabs.last().tap();
  assert.equal(await frame.locator("article").count(), 6);
  await tabs.first().tap();
  assert.equal(await plans.last().getAttribute("aria-pressed"), "true");
  await verifyCards(frame, rows[0].variants[2]);
  await frame.getByRole("button", { name: "Download full Markdown report" }).tap();
  await page.waitForFunction(() => !!window.download);
  const report = await page.evaluate(() => window.download);
  assert.equal(report.mimeType, "text/markdown");
  for (const row of rows) assert.ok(report.text.includes("· #" + row.trainee.id));
  assert.deepEqual(await page.evaluate(() => window.calls), []);
});

widget("Global profile and static plan", { data: global, width: 390, theme: "light" }, async ({ frame }) => {
  await frame.locator("article").waitFor();
  assert.match(await frame.locator(".intro").innerText(), /Global/);
  assert.match(await frame.locator(".outcomes").innerText(), /No simulation/);
  await verifyCards(frame, global.structuredContent);
});

// Simulate a pre-0.15.1 delivery without the new inline backup. This makes
// dropping outer metadata or ignoring a late delta observable.
const earlierFormat = structuredClone(second);
delete earlierFormat.structuredContent.builds[0].trainee.lineup.previous_gzip;
for (const [name, options] of [
  ["structured only, no bridge", { data: structured(second), width: 320 }],
  ["cached single-tool input and mirrored buttons", { data: structured(legacy) }],
  ["near 900 KiB, only the structured copy fits", { data: large, width: 1280, theme: "light" }],
  ["nested native result preserves outer metadata", { data: earlierFormat, delivery: "wrapped" }],
  ["full then shortened echo before mount", { data: second, delivery: "echo" }],
]) {
  widget(name, options, async ctx => {
    await roster(ctx);
    if (options.delivery === "wrapped") await images(ctx);
    if (options.width === 1280 || options.delivery === "echo") await ctx.screenshot();
    const calls = await ctx.page.evaluate(() => window.calls);
    assert.ok(!calls.includes("build.restore_lineup"), "Unexpected restore with self-contained result");
  });
}

for (const delivery of ["split", "reverse"]) {
  widget("native deltas " + delivery, { data: earlierFormat, delivery }, async ctx => {
    // The first half alone cannot render the whole team. The second must recover it.
    await ctx.frame.getByRole("alert").waitFor();
    assert.equal(await ctx.frame.locator("article").count(), 0);
    await ctx.page.evaluate(() => window.finishDelivery());
    await roster(ctx);
    await images(ctx);
  });
}

widget("remount from saved state alone", { data: second, delivery: "state",
  state: { umaLineup: second._meta.lineup_ref, umaEarlierLineup: first._meta.lineup_ref },
  restores: [restoreFirst, restoreSecond] }, async ctx => {
  await roster(ctx);
  assert.equal(await ctx.page.evaluate(() => window.calls.filter(c => c === "build.restore_lineup").length), 2);
});

widget("an open first group accepts the linked result", {
  data: second, initial: first, delivery: "progress",
}, async ctx => {
  await ctx.frame.getByText("3 trainees · 12 decks", { exact: true }).waitFor();
  await ctx.page.evaluate(() => window.finishDelivery());
  await roster(ctx);
});

widget("a draft stays hidden until the final native delivery", {
  data: await fixture("completed"), initial: await fixture("draft"), delivery: "progress",
}, async ({ frame, page }) => {
  await frame.getByText(/Lineup draft · 1 of 2/).waitFor();
  assert.equal(await frame.locator("article").count(), 0);
  await page.evaluate(() => window.finishDelivery());
  await frame.getByText("2 trainees · 2 decks", { exact: true }).waitFor();
  await frame.locator(".trainees button").nth(1).tap();
  await verifyCards(frame, (await fixture("completed")).structuredContent.additional_builds[0]);
});

widget("blocked restore, retry reads newly available host data", { data: earlierFormat, delivery: "retry" }, async ctx => {
  await ctx.frame.getByRole("alert").waitFor();
  assert.equal(await ctx.frame.locator("article").count(), 0);
  await ctx.page.evaluate(() => window.recover());
  await ctx.frame.getByRole("button", { name: "Retry saved build" }).tap();
  await roster(ctx);
});

// Fetch the shipped reader itself. Rebuilding an old UI with today's schemas
// would hide breaking changes to nested fields and source identifiers.
const baseline = "6a401858a1caec95254d0bf0ca0482dd23b5f839"; // 0.14.2
const { commit: last } = previousReader(current);
for (const commit of new Set([baseline, last])) {
  const html = reader(commit);
  widget("cached " + commit.slice(0, 8) + " reads new results", { html, data: second }, roster);
  widget("cached " + commit.slice(0, 8) + " restores both groups", {
    html, data: { content: second.content }, restores: [restoreFirst, restoreSecond],
  }, roster);
}
