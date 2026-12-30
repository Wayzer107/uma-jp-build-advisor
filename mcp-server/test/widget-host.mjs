// A small MCP Apps host. Only the transport is simulated. The iframe runs
// the registered, bundled widget and receives actual server responses.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { after, test } from "node:test";

const dir = process.env.WIDGET_CASES_DIR;
assert.ok(dir, "Use pnpm test to generate isolated MCP presentations and run the browser checks.");
export const fixture = async name => JSON.parse(await readFile(join(dir, name + ".json"), "utf8"));
export const current = await readFile(join(dir, "widget.html"), "utf8");
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const engine = process.env.WIDGET_BROWSER ?? "chromium";
assert.ok(["chromium", "webkit"].includes(engine), "Expected chromium or webkit");
const system = !existsSync(chromium.executablePath()) && existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined;
const browser = engine === "webkit" ? await webkit.launch() :
  await chromium.launch({ executablePath: process.env.CHROMIUM || system });
after(() => browser.close());

function startHost(json) {
  const { html, data, theme, restores, delivery, state, initial } = JSON.parse(json);
  const frame = document.querySelector("iframe");
  const send = msg => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...msg }, "*");
  window.pushResult = (params = data) => send({ method: "ui/notifications/tool-result", params });
  window.requests = [];
  window.calls = [];
  window.restores = restores;
  const delta = globals => {
    const win = frame.contentWindow;
    win.dispatchEvent(new win.CustomEvent("openai:set_globals", { detail: { globals } }));
  };
  window.addEventListener("message", event => {
    if (event.source !== frame.contentWindow) return;
    const { id, method, params } = event.data;
    const reply = result => send({ id, result });
    if (method === "ui/initialize") {
      window.appInfo = params.appInfo;
      reply({ protocolVersion: params.protocolVersion, hostInfo: { name: "test", version: "1" },
        hostCapabilities: { message: { text: {} }, serverTools: {}, downloadFile: {} }, hostContext: { theme } });
    } else if (method === "ui/notifications/initialized") {
      const win = frame.contentWindow;
      win.openai = { widgetState: state, setWidgetState(value) { this.widgetState = value; } };
      const toolOutput = data.structuredContent, toolResponseMetadata = data._meta;
      if (delivery === "wrapped") {
        // Older deliveries put all artwork and the first group outside the nested result.
        Object.assign(win.openai, { toolOutput: { structuredContent: toolOutput, content: data.content }, toolResponseMetadata });
        window.pushResult({ content: [] });
      } else if (delivery === "progress") {
        window.pushResult(initial);
        window.finishDelivery = () => delta({ toolOutput, toolResponseMetadata });
      } else if (delivery === "split" || delivery === "reverse") {
        // Event-only deltas. Do not silently fill in missing values on window.openai.
        const chunks = [{ toolOutput }, { toolResponseMetadata }];
        if (delivery === "reverse") chunks.reverse();
        delta(chunks[0]);
        window.finishDelivery = () => delta(chunks[1]);
      } else if (delivery === "echo") {
        window.pushResult();
        const shortened = structuredClone(data);
        shortened.structuredContent.builds[0].variants.pop();
        window.pushResult(shortened);
        window.pushResult({ content: [] });
      } else if (delivery === "state") {
        window.pushResult({ content: [] });
      } else if (delivery === "retry") {
        window.pushResult({ content: data.content });
        window.recover = () => Object.assign(win.openai, { toolOutput, toolResponseMetadata });
      } else window.pushResult();
    } else if (method === "ui/message") {
      window.requests.push(params.content[0].text);
      reply({});
    } else if (method === "ui/download-file") {
      window.download = params.contents[0].resource;
      reply({});
    } else if (method === "tools/call") {
      window.calls.push(params.name);
      const saved = window.restores.find(r => params.name === "build.restore_lineup" &&
        r._meta.lineup_ref.id === params.arguments.id && r._meta.lineup_ref.server === params.arguments.server);
      if (saved) reply(saved);
      else send({ id, error: { code: -32601, message: "Unavailable in this host" } });
    } else if (id != null) reply({});
  });
  frame.srcdoc = html;
}

export async function layout(frame, width) {
  const doc = await frame.locator("html").evaluate(el => ({
    width: el.clientWidth, overflow: el.scrollWidth - el.clientWidth,
    overlay: !!el.querySelector("vite-error-overlay, nextjs-portal, #webpack-dev-server-client-overlay"),
    alert: el.querySelector('[role="alert"]')?.textContent,
  }));
  assert.equal(doc.width, width);
  assert.ok(doc.overflow <= 1, "Widget overflows by " + doc.overflow + " px");
  assert.ok(!doc.overlay && !doc.alert, doc.alert ?? "Framework error overlay");
}

export function widget(name, options, verify) {
  const { width = 390, theme = "dark", html = current, restores = [], ...input } = options;
  test([engine, width, name].join(" · "), { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width, height: 880 }, hasTouch: true, locale: "en-US", colorScheme: theme });
    const frame = page.frameLocator("iframe");
    const problems = [];
    page.setDefaultTimeout(12_000);
    page.on("pageerror", e => problems.push(e.message));
    page.on("console", msg => {
      if (["error", "warning"].includes(msg.type())) problems.push(msg.text().slice(0, 500));
    });
    await page.route(/^https?:/, route => {
      problems.push("Unexpected network request " + route.request().url().slice(0, 180));
      return route.abort();
    });
    const capture = async (label, folder) => {
      if (!folder) return;
      await mkdir(folder, { recursive: true });
      const file = [engine, width, name.replace(/[^a-z0-9]+/gi, "-"), label].join("-") + ".png";
      await page.screenshot({ path: join(folder, file), animations: "disabled" });
    };
    try {
      await page.setContent('<style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style><iframe title="Build View"></iframe>');
      await page.evaluate(startHost, JSON.stringify({ html, theme, restores, ...input }));
      await frame.locator("main").waitFor();
      assert.equal(await frame.locator("title").textContent(), "Umamusume Build Advisor");
      await verify({ page, frame, checkWidth: () => layout(frame, width),
        screenshot: () => capture("initial", process.env.WIDGET_SCREENSHOTS) });
      if (html === current) assert.equal(await page.evaluate(() => window.appInfo.version), version);
      await layout(frame, width);
      assert.deepEqual(problems, []);
    } catch (error) {
      const folder = process.env.WIDGET_FAILURES ?? join(dir, "failures");
      await capture("failed", folder).catch(() => {});
      const message = await frame.locator("main").innerText({ timeout: 1000 }).catch(() => "No widget content");
      console.error("Widget failure", name, folder, problems, message.slice(0, 350));
      throw error;
    } finally {
      await page.close();
    }
  });
}
