// Run from mcp-server after the build. Never point tests at a running tunnel.
import assert from "node:assert/strict";
import { previousReader } from "./widget-history.mjs";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const mode = process.argv[2] ?? "test";
assert.ok(["test", "check", "stage"].includes(mode));
const plugin = resolve("../plugin-package/uma-build-advisor");
const packaged = join(plugin, "mcp-server/dist");
const files = ["index.js", "ui/index.html"];
const candidate = await Promise.all(files.map(file => readFile(join("dist", file))));
async function compare(dir) {
  for (const [i, file] of files.entries()) {
    assert.ok(candidate[i].equals(await readFile(join(dir, file))),
      "The checked build differs from " + join(dir, file) + ". Rebuild and run pnpm release:stage before shipping.");
  }
}
if (mode !== "test") {
  const version = async file => JSON.parse(await readFile(file, "utf8")).version;
  const candidateVersion = await version("package.json");
  assert.equal(candidateVersion, await version(join(plugin, "plugin.json")), "Plugin version mismatch");
  assert.notEqual(candidateVersion, previousReader(candidate[1].toString()).version,
    "Changed widget HTML needs a new release version and cache address");
}
if (mode === "check") await compare(packaged);

const dir = await mkdtemp(join(tmpdir(), "uma-widget-"));
const env = { ...process.env, WIDGET_CASES_DIR: dir,
  TEST_BUNDLE: mode === "check" ? join(packaged, "index.js") : resolve("dist/index.js") };
function run(suite, browser) {
  const result = spawnSync(process.execPath, ["--test", "test/" + suite + ".mjs"], {
    env: browser ? { ...env, WIDGET_BROWSER: browser } : env, stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(suite + " failed. Synthetic fixtures retained at " + dir);
}
for(const suite of ["adaptive","calibration","inheritance","rating","racing","jp-outings"]) run(suite);
run("workflow");
assert.ok(candidate[1].equals(await readFile(join(dir, "widget.html"))), "MCP served a different widget");
run("replay");
const engines = mode === "stage" ? ["chromium", "webkit"] : [process.env.WIDGET_BROWSER ?? "chromium"];
for (const engine of engines) run("widget", engine);

// A concurrent build must never replace what the browser actually tested.
await compare("dist");
if (mode === "stage") {
  // Stage the UI first. The server already emits replies older UIs accept.
  for (const i of [1, 0]) {
    const target = join(packaged, files[i]);
    const temp = target + "." + process.pid + ".next";
    try {
      await writeFile(temp, candidate[i], { flag: "wx" });
      await rename(temp, target);
    } finally { await rm(temp, { force: true }); }
  }
}
if (mode !== "test") await compare(packaged);
await rm(dir, { recursive: true, force: true });
console.log("MCP Build View passed", mode, "with", engines.join(" and "));
