import { z } from "zod";

export const stats = ["speed", "stamina", "power", "guts", "wit"] as const;
export const metrics = [...stats, "skill_points"] as const;
export const labels = {
  speed: "Speed", stamina: "Stamina", power: "Power", guts: "Guts", wit: "Wit", skill_points: "Gross SP",
};
const value = z.number().finite().nonnegative();
const distribution = z.object({ mean: value, p10: value, p50: value, p90: value })
  .refine(d => d.p10 <= d.p50 && d.p50 <= d.p90, "Expected P10 ≤ P50 ≤ P90.");

// Accept estimated_finish directly from a career report. Drop unrelated raw,
// training, cap and baseline fields so the display never mixes units.
export const Finish = z.object({
  speed: distribution, stamina: distribution, power: distribution,
  guts: distribution, wit: distribution, skill_points: distribution,
}).strict();
export const Summary = z.object({
  runs_per_deck: z.number().int().positive(),
  estimated_finish: Finish,
}).strict();
export const SimulationInput = z.union([
  z.object({ job_id: z.string().uuid() }).strict(),
  Summary,
]).describe("Use {job_id} for a completed career or confirmation, or copy runs_per_deck and the exact deck's estimated_finish. Required separately for every simulated variant.");
export const Simulation = Summary.extend({
  job_id: z.string().uuid().optional(),
  objective: z.string().optional(),
  engine: z.string().optional(),
  stage: z.enum(["confirmation", "batch"]).optional(),
});
export type SimulationRequest = z.infer<typeof SimulationInput>;
export type Outcome = z.infer<typeof Simulation>;

export function finishText(simulation?: Outcome, unavailable?: string) {
  const title = simulation
    ? ["Simulated finish", simulation.runs_per_deck + " careers", simulation.objective, simulation.engine,
       simulation.stage, simulation.job_id].filter(Boolean).join(" · ")
    : "Simulation unavailable — " + (unavailable ?? "No results supplied");
  return [title, "Metric | Mean | P10 | P50 | P90", ...metrics.map(key => {
    const d = simulation?.estimated_finish[key];
    return [labels[key], d?.mean ?? "—", d?.p10 ?? "—", d?.p50 ?? "—", d?.p90 ?? "—"].join(" | ");
  })];
}
