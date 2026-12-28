// Run with Playwright available and WIDGET_FIXTURE from the synthetic workflow test.
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const fixture = JSON.parse(await readFile(process.env.WIDGET_FIXTURE, "utf8"));
const html = await readFile("dist/ui/index.html", "utf8");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  for (const width of [320, 390, 760, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 880 }, hasTouch: true });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent(
      '<iframe style="border:none;width:100%;height:100vh"></iframe><style>body{margin:0}</style>',
    );
    await page.evaluate(
      ({ fixture, html }) => {
        window.requests = [];
        const iframe = document.querySelector("iframe");
        window.addEventListener("message", (e) => {
          const { id, method, params } = e.data;
          const send = (data) => iframe.contentWindow.postMessage({ jsonrpc: "2.0", ...data }, "*");
          if (method === "ui/initialize")
            send({
              id,
              result: {
                protocolVersion: params.protocolVersion,
                hostInfo: { name: "fixture", version: "1" },
                hostCapabilities: { message: { text: {} }, serverTools: {} },
                hostContext: { theme: "dark" },
              },
            });
          else if (method === "ui/notifications/initialized")
            send({ method: "ui/notifications/tool-result", params: fixture });
          else if (method === "ui/message") {
            window.requests.push(params.content[0].text);
            send({ id, result: {} });
          } else if (id != null) send({ id, result: { content: [], isError: true } });
        });
        iframe.srcdoc = html;
      },
      { fixture, html },
    );
    const f = page.frameLocator("iframe");
    const card = (i) => f.locator(".support-card").nth(i).tap();
    const click = (text) => f.getByText(text, { exact: true }).tap();
    const body = () => f.locator("body").innerText();
    const widthCheck = async () =>
      assert.ok(
        await f.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "page overflow " + width,
      );
    await card(2);
    await f.locator(".swap summary").tap();
    assert.match(await body(), /Considered and rejected/);
    assert.equal(await f.locator(".swap button").count(), 0);
    await widthCheck();
    await click("Ask why in chat");
    await card(5);
    await f.locator(".swap summary").tap();
    await click("Request swap in chat");
    await f.locator(".refine-cta").tap();
    await f.locator("textarea").fill("Keep my fixed support");
    await click("Borrow Flash");
    await card(0);
    await f.locator(".swap summary").tap();
    await f.locator(".deck-metrics summary").tap();
    await widthCheck();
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
    assert.deepEqual(errors, []);
    console.log(width, "px, touch, variant, comparison states and four host messages OK");
    await page.close();
  }
} finally {
  await browser.close();
}
