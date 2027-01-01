import {OptimizationEvidence} from "./optimization.js";
import { z } from "zod";
import { Simulation, SimulationInput, raceTarget } from "./finish.js";
import { Evaluation, Metrics } from "./card-details.js";

const text = z.string().trim().min(1);
export const ID = z.string().regex(/^\d{1,12}$/);
const lb = z.number().int().min(0).max(4);
const level = z.number().int().min(1).max(50);
const link = z.string().url().nullable();
const strings = z.array(z.string());
const Confidence = z.object({ level: z.enum(["high", "medium", "low"]), explanation: z.string() });
const Source = z.object({
  url: z.string().url(),
  title: z.string(),
  source_type: z.enum(["game_data", "official", "community", "inference"]),
  context: z.string(),
  retrieved_at: z.string().datetime(),
  confidence_note: z.string(),
});
const Priority = z.array(
  z.object({ name: z.string(), target: z.string().nullable().optional(), reason: z.string() }),
);
const Legacy = z.object({
  id: z.string().nullable(),
  name: z.string(),
  gametora_url: link,
  reason: z.string(),
  factors: strings,
  skills: strings,
  owned: z.boolean().nullable(),
});
const Guidance = z.object({
  stat_priorities: Priority,
  skill_priorities: Priority,
  legacy_candidates: z.array(Legacy),
  assumptions: strings,
  confidence: Confidence,
  sources: z.array(Source).describe("Use [] for local evidence without links. For reused sources preserve original dates."),
  training: strings.optional(),
  evolutions: strings.optional(),
  event_choices: strings.optional(),
  alternatives: z
    .array(z.object({ label: text, changes: text, tradeoff: text }))
    .optional()
    .describe("Legacy narrative only. Use comparisons for exact swaps."),
});
export const Constraints = z
  .object({
    fixed_ids: z.array(ID).optional(),
    excluded_ids: z.array(ID).optional(),
    rental_id: ID.optional(),
    rental_count: z.union([z.literal(0), z.literal(1)]).optional(),
    exception_reason: text
      .optional()
      .describe("Required for zero rentals. Only explicit user or mode exceptions."),
    preferences: strings.optional(),
  })
  .strict();

const Card = z.object({
  support_id: ID,
  name: z.string(),
  gametora_url: link,
  owned: z.boolean().nullable(),
  limit_break: lb.nullable(),
  effective_level: level.nullable(),
  role: z.string(),
  reason: text,
  effects: strings,
  skills: strings,
  borrowed_from: z.string().nullable().optional(),
});
export const Proposal = z
  .object({
    support_id: ID,
    borrowed: z.boolean().optional(),
    limit_break: lb.optional(),
    effective_level: level.optional(),
  })
  .strict();
const Comparison = Proposal.extend({
  verdict: z.enum(["substitute", "conditional", "rejected"]),
  reason: text.describe("Relative gains, losses and deck fit. Explain rejection or when to switch."),
  when: text.optional(),
  evidence: strings.optional(),
  confidence: Confidence.optional(),
}).strict();
const Resolved = Card.extend({ evaluation: Evaluation });
const Slot = Resolved.extend({ comparisons: z.array(Comparison.extend({ card: Resolved })).optional() });
const Pick = Card.partial()
  .required({ support_id: true, reason: true })
  .extend({
    comparisons: z
      .array(Comparison)
      .max(8)
      .optional()
      .describe("Only evidence-backed comparisons. Empty is valid. Single swaps inherit rental status."),
  })
  .strict();
export const LineupReference = z.object({
  server: z.enum(["ja", "global"]), id: z.string().uuid(), count: z.number().int().min(1).max(5),
});
// Keep membership with the displayed trainee if a host retains only structuredContent.
// Earlier clients ignore new nested fields. Never accept these via the proposal schema.
export const Membership = z.object({
  current: LineupReference, earlier: LineupReference,
  report_id: z.string().uuid().optional(),
  previous_gzip: z.string().max(900 * 1024).optional(),
});
const Trainee = z.object({ id: ID, name: z.string(), gametora_url: link.optional(), reason: text });
export const ReportTables = z.array(z.object({
  title: text.max(180), note: text.max(2000).optional(),
  placement: z.enum(["overview", "trainee"]).optional(),
  columns: z.array(text.max(60)).min(1).max(12),
  rows: z.array(z.array(z.string().max(600)).max(12)).min(1).max(160),
}).strict().refine(t => t.rows.every(row => row.length === t.columns.length), "Match every row to the columns."))
  .min(1).max(5).describe("Extra report tables such as the checked purchase sequence, price steps, shortlist and team comparison. Label assumptions in note.");
