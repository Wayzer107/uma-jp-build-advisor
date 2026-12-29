import { z } from "zod";
import { Simulation, SimulationInput, finishText } from "./finish.js";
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
const Trainee = z.object({ id: ID, name: z.string(), gametora_url: link.optional(), reason: text });
const Common = Guidance.extend({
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
    trainee: Trainee,
    variants: z.array(Variant.merge(Plan)).optional(),
  })
  .strict();
const StatGoals = z.array(z.object({
  name: text, target: text.nullable(), reason: text,
}).strict()).length(5).describe("Exactly Speed, Stamina, Power, Guts and Wit once each. Give a training target or null and a reason. Keep measured results in simulation.");
export const BuildInputSchema = Common.extend({
  stat_priorities: StatGoals,
  simulation: SimulationInput.optional(),
  unsimulated_reason: text.optional().describe("Only for an entirely unsimulated build and its variants. Explain why no simulation applies. Otherwise supply simulation on each deck."),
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
          stat_priorities: StatGoals.optional().describe("Omit to share all five training goals or supply all five. Results never inherit."),
          simulation: SimulationInput.optional(),
          unsimulated_reason: text.optional().describe("For an explicitly untested alternative only. Never copy another deck’s results."),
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
// A lineup has no privileged "first" trainee. The ordered roster is the whole
// render request. Keeping a separate tool also gives it a new descriptor and UI.
export const LineupInput = Common.pick({ server: true, scenario: true, evidence_checked_at: true })
  .extend({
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
  const { additional_builds, lineup: _lineup, ...first } = input;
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

export const status = (owned: boolean | null) => (owned === null ? "unknown" : owned ? "owned" : "not owned");

function describe(s: z.infer<typeof Resolved>) {
  const e = s.evaluation;
  return [
    s.name + " #" + s.support_id + " · " + e.rarity + " " + s.role,
    (s.owned === false
      ? "Rental" +
        (s.borrowed_from ? " from " + s.borrowed_from : "") +
        " (own copy " +
        status(e.own_copy) +
        ", LB" +
        (e.saved_lb ?? "?") +
        ")"
      : status(e.own_copy)) +
      " LB" +
      (s.limit_break ?? "?") +
      (e.basis === "JP unlock stage" || (e.basis === "unknown" && e.level === null)
        ? ""
        : " Lv " + (e.level ?? "?")) +
      " (" +
      e.basis +
      ")",
    s.reason,
    s.effects.join(", "),
    ...e.unique,
    ...s.skills,
    s.gametora_url,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function recommendationText(value: BuildRecommendation, seen = new Set<string>()): string {
  // A full lineup can repeat the same card hundreds of times. Print its
  // catalog facts once per copy, retaining every slot verdict and rationale.
  function describeOnce(card: z.infer<typeof Resolved>) {
    const key = JSON.stringify([card.support_id, card.owned, card.limit_break, card.effective_level, card.borrowed_from]);
    if (seen.has(key)) return [card.name, "#" + card.support_id,
      card.owned === false ? "Rental" : status(card.owned), "LB" + (card.limit_break ?? "?"),
      card.effective_level == null ? "" : "Lv " + card.effective_level, card.reason].filter(Boolean).join(" · ");
    seen.add(key);
    return describe(card);
  }
  const lines = [
    [value.server, value.scenario, value.target].join(" · "),
    value.trainee.name +
      " #" +
      value.trainee.id +
      " — " +
      value.trainee.reason +
      " " +
      (value.trainee.gametora_url ?? ""),
    "Generated " + value.generated_at + " · Evidence checked " + value.evidence_checked_at,
    value.constraints && "Constraints " + JSON.stringify(value.constraints),
    "~ indicates interpolated regular values. Event leads are unverified and may conflict.",
  ];
  function render(plan: Plan, primary?: Plan) {
    lines.push(...finishText(plan.simulation, plan.unsimulated_reason));
    for (const [i, s] of plan.deck.entries()) {
      lines.push(i + 1 + ". " + describeOnce(s));
      for (const c of s.comparisons ?? [])
        lines.push(
          "  " + c.verdict + " — " + describeOnce(c.card),
          c.when,
          ...(c.evidence ?? []),
          c.confidence && c.confidence.level + " — " + c.confidence.explanation,
        );
    }
    lines.push("Deck " + JSON.stringify(plan.metrics));
    for (const key of [
      "stat_priorities",
      "skill_priorities",
      "legacy_candidates",
      "training",
      "evolutions",
      "event_choices",
      "alternatives",
      "assumptions",
      "confidence",
      "sources",
    ] as const) {
      if (key !== "stat_priorities" && primary && JSON.stringify(primary[key]) === JSON.stringify(plan[key])) continue;
      const items = plan[key];
      if (!items || (Array.isArray(items) && !items.length)) {
        if (primary?.[key]) lines.push(key + " — none");
        continue;
      }
      lines.push(key.replaceAll("_", " "));
      if (!Array.isArray(items)) lines.push(items.level + " — " + items.explanation);
      else
        for (const item of items) {
          if (typeof item === "string") lines.push(item);
          else if ("url" in item)
            lines.push(
              [item.title, item.url, item.source_type, item.context, item.confidence_note, item.retrieved_at].join(
                " · ",
              ),
            );
          else if ("factors" in item)
            lines.push(
              [
                item.name,
                item.id,
                status(item.owned),
                item.reason,
                ...item.factors,
                ...item.skills,
                item.gametora_url,
              ]
                .filter(Boolean)
                .join(" · "),
            );
          else if ("changes" in item) lines.push([item.label, item.changes, item.tradeoff].join(" — "));
          else lines.push([item.name, item.target, item.reason].filter(Boolean).join(" · "));
        }
    }
  }
  render(value);
  for (const v of value.variants ?? []) {
    lines.push(
      "Build option · " + v.label + " — " + v.tradeoff,
      "Unlisted guidance is unchanged from the primary plan.",
    );
    render(v, value);
  }
  return lines.filter(Boolean).join("\n");
}
