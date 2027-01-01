import { createHash } from "node:crypto";
import { z } from "zod";
import { ReportJobs, ReportTables, type BuildInput, type BuildRecommendation, type Plan } from "../types/recommendation.js";
import { labels, stats, raceTarget, SimulationInput, Summary, type Outcome, type SimulationRequest } from "../types/finish.js";
import { sources } from "../types/activation-sources.js";
import { status } from "./career-jobs.js";

const staticRequest = z.object({ unsimulated_reason: z.string().trim().min(1) }).strict();
const compatibility = z.union([staticRequest, z.array(z.union([SimulationInput, staticRequest])).min(1).max(7)]);
const reportSchema = z.object({
  server: z.literal("ja"), trainee_id: z.string(), scenario_id: z.literal("15"),
  runs_per_deck: z.number(), objective: z.string().optional(),
  rarity: Summary.shape.rarity, awakening: Summary.shape.awakening, factors: Summary.shape.factors,
  event_model: z.object({
    engine: z.string().optional(),
    race_target: raceTarget.extend({ team_trials: z.record(z.string(), z.unknown()).optional() }).optional(),
  }).optional(),
  activation_model: Summary.shape.activation_model.unwrap().extend({ gaps: z.array(z.unknown()).optional() }).optional(),
  decks: z.array(z.object({
    label: Summary.shape.deck_label,
    team_trials_points: Summary.shape.team_trials_points,
    cards: z.array(z.object({
      support_id: z.string(), limit_break: z.number().int(), borrowed: z.boolean(),
    })).length(6),
    estimated_finish: z.unknown(),
  })),
});

// Keep the report's shared bibliography out of every deck. A different or
// older bibliography is never silently replaced by the current one.
function compactModel(model: z.infer<typeof reportSchema>["activation_model"]) {
  if (!model) return;
  const { gaps, ...compact } = model;
  if (gaps) compact.gap_count = gaps.length;
  if (compact.sources?.length === sources.length && compact.sources.every((s, i) => s === sources[i])) {
    compact.source_set = "jp-v2";
    delete compact.sources;
  }
  return compact;
}

function jobContext(job: z.infer<typeof reportSchema>, deck: z.infer<typeof reportSchema>["decks"][number]) {
  const target = job.event_model?.race_target;
  const points = deck.team_trials_points;
  if (points && target) {
    // Explicit zeroes are valid inputs. Never infer absence from a zero score.
    const trial = target.team_trials ?? {};
    const fields = {
      unique: "unique", place_probabilities: "finish", start_dash: "start",
      mid_position: "mid position", late_position: "late position", ace: "ace",
      other_personal_bonus_percent: "other bonus", team_win: "team win",
    };
    points.omitted = Object.entries(fields).filter(([key]) =>
      trial[key] == null && !(key === "unique" && (points.unique_skill_id || points.unique_basis))
    ).map(([, label]) => label);
  }
  return {
    deck_label: deck.label,
    reference_label: job.decks[0].label ?? "first deck",
    race_target: target && raceTarget.parse(target),
    rarity: job.rarity, awakening: job.awakening, factors: job.factors,
    activation_model: compactModel(job.activation_model),
    team_trials_points: points,
  };
}

export async function completed(id: string) {
  const job = await status(id);
  if (!("result" in job) || !("state" in job) || job.state !== "completed" || !job.result)
    throw Error("Use a completed career job.");
  const confirmation = job.result.confirmation;
  const raw = confirmation ?? job.result;
  const report = reportSchema.safeParse(raw);
  if (!report.success) throw Error("The job has no supported JP scenario 15 career report.");
  // Compare full conditions (including overrides) across jobs, without
  // copying long skill lists into the view. Gaps vary with the support pool.
  const setup = [raw.server, raw.trainee_id, raw.scenario_id, raw.rarity, raw.awakening,
    raw.factors, raw.objective, raw.policy_multipliers, raw.source, raw.model, raw.base_caps,
    raw.event_model?.engine, raw.event_model?.version, raw.event_model?.revision,
    raw.event_model?.race_target, raw.activation_model?.version, raw.activation_model?.course_basis];
  const canonical = JSON.stringify(setup, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const setup_id = createHash("sha256").update(canonical).digest("base64url").slice(0, 22);
  return { ...report.data, optimization:job.result.optimization, request:job.result.request, setup_id, stage: confirmation ? "confirmation" as const : "batch" as const };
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
  let preferences = row.constraints?.preferences ?? [];
  for (const key of ["report_jobs", "report_tables"] as const) {
    const encoded = preferences.filter(p => p.startsWith(key + "="));
    if (!encoded.length) continue;
    if (encoded.length !== 1 || row[key]) throw Error("Supply " + key + " once.");
    try {
      const value = JSON.parse(encoded[0].slice(key.length + 1));
      if (key === "report_jobs") row.report_jobs = ReportJobs.parse(value);
      else row.report_tables = ReportTables.parse(value);
    } catch { throw Error("Invalid " + key + " JSON. Supply one array matching the presentation schema."); }
    preferences = preferences.filter(p => !p.startsWith(key + "="));
    row.constraints = { ...row.constraints, preferences };
  }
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
    if (!("job_id" in input)) return { ...input, activation_model: compactModel(input.activation_model) };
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
    return { ...summary.data, ...jobContext(job, matches[0]), job_id: input.job_id, setup_id: job.setup_id,
      objective: job.objective, engine: job.event_model?.engine, stage: job.stage };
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