export const ReportJobs = z.array(z.string().uuid()).min(1).max(10)
  .describe("Additional completed JP career batches for this outfit and identical setup in the HTML appendix. Displayed decks already include their full batches.");
const Common = Guidance.extend({
  report_jobs: ReportJobs.optional(),
  report_tables: ReportTables.optional(),
  race_target: raceTarget.omit({ reserve_sp: true }).optional()
    .describe("Match the displayed distance, surface, style and course to the simulation. Check evolved replacements before choosing a style."),
  user_requested_style: raceTarget.shape.style.describe("Only for an explicit user-requested style comparison or restriction. Never set to justify the advisor’s own style choice."),
  server: z.enum(["ja", "global"]),
  scenario: text,
  target: text,
  constraints: Constraints.optional(),
  evidence_checked_at: z.string().datetime(),
});
const Plan = Guidance.extend({
  simulation: Simulation.optional(),
  unsimulated_reason: text.optional(),
  deck: z.array(Slot).length(6),
  metrics: Metrics,
  alternatives: Guidance.shape.alternatives.unwrap(),
});
const Variant = z.object({ label: text, tradeoff: text });
export const BuildRecommendationSchema = Common.merge(Plan)
  .extend({
    generated_at: z.string().datetime(),
    evolution_review: strings.optional(),
    optimization: OptimizationEvidence.optional(),
    ssr_screening: z.object({level:z.enum(["provisional","screened","analytical","simulated","confirmed"]).optional(),total_ssrs:z.number(),owned_evaluated:z.number(),rental_evaluated:z.number(),excluded:z.number(),complete:z.boolean(),gaps:strings,objective:z.string(),scenario_id:z.string(),comprehensive_optimization:z.literal(false)}).optional(),
    trainee: Trainee.extend({ lineup: Membership.optional() }),
    variants: z.array(Variant.merge(Plan)).optional(),
  })
  .strict();
const StatGoals = z.array(z.object({
  name: text, target: text.nullable(), reason: text,
}).strict()).length(5).describe("Exactly Speed, Stamina, Power, Guts and Wit once each. Give a training target or null and a reason. Keep measured results in simulation.");
export const BuildInputSchema = Common.extend({
  screening: z
    .object({
      scenario_id: ID,
      objective: z.enum([
        "rating",
        "team_trials",
        "competitive",
        "default",
        "sprint",
        "mile",
        "medium",
        "long",
      ]),
      unique_level:z.number().int().min(1).max(6).optional(),
      relevant_only: z.boolean().optional(),
      reserve_sp: z.number().int().min(0).optional(),
      rarity: z.number().int().min(1).max(5).optional(),
      awakening: z.number().int().min(1).max(5).optional(),
      factors: z
        .array(
          z.object({
            stat: z.enum(["speed", "stamina", "power", "guts", "wit"]),
            stars: z.number().int().min(1).max(3),
          }),
        )
        .max(6)
        .optional(),
    })
    .strict()
    .optional()
    .describe(
      "For new recommendations copy the setup from build.screen_ssrs here and provide the complete race_target. Catalog and profile are rechecked.",
    ),
  stat_priorities: StatGoals,
  simulation: SimulationInput.optional(),
  unsimulated_reason: text
    .optional()
    .describe(
      "Only for an entirely unsimulated build and its variants. Explain why no simulation applies. Otherwise supply simulation on each deck.",
    ),
  generated_at: z.string().datetime().optional(),
  trainee: Trainee.partial().required({ id: true, reason: true }),
  deck: z
    .array(Pick)
    .length(6)
    .describe("IDs and reasons. Mark rental owned:false with proposed LB. Omit derived fields."),
  variants: z
    .array(
      Variant.merge(Guidance.partial())
        .extend({
          stat_priorities: StatGoals.optional().describe(
            "Omit to share all five training goals or supply all five. Results never inherit.",
          ),
          simulation: SimulationInput.optional(),
          unsimulated_reason: text
            .optional()
            .describe("For an explicitly untested alternative only. Never copy another deck’s results."),
          changes: z
            .array(Proposal.extend({ replace_id: ID, reason: text }).strict())
            .min(1)
            .max(6),
          reviews: z
            .array(
              z
                .object({
                  support_id: ID,
                  reason: text.optional(),
                  comparisons: z.array(Comparison).max(8).optional(),
                })
                .strict(),
            )
            .max(6)
            .optional(),
        })
        .strict(),
    )
    .max(6)
    .optional()
    .describe(
      "Optional coordinated changes. Same ID allowed to move rental. Override changed guidance, use reviews for final slot reasons and comparisons. Comparisons never carry across plans.",
    ),
}).strict();

