import { competitiveSearch } from "./search-guidance.js";
import { advanceOptimization } from "./optimization.js";
import { search } from "./deck-search.js";
import { screen, type Setting } from "./screen.js";
import { design, advance, Refine, type JobPlan } from "./refine.js";
import { randomUUID } from "node:crypto";
import { dir, active, connect, transaction, prune, experiment, ownerKey } from "./reuse.js";
import { loadConfig, type AdvisorConfig } from "../config.js";
import { join } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { Career, readRaceTarget, policies, prepare, runChunk, report, type Sample } from "./career.js";
import { PRESENT_BUILD } from "./presentation-guidance.js";

export const Queue = Career.extend({ runs_per_deck: z.number().int().min(10).max(5000) });
export const JobId = z.object({ job_id: z.string().uuid() }).strict();
const pid = join(dir, "worker.pid");
export function online() {
  try {
    const n = Number(readFileSync(pid, "utf8"));
    if (!Number.isInteger(n) || n < 2) return false;
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}
export async function enqueue(config: AdvisorConfig, input: z.infer<typeof Queue>) {
  return submit(config, await prepare(config, input), input.runs_per_deck * input.decks.length);
}
export async function refine(config: AdvisorConfig, x: z.infer<typeof Refine>) {
  x = readRaceTarget(x);
  // An explicit legacy study retains its exact sample sizes and proposals.
  // Independently audit all SSR alternatives before combining its changes.
  const audit = await screen(config, {
    server: x.server,
    trainee_id: x.trainee_id,
    scenario_id: x.scenario_id,
    rarity: x.rarity,
    awakening: x.awakening,
    objective: x.objective ?? "default",
    factors: x.factors,
    constraints: x.constraints,
    race_target: (x.race_target ?? {}) as Setting["race_target"],
    rental_lb: x.baseline.cards.find((c) => c.borrowed)?.limit_break ?? 4,
    inspect_ids: [],
    simulation_budget: 0,
    runs_per_deck: 20,
    reserve_sp: x.race_target?.reserve_sp ?? 0,
    relevant_only: false,
  });
  const { plan, total } = await design(config, x);
  const baseline = x.baseline.cards.map((p) =>
    audit.cards.find((c) => c.id === p.support_id && c.rental === !!p.borrowed),
  );
  const alternatives =
    audit.coverage.complete && baseline.every((c) => c !== undefined)
      ? search(audit, true).review(baseline)
      : undefined;
  return {
    automatic_search: competitiveSearch(plan.input),
    ...(await submit(config, plan, total)),
    ssr_screening: audit.coverage,
    analytical_alternatives: alternatives,
    scope:
      "Explicit study only. Analytical alternatives are not simulated by this job. Use automatic_search for the full optimizer via build.queue_careers.",
  };
}
async function submit(config: AdvisorConfig, plan: JobPlan, total: number) {
  const { d, match, record } = await experiment(config, plan, {
    weights: policies[plan.input.objective ?? "default"],
  });
  const { id, reused } = transaction(d, () => {
    const text = JSON.stringify({ ...plan, input: { ...plan.input, constraints: undefined } });
    if (text.length > 600000) throw Error("Request too large.");
    const prior = match();
    if (prior) return { id: String(prior.id), reused: true };
    if (!online()) throw Error("Background worker offline.");
    if (Number(d.prepare("SELECT count(*) AS n FROM jobs WHERE " + active).get()?.n) >= 4)
      throw Error("Queue full. Check active jobs before retrying.");
    const key = randomUUID();
    const now = Date.now();
    d.prepare("INSERT INTO jobs VALUES(?,?,?,'queued',?,0,?,NULL)").run(key, now, now, text, total);
    record(key);
    return { id: key, reused: false };
  });
  return { ...(await status(id)), reused };
}
export async function status(id?: string) {
  const d = await connect();
  const fields =
    "id AS job_id,state,done AS completed_careers,total AS requested_careers,datetime(created/1000,'unixepoch') AS created_utc,datetime(changed/1000,'unixepoch') AS updated_utc";
  const owner = ownerKey((await loadConfig()).config, "ja");
  const visible =
    " AND (id NOT IN (SELECT id FROM experiments) OR id IN (SELECT id FROM experiments WHERE owner=?)) AND (" +
    active +
    " OR changed>=? - CASE WHEN state='completed' THEN 2592000000 ELSE 86400000 END)";
  if (!id)
    return {
      worker_online: online(),
      jobs: d
        .prepare("SELECT " + fields + " FROM jobs WHERE 1" + visible + " ORDER BY created DESC LIMIT 20")
        .all(owner, Date.now()),
    };
  const row = d
    .prepare("SELECT " + fields + ",result FROM jobs WHERE id=?" + visible)
    .get(id, owner, Date.now());
  if (!row) throw Error("Unknown or expired job. Completed results last up to 30 days.");
  const { result, ...summary } = row;
  return {
    ...summary,
    interpretation:
      "Original inputs and labels. Revalidate against current catalog and collection before applying historical results.",
    worker_online: online(),
    presentation: row.state === "completed" ? PRESENT_BUILD : undefined,
    result: result ? JSON.parse(String(result)) : undefined,
  };
}
function finish(d: DatabaseSync, id: string, state: string, result?: unknown) {
  transaction(d, () => {
    d.prepare("UPDATE jobs SET state=?,plan=NULL,changed=?,result=? WHERE id=? AND " + active).run(
      state,
      Date.now(),
      result ? JSON.stringify(result) : null,
      id,
    );
    d.prepare("DELETE FROM chunks WHERE job=?").run(id);
  });
}
export async function cancel(id: string) {
  const d = await connect();
  await status(id);
  finish(d, id, "cancelled");
  return status(id);
}
async function step(d: DatabaseSync) {
  const row = d.prepare("SELECT * FROM jobs WHERE " + active + " ORDER BY changed, rowid LIMIT 1").get();
  if (!row) return false;
  const id = String(row.id);
  try {
    const payload = JSON.parse(String(row.plan));
    if (payload.adaptive) {
      const { config } = await loadConfig();
      const scope = d.prepare("SELECT owner FROM experiments WHERE id=?").get(id);
      if (scope?.owner !== ownerKey(config, "ja")) throw Error("Stale optimizer owner");
      const partial = d.prepare("SELECT samples FROM chunks WHERE job=?").get(id);
      const out = await advanceOptimization(
        config,
        payload,
        partial ? JSON.parse(String(partial.samples)) : [],
      );
      transaction(d, () => {
        if (
          !d
            .prepare(
              "UPDATE jobs SET state=?,done=done+?,changed=?,plan=?,result=? WHERE id=? AND done=? AND " +
                active,
            )
            .run(
              out.result ? "completed" : "running",
              out.added,
              Date.now(),
              out.result ? null : JSON.stringify(payload),
              out.result ? JSON.stringify(out.result) : null,
              id,
              row.done,
            ).changes
        )
          return;
        d.prepare("DELETE FROM chunks WHERE job=?").run(id);
        if (out.partial.length)
          d.prepare("INSERT INTO chunks VALUES(?,?,?)").run(id, 0, JSON.stringify(out.partial));
      });
      return true;
    }
    const plan = payload as JobPlan;
    if (plan.study) {
      if (!d.prepare("UPDATE jobs SET state='running' WHERE id=? AND " + active).run(id).changes) return true;
      const rows = d.prepare("SELECT samples FROM chunks WHERE job=? ORDER BY start").all(id);
      const out = await advance(
        plan,
        rows.map((r) => JSON.parse(String(r.samples))),
      );
      if ("result" in out) {
        if (row.done !== row.total) throw Error("Incomplete study");
        finish(d, id, "completed", out.result);
      } else {
        transaction(d, () => {
          if (
            d
              .prepare("UPDATE jobs SET state='running',done=done+?,changed=? WHERE id=? AND " + active)
              .run(out.added, Date.now(), id).changes
          ) {
            d.prepare("INSERT INTO chunks VALUES(?,?,?)").run(id, row.done, JSON.stringify(out.chunk));
          }
        });
      }
      return true;
    }
    const count = plan.decks.length;
    const remaining = Number(row.total) - Number(row.done);
    if (remaining > 0) {
      if (!d.prepare("UPDATE jobs SET state='running' WHERE id=? AND " + active).run(id).changes) return true;
      const runs = Math.floor(Math.min(120, remaining) / count);
      const samples = await runChunk(plan, runs, true);
      transaction(d, () => {
        if (
          d
            .prepare("UPDATE jobs SET done=done+?,changed=? WHERE id=? AND " + active)
            .run(runs * count, Date.now(), id).changes
        ) {
          d.prepare("INSERT INTO chunks VALUES(?,?,?)").run(id, row.done, JSON.stringify(samples));
        }
      });
      if (remaining > runs * count) return true;
    }
    const all: Sample[][] = plan.decks.map(() => []);
    for (const chunk of d.prepare("SELECT samples FROM chunks WHERE job=? ORDER BY start").iterate(id)) {
      const samples: Sample[][] = JSON.parse(String(chunk.samples));
      samples.forEach((xs, i) => all[i].push(...xs));
    }
    if (all.some((a) => a.length !== plan.input.runs_per_deck)) throw Error("Incomplete batch");
    finish(d, id, "completed", report(plan, all));
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (message.includes("simulator busy")) {
      await delay(2000);
      return true;
    }
    finish(d, id, "failed", {
      error:
        /^(Stale optimizer|Incomplete SSR|Competitive simulation|No matching JP|Unsupported JP|Missing career|Career batch|Local career)/.test(
          message,
        )
          ? message
          : "Unable to complete all simulation chunks.",
    });
  }
  return true;
}
export async function runWorker() {
  const d = await connect();
  writeFileSync(pid, String(process.pid), { mode: 0o600 });
  let cleanup = 0;
  for (;;) {
    if (Date.now() > cleanup) {
      transaction(d, () => prune(d));
      cleanup = Date.now() + 60000;
    }
    if (!(await step(d))) await delay(1500);
    else await delay(350);
  }
}
