import { z } from "zod";
import { sources, originalSources } from "./activation-sources.js";

export const stats = ["speed", "stamina", "power", "guts", "wit"] as const;
export const metrics = [...stats, "skill_points"] as const;
export const labels = {
  speed: "Speed", stamina: "Stamina", power: "Power", guts: "Guts", wit: "Wit", skill_points: "Gross SP",
};
const value = z.number().finite().nonnegative();
const probability = value.max(1);
const name = z.string().trim().min(1).max(120);
const distribution = z.object({ mean: value, p10: value, p50: value, p90: value })
  .refine(d => d.p10 <= d.p50 && d.p50 <= d.p90, "Expected P10 ≤ P50 ≤ P90.");
const comparison = distribution.safeExtend({
  delta: z.number().finite().optional(),
  delta_se: value.optional(),
}).refine(d => d.delta_se == null || d.delta != null, "A sampling error needs its matching delta.");

// Preserve the simulator's signed deltas, including zero. Rounding already
// happened in the report, so displayed means cannot recover those deltas.
export const Finish = z.object({
  speed: distribution, stamina: distribution, power: distribution,
  guts: distribution, wit: distribution, skill_points: comparison,
}).strict();
const points = comparison.safeExtend({
  mean_sp_spent: value.optional(),
  mean_event_golds_new: value.optional(),
  mean_wit_roll: probability.optional(),
  unique_basis: name.optional(),
  unique_activation: probability.optional(),
  unique_skill_id: z.string().regex(/^\d+$/).optional(),
  bonus_percent: value.optional(),
  team_win_separate: value.optional(),
  omitted: z.array(name).max(16).optional(),
});
const activation = z.object({
  version: name.optional(),
  course_basis: name.optional(),
  courses: value.int().optional(),
  sample_races: value.int().optional(),
  gap_count: value.int().optional(),
  fallback_count: value.int().optional(),
  source_set: z.enum(["jp-v1", "jp-v2"]).optional(),
  sources: z.array(z.string().url().startsWith("https://").max(500)).max(12).optional(),
});
export const raceTarget = z.object({
  distance: z.enum(["sprint", "mile", "medium", "long"]).optional(),
  surface: z.enum(["turf", "dirt"]).optional(),
  style: z.enum(["front", "pace", "late", "end"]).optional(),
  course_id: z.string().regex(/^\d+$/).optional(),
  reserve_sp: value.int().optional(),
});
export const Summary = z.object({
  runs_per_deck: z.number().int().positive(),
  estimated_finish: Finish,
  deck_label: name.optional(),
  reference_label: name.optional().describe("First deck of the original batch for SP and score deltas."),
  team_trials_points: points.optional().describe("Personal points per race from this exact deck. Keep team win separate."),
  activation_model: activation.optional(),
  race_target: raceTarget.optional(),
  objective: name.optional(),
  engine: name.optional(),
  rarity: z.number().int().min(1).max(5).optional(),
  awakening: z.number().int().min(1).max(5).optional(),
  factors: z.array(z.object({ stat: z.enum(stats), stars: z.number().int().min(1).max(3) })).max(6).optional(),
}).strict();
export const SimulationInput = z.union([
  z.object({ job_id: z.string().uuid() }).strict(),
  Summary,
]).describe("Prefer {job_id} for a completed career or confirmation. For direct results copy runs_per_deck, estimated_finish, any team_trials_points and the original reference_label. Supply each simulated variant separately.");
export const Simulation = Summary.extend({
  job_id: z.string().uuid().optional(),
  setup_id: z.string().optional(),
  stage: z.enum(["confirmation", "batch"]).optional(),
});
export type SimulationRequest = z.infer<typeof SimulationInput>;
export type Outcome = z.infer<typeof Simulation>;

export function activationSources(simulation?: Outcome): string[] {
  const model = simulation?.activation_model;
  return model?.sources ?? (model?.source_set === "jp-v1" ? [...originalSources] : model?.source_set === "jp-v2" ? [...sources] : []);
}

export function scoreNotes(simulation?: Outcome): string[] {
  if (!simulation) return [];
  const s = simulation, p = s.team_trials_points, m = s.activation_model, t = s.race_target;
  const percent = (v: number) => +(v * 100).toFixed(2) + "%";
  const delta = (d: z.infer<typeof comparison>, unit: string) => d.delta == null ? "" :
    (d.delta > 0 ? "+" : "") + d.delta + " " + unit + (d.delta_se == null ? "" : " (SE " + d.delta_se + ")");
  const changes = [p && delta(p, "points"), delta(s.estimated_finish.skill_points, "SP")].filter(Boolean);
  return [
    [s.deck_label, t?.course_id && "Course #" + t.course_id, t?.distance, t?.surface, t?.style,
      t?.reserve_sp != null && t.reserve_sp + " SP reserved", s.rarity && s.rarity + "★",
      s.awakening && "Awakening " + s.awakening,
      s.factors && ("Blue factors " + (s.factors.map(f => labels[f.stat] + " " + f.stars + "★").join(", ") || "none")),
    ].filter(Boolean).join(" · "),
    changes.length ? "Δ vs " + (s.reference_label || "original reference (unnamed)") + " · " + changes.join(" · ") : "",
    p && [
      p.mean_sp_spent != null && "Mean SP spent " + p.mean_sp_spent,
      p.mean_event_golds_new != null && "New event golds " + p.mean_event_golds_new,
      p.mean_wit_roll != null && "Wit roll " + percent(p.mean_wit_roll) + " before trigger conditions",
      p.bonus_percent != null && "Personal bonus " + p.bonus_percent + "%",
    ].filter(Boolean).join(" · "),
    p && [
      p.unique_skill_id && "Unique #" + p.unique_skill_id,
      p.unique_basis && "Unique basis " + p.unique_basis,
      p.unique_activation != null && "Unique activation " + percent(p.unique_activation),
      p.team_win_separate != null && !p.omitted?.includes("team win") && "Team win " + p.team_win_separate + " separately, once per team",
    ].filter(Boolean).join(" · "),
    p?.omitted?.length ? "Omitted — " + p.omitted.join(", ") : "",
    m && [m.version, m.course_basis, m.courses != null && m.courses + " courses",
      m.sample_races != null && m.sample_races + " races", m.fallback_count != null ? m.fallback_count + " skills using fallback rates" : m.gap_count != null && m.gap_count + " activation gaps",
    ].filter(Boolean).join(" · "),
  ].filter((line): line is string => !!line);
}