// A flat first plan preserves existing tool callers and single-build results.
// Other rows share only the server and, by default, scenario and evidence date.
const LineupRow = BuildInputSchema.omit({ server: true }).partial({
  scenario: true, evidence_checked_at: true,
});
const AdditionalBuilds = z.array(LineupRow).min(1).max(4);
const appendTo = z.string().uuid().optional().describe(
  "To show two groups together, supply the first completed Build View UUID on the second call. Use distinct outfits on the same server. Do not combine with lineup drafts.",
);
// A lineup has no privileged "first" trainee. The ordered roster is the whole
// render request. Keeping a separate tool also gives it a new descriptor and UI.
export const LineupInput = Common.pick({ server: true, scenario: true, evidence_checked_at: true })
  .extend({
    append_to: appendTo,
    builds: z.array(LineupRow).min(2).max(5).describe(
      "One complete six-card plan per trainee in display order. Omit server on rows. Only scenario and evidence_checked_at default from the group.",
    ),
  }).strict();
export const LineupResult = z.object({
  builds: z.array(BuildRecommendationSchema).min(2).max(5),
}).strict();

export function lineupInputs({ server, scenario, evidence_checked_at, builds }: z.infer<typeof LineupInput>): BuildInput[] {
  return builds.map(row => {
    if (row.constraints?.preferences?.some(p => p.startsWith("additional_builds=") || p.startsWith("lineup=")))
      throw Error("Nested lineup instructions are not allowed.");
    return { ...row, server, scenario: row.scenario ?? scenario,
      evidence_checked_at: row.evidence_checked_at ?? evidence_checked_at };
  });
}
export const Roster = z.array(ID).min(2).max(5);
export const LineupStep = z.union([Roster, z.string().uuid()]);
export const PresentationInput = BuildInputSchema.extend({
  append_to: appendTo,
  lineup: LineupStep.optional().describe(
    "For an explicit one-call-per-finalist request only. Start with all ordered outfit IDs, then pass the previous draft UUID on each subsequent call. Only the last call displays the lineup.",
  ),
  additional_builds: AdditionalBuilds.optional().describe(
    "For 2–5 trainees, put the first build at the top level and the remaining complete builds here in order. Same server. Only scenario and evidence_checked_at default to the first build. Variants change one trainee's deck.",
  ),
});
// Pre-switcher widgets shallow-merge a selected entry from variants. Send a
// complete identity and plan there only for clients using the old input format.
// The modern widget removes these mirrors before rendering real deck options.
const LegacySwitch = BuildRecommendationSchema.omit({ variants: true }).extend({
  lineup_index: z.number().int().min(1).max(4),
  label: text,
  tradeoff: text,
});
export const PresentationResult = BuildRecommendationSchema.extend({
  variants: z.array(z.union([LegacySwitch, Variant.merge(Plan)])).optional(),
  additional_builds: z.array(BuildRecommendationSchema).min(1).max(4).optional(),
});

export function presentationInputs(input: z.infer<typeof PresentationInput>): BuildInput[] {
  const { additional_builds, lineup: _lineup, append_to: _append, ...first } = input;
  // Cached tool descriptors can carry the exact same array in one preference.
  // Strip it before validation, logging, caching or constructing follow-ups.
  const prefix = "additional_builds=";
  const preferences = first.constraints?.preferences ?? [];
  const encoded = preferences.filter(p => p.startsWith(prefix));
  let others = additional_builds;
  if (encoded.length) {
    if (additional_builds || encoded.length !== 1)
      throw Error("Supply additional_builds once, as a field or one encoded preference.");
    const json = encoded[0].slice(prefix.length);
    if (json.length > 250_000) throw Error("Shorten additional_builds.");
    let parsed;
    try { parsed = JSON.parse(json); }
    catch { throw Error("additional_builds must encode a JSON array of 1–4 complete builds."); }
    const result = AdditionalBuilds.safeParse(parsed);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw Error("additional_builds." + issue.path.join(".") + " — " + issue.message);
    }
    others = result.data;
    first.constraints = { ...first.constraints, preferences: preferences.filter(p => !p.startsWith(prefix)) };
  }
  return [first, ...lineupInputs({ server: first.server, scenario: first.scenario,
    evidence_checked_at: first.evidence_checked_at, builds: others ?? [] })];
}

export type BuildInput = z.infer<typeof BuildInputSchema>;
export type BuildRecommendation = z.infer<typeof BuildRecommendationSchema>;
export type DeckSlot = z.infer<typeof Slot>;
export type Plan = z.infer<typeof Plan>;
export type PickInput = z.infer<typeof Pick>;
export type Proposal = z.infer<typeof Proposal>;
