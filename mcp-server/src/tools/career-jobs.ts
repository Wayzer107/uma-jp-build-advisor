import { design, advance, Refine, type JobPlan } from "./refine.js";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { Career, prepare, runChunk, report, type Prepared, type Sample } from "./career.js";

export const Queue = Career.extend({ runs_per_deck: z.number().int().min(10).max(5000) });
export const JobId = z.object({ job_id: z.string().uuid() }).strict();
const dir = join(homedir(), ".local", "state", "uma-build-advisor", "jobs-v1");
const pid = join(dir, "worker.pid");
const active = "state IN ('queued','running')";
let db: DatabaseSync;
async function connect() {
  if (!db) {
    const { DatabaseSync } = await import("node:sqlite");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const conn = new DatabaseSync(join(dir, "private.sqlite"));
    conn.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, created INTEGER, changed INTEGER,state TEXT,plan TEXT,done INTEGER,total INTEGER,result TEXT);
 CREATE TABLE IF NOT EXISTS chunks(job TEXT, start INTEGER, samples TEXT, PRIMARY KEY(job,start));`);
    db = conn;
  }
  return db;
}
function online() {
  try {
    const n = Number(readFileSync(pid, "utf8"));
    if (!Number.isInteger(n) || n < 2) return false;
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}
function transaction<T>(d: DatabaseSync, f: () => T) {
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = f();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}
export async function enqueue(config: AdvisorConfig, input: z.infer<typeof Queue>) {
  if (!online()) throw Error("Background worker offline. Short simulations remain available.");
  return submit(await prepare(config, input), input.runs_per_deck * input.decks.length);
}
export async function refine(config: AdvisorConfig, x: z.infer<typeof Refine>) {
  const { plan, total } = await design(config, x);
  return submit(plan, total);
}
async function submit(plan: JobPlan, total: number) {
  if (!online()) throw Error("Background worker offline.");
  const d = await connect();
  const id = transaction(d, () => {
    const text = JSON.stringify({ ...plan, input: { ...plan.input, constraints: undefined } });
    if (text.length > 200000) throw Error("Request too large.");
    const match = d.prepare("SELECT id FROM jobs WHERE " + active + " AND plan=?").get(text);
    if (match) return String(match.id);
    if (Number(d.prepare("SELECT count(*) AS n FROM jobs WHERE " + active).get()?.n) >= 4)
      throw Error("Queue full. Check active jobs before retrying.");
    const key = randomUUID();
    const now = Date.now();
    d.prepare("INSERT INTO jobs VALUES(?,?,?,'queued',?,0,?,NULL)").run(key, now, now, text, total);
    return key;
  });
  return status(id);
}
export async function status(id?: string) {
  const d = await connect();
  const fields =
    "id AS job_id,state,done AS completed_careers,total AS requested_careers,datetime(created/1000,'unixepoch') AS created_utc,datetime(changed/1000,'unixepoch') AS updated_utc";
  if (!id)
    return {
      worker_online: online(),
      jobs: d.prepare("SELECT " + fields + " FROM jobs ORDER BY created DESC LIMIT 20").all(),
    };
  const row = d.prepare("SELECT " + fields + ",result FROM jobs WHERE id=?").get(id);
  if (!row) throw Error("Unknown or expired job. Results are retained for 24 hours.");
  const { result, ...summary } = row;
  return { ...summary, worker_online: online(), result: result ? JSON.parse(String(result)) : undefined };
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
  finish(d, id, "cancelled");
  return status(id);
}
async function step(d: DatabaseSync) {
  const row = d.prepare("SELECT * FROM jobs WHERE " + active + " ORDER BY changed, rowid LIMIT 1").get();
  if (!row) return false;
  const id = String(row.id);
  try {
    const plan = JSON.parse(String(row.plan)) as JobPlan;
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
      error: /^(Unsupported JP|Missing career|Career batch|Local career)/.test(message)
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
      d.prepare("DELETE FROM jobs WHERE NOT (" + active + ") AND changed<?").run(Date.now() - 86400000);
      cleanup = Date.now() + 60000;
    }
    if (!(await step(d))) await delay(1500);
    else await delay(350);
  }
}
