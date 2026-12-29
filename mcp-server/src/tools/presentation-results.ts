import { z } from "zod";
import type { BuildInput, BuildRecommendation, Plan } from "../types/recommendation.js";
import { labels, stats, SimulationInput, Summary, type Outcome, type SimulationRequest } from "../types/finish.js";
import { status } from "./career-jobs.js";

const staticRequest = z.object({ unsimulated_reason: z.string().trim().min(1) }).strict();
const compatibility = z.union([staticRequest, z.array(z.union([SimulationInput, staticRequest])).min(1).max(7)]);
const reportSchema = z.object({
  server: z.literal("ja"), trainee_id: z.string(), scenario_id: z.literal("15"),
  runs_per_deck: z.number(), objective: z.string().optional(),
  event_model: z.object({ engine: z.string().optional() }).optional(),
  decks: z.array(z.object({
    cards: z.array(z.object({
      support_id: z.string(), limit_break: z.number().int(), borrowed: z.boolean(),
    })).length(6),
    estimated_finish: z.unknown(),
  })),
});

async function completed(id: string) {
  const job = await status(id);
  if (!("result" in job) || !("state" in job) || job.state !== "completed" || !job.result)
    throw Error("Use a completed career job.");
  const confirmation = job.result.confirmation;
  const report = reportSchema.safeParse(confirmation ?? job.result);
  if (!report.success) throw Error("The job has no supported JP scenario 15 career report.");
  return { ...report.data, stage: confirmation ? "confirmation" as const : "batch" as const };
}

function checkGoals(label: string, goals: BuildInput["stat_priorities"]) {
  const normalized = goals.map(g => g.name.trim().toLowerCase());
  const missing = stats.filter(s => !normalized.includes(s));
  if (missing.length || goals.length !== stats.length)
    throw Error(label + " requires each stat exactly once. Missing " + missing.map(s => labels[s]).join(", "));
  return stats.map(key => ({ ...goals[normalized.indexOf(key)], name: labels[key] }));
}

// Older descriptors only expose preferences. Decode before rendering or
// storing the proposal. Never silently accept a shorter list of alternatives.
export function prepareResults(row: BuildInput) {
  const plans = [row, ...(row.variants ?? [])];
  const prefix = "simulations=";
  const preferences = row.constraints?.preferences ?? [];
  const encoded = preferences.filter(p => p.startsWith(prefix));
  if (encoded.length) {
    if (encoded.length !== 1 || row.unsimulated_reason || plans.some(p => p.simulation || p.unsimulated_reason))
      throw Error("Supply simulations once, using fields or a single simulations= preference.");
    const json = encoded[0].slice(prefix.length);
    let parsed;
    try { parsed = json.length <= 64000 && JSON.parse(json); }
    catch { throw Error("Invalid simulations= JSON."); }
    const result = compatibility.safeParse(parsed);
    if (!result.success) throw Error("Expected simulations= followed by a JSON array of job references or complete finish summaries, or an object with unsimulated_reason.");
    if (Array.isArray(result.data)) {
      if (result.data.length !== plans.length) throw Error("Supply one simulation per deck, primary first.");
      result.data.forEach((s, i) => {
        if ("unsimulated_reason" in s) {
          if (!i) throw Error("A mixed comparison requires a simulated primary deck.");
          plans[i].unsimulated_reason = s.unsimulated_reason;
        } else plans[i].simulation = s;
      });
    } else row.unsimulated_reason = result.data.unsimulated_reason;
    row.constraints = { ...row.constraints, preferences: preferences.filter(p => !p.startsWith(prefix)) };
  }
  for (const [i, p] of plans.entries()) {
    const label = i ? "Variant " + i : "Primary";
    if (p.stat_priorities) p.stat_priorities = checkGoals(label, p.stat_priorities);
    if ((row.unsimulated_reason || p.unsimulated_reason) && p.simulation) throw Error(label + " cannot be both simulated and untested.");
    if (!row.unsimulated_reason && !p.unsimulated_reason && !p.simulation)
      throw Error(label + " needs its own simulation. Use {job_id} or {runs_per_deck, estimated_finish} for every deck. For static plans explain unsimulated_reason. Cached tools can use constraints.preferences simulations=[...] or simulations={\"unsimulated_reason\":\"...\"}.");
  }
}

export function resultResolver() {
  const jobs = new Map<string, Awaited<ReturnType<typeof completed>>>();
  async function resolve(input: SimulationRequest, build: BuildRecommendation, plan: Plan): Promise<Outcome> {
    if (!("job_id" in input)) return input;
    const job = jobs.get(input.job_id) ?? await completed(input.job_id);
    jobs.set(input.job_id, job);
    if (build.server !== job.server || build.trainee.id !== job.trainee_id)
      throw Error("Career job belongs to a different server or trainee.");
    const matches = job.decks.filter(d => plan.deck.every(slot => d.cards.some(c =>
      c.support_id === slot.support_id && c.limit_break === slot.limit_break && c.borrowed === (slot.owned === false)
    )));
    if (matches.length !== 1)
      throw Error("Expected one exact match for all six support IDs, LB stages and rental in the completed job or its confirmation. Screening means alone lack percentiles.");
    const summary = Summary.safeParse({ runs_per_deck: job.runs_per_deck, estimated_finish: matches[0].estimated_finish });
    if (!summary.success) throw Error("Incomplete finish results. Check all five stats, gross SP and ordered P10/P50/P90.");
    return { ...summary.data, job_id: input.job_id, objective: job.objective, engine: job.event_model?.engine, stage: job.stage };
  }
  return async (input: BuildInput, build: BuildRecommendation) => {
    const requests = [input, ...(input.variants ?? [])];
    for (const [i, p] of [build, ...(build.variants ?? [])].entries()) {
      const request = requests[i].simulation;
      if (!request) continue;
      try { p.simulation = await resolve(request, build, p); }
      catch (error) { throw Error((i ? "Variant " + i : "Primary") + " — " + String(error)); }
    }
  };
}
