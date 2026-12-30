import { z } from "zod";
import { activationSources } from "./finish.js";
import { BuildRecommendationSchema, ID, type BuildRecommendation } from "./recommendation.js";

// Cached 0.14.0 views reject unknown top-level keys, including on restore.
// Keep the full typed fields in metadata and readable advice in every plan.
const Extras = BuildRecommendationSchema.pick({
  server: true, generated_at: true, scenario: true, target: true,
  race_target: true, user_requested_style: true, evolution_review: true,
}).extend({
  trainee_id: ID,
  // Distinguish an absent list from an explicitly empty one.
  guidance_lengths: z.array(z.number().int().nonnegative().nullable()),
});
type Extra = z.infer<typeof Extras>;

function guidance(original: string[] | undefined, review: string[]) {
  const added = [...new Set(review)].filter(line => !original?.includes(line));
  return added.length ? [...(original ?? []), ...added] : original;
}

// The 0.14.x display schema only recognizes the original bibliography ID.
// Send explicit links for newer editions, including on every alternate deck.
// Keep the saved jobs, reports and snapshots in their original compact form.
function planWire<T extends Pick<BuildRecommendation, "simulation">>(plan: T): T {
  const sim = plan.simulation;
  const model = sim?.activation_model;
  if (!model?.source_set || model.source_set === "jp-v1") return plan;
  const { source_set, ...fields } = model;
  return { ...plan, simulation: { ...sim, activation_model: { ...fields, sources: activationSources(sim) } } };
}

export function withDisplaySources(build: BuildRecommendation): BuildRecommendation {
  const row = planWire(build);
  const plans = row.variants;
  if (!plans) return row;
  const variants = plans.map(planWire);
  return variants.every((v, i) => v === plans[i]) ? row : { ...row, variants };
}

export function viewWire(build: BuildRecommendation): BuildRecommendation {
  const { race_target, user_requested_style, evolution_review, ...row } = withDisplaySources(build);
  if (evolution_review?.length) {
    row.evolutions = guidance(row.evolutions, evolution_review);
    if (row.variants) row.variants = row.variants.map(plan => ({
      ...plan, evolutions: guidance(plan.evolutions, evolution_review),
    }));
  }
  return row;
}

export function wireExtras(builds: BuildRecommendation[]): Record<string, Extra> {
  const extras: Record<string, Extra> = {};
  for (const b of builds) {
    const { server, generated_at, scenario, target, race_target, user_requested_style, evolution_review } = b;
    if (!race_target && !user_requested_style && !evolution_review) continue;
    extras[b.trainee.id] = {
      trainee_id: b.trainee.id, server, generated_at, scenario, target,
      race_target, user_requested_style, evolution_review,
      guidance_lengths: [b, ...(b.variants ?? [])].map(p => p.evolutions?.length ?? null),
    };
  }
  return extras;
}

/** Rehydrate only matching rows. Missing or stale metadata leaves readable guidance intact. */
export function applyWireExtras(builds: BuildRecommendation[], extras: unknown) {
  if (!extras || typeof extras !== "object" || Array.isArray(extras)) return builds;
  for (const b of builds) {
    const id = b.trainee.id;
    if (!Object.hasOwn(extras, id) || b.evolution_review || b.race_target || b.user_requested_style) continue;
    const extra = Extras.safeParse((extras as Record<string, unknown>)[id]).data;
    if (!extra || extra.trainee_id !== id || extra.server !== b.server || extra.generated_at !== b.generated_at ||
        extra.scenario !== b.scenario || extra.target !== b.target) continue;
    const plans = [b, ...(b.variants ?? [])];
    if (extra.guidance_lengths.length !== plans.length) continue;
    // Validate the entire generated suffix on every deck before changing any.
    const original = extra.guidance_lengths.map((n, i) =>
      n === null ? undefined : plans[i].evolutions?.slice(0, n));
    if (plans.some((p, i) => (original[i]?.length ?? null) !== extra.guidance_lengths[i] ||
        JSON.stringify(guidance(original[i], extra.evolution_review ?? [])) !== JSON.stringify(p.evolutions))) continue;
    plans.forEach((p, i) => {
      if (original[i]) p.evolutions = original[i];
      else delete p.evolutions;
    });
    if (extra.race_target) b.race_target = extra.race_target;
    if (extra.user_requested_style) b.user_requested_style = extra.user_requested_style;
    if (extra.evolution_review) b.evolution_review = extra.evolution_review;
  }
  return builds;
}
