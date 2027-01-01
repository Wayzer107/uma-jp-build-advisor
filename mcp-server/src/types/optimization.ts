import { z } from "zod";
const entry = z.object({
  cards: z.array(z.string()),
  shape: z.string(),
  reason: z.string(),
  family: z.number(),
  estimate: z.number(),
  mean: z.number(),
  se: z.number(),
  n: z.number(),
  gross_sp: z.number(),
  spent: z.number(),
  details: z.record(z.string(), z.number()),
});
export const OptimizationEvidence = z.object({
  job_id: z.string().uuid(),
  metric: z.string(),
  budget: z.string(),
  level: z.enum(["confirmed", "simulated"]),
  delta: z.number(),
  se: z.number(),
  expires: z.number(),
  winner: entry,
  runner_up: entry,
  stages: z.array(z.object({ decks: z.number(), runs: z.number() })),
  analytical: z.array(z.number()),
  corpus: z
    .object({
      active: z.boolean(),
      revision: z.string(),
      careers: z.number(),
      decks: z.number(),
      characters: z.number(),
      cards: z.number(),
      copies: z.number(),
      shapes: z.number(),
      training_decks: z.number(),
      validation_decks: z.number(),
      scope: z.string(),
      errors: z.array(z.object({ metric: z.string(), rmse: z.number(), baseline_rmse: z.number() })),
    })
    .optional(),
  calibration: z
    .object({
      distinct_decks: z.number().optional(),
      rmse: z.number(),
      held_out: z.number(),
      training_decks: z.number(),
    })
    .optional(),
  family: z.record(z.string(), z.unknown()).optional(),
  example: z.record(z.string(), z.unknown()).optional(),
  unsupported: z.number(),
  limitations: z.array(z.string()),
});
