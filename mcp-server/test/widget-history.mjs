import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const root = "plugin-package/uma-build-advisor";
const path = root + "/mcp-server/dist/ui/index.html";
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
export const reader = commit => git("show", commit + ":" + path);

// Before staging a change HEAD is the previous reader. After committing that
// exact HTML (including in CI) the previous reader is one UI change earlier.
export function previousReader(current) {
  const commits = git("log", "-2", "--format=%H", "--", "../" + path).trim().split("\n");
  const commit = commits[reader("HEAD") === current ? 1 : 0];
  assert.ok(commit, "Cached reader tests require Git history. Fetch full history before running.");
  const version = JSON.parse(git("show", commit + ":" + root + "/plugin.json")).version;
  return { commit, version };
}
