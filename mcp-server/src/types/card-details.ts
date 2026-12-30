import { z } from "zod";

export const Evaluation = z.object({
  rarity: z.string(),
  level: z.number().nullable(),
  basis: z.enum(["saved", "proposed", "assumed cap", "JP unlock stage", "unknown"]),
  own_copy: z.boolean().nullable(),
  saved_lb: z.number().nullable(),
  bonuses: z.record(z.string(), z.number().nullable()),
  estimated: z.array(z.string()),
  unique: z.array(z.string()),
  hints: z.array(z.string()),
  event_leads: z.array(z.string()),
});
export type Evaluation = z.infer<typeof Evaluation>;
export type CardDetails = {
  rarity: string;
  stats: { name: string; values: Record<string, number | "?"> }[];
  unique: string[];
};
export const Metrics = z.object({
  types: z.record(z.string(), z.number()),
  regular_sums: z.record(z.string(), z.number().nullable()),
  repeated_hints: z.array(z.string()),
  assumptions: z.string(),
});
