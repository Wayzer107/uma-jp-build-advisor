import type { BuildRecommendation, DeckSlot } from "../../types/recommendation.js";

export type Action = "revise" | "compare" | "why" | "swap" | "more";
export type Comparison = NonNullable<DeckSlot["comparisons"]>[number];
export type Ask = (action: Action, replacement?: Comparison) => void;

export function promptFor(
  base: BuildRecommendation,
  plan: number,
  selected: number | null,
  refinement: string,
  mode: Action,
  replacement?: Comparison,
  roster: BuildRecommendation[] = [base],
) {
  const option = base.variants?.[plan - 1];
  const recommendation = option ? { ...base, ...option, simulation: option.simulation } : base;
  const slot = selected === null ? null : recommendation.deck[selected];
  const direction = refinement.trim();
  const server = recommendation.server === "ja" ? "Japan (ja)" : "Global (global)";
  const action = {
    compare: "Compare the displayed plans or investigate other viable options. Explain without rebuilding.",
    more:
      "Investigate alternatives to #" +
      slot?.support_id +
      " in this plan. Explain the tradeoffs without changing the deck.",
    revise: "Revise this deck for my requested change and explain the swaps.",
    why: `Why did you choose ${slot?.name} (#${slot?.support_id}) in this deck? Explain the relevant bonuses, useful skills, and what I give up with the best available alternative. Explain only, without rebuilding. Original rationale: ${slot?.reason}`,
    swap: `Replace #${slot?.support_id} with #${replacement?.support_id} and review how that changes the plan.`,
  }[mode];
  return [
    `Umamusume · ${server}. ${action} Keep this server and focus on ${base.trainee.name} (#${base.trainee.id}) for ${base.target}.`,
    "Reuse displayed evidence and build.recall_evidence across chats. Check my collection and calculators first. Only research a specific unresolved decision or an explicit research request.",
    (mode === "revise" || mode === "swap") && (roster.length > 1
      ? "Revise only the selected trainee. Present the entire ordered roster with build.present_lineup or additional_builds. For more than five, use two groups and link the second with append_to using the first new Build View UUID. Return the updated combined HTML. Preserve the other builds unless I ask to change the team."
      : "Present a completed revision once with build.present_recommendation, respecting rental constraints."),
    direction && "My preference: " + direction,
    JSON.stringify({
      server: recommendation.server,
      lineup: roster.length > 1 ? roster.map(b => ({
        trainee: b.trainee.id, target: b.target, scenario: b.scenario,
        supports: b.deck.map(c => c.support_id), rental: b.deck.find(c => c.owned === false)?.support_id,
        job_id: b.simulation?.job_id,
      })) : undefined,
      scenario: recommendation.scenario,
      target: recommendation.target,
      trainee: recommendation.trainee.id,
      deck: recommendation.deck.map(({ support_id, owned, limit_break, effective_level, reason }) => ({
        support_id,
        owned,
        limit_break,
        effective_level,
        reason,
      })),
      constraints: recommendation.constraints,
      card: slot?.support_id,
      tradeoff: option?.tradeoff,
      requested_swap: replacement && {
        id: replacement.support_id,
        owned: replacement.card.owned,
        lb: replacement.card.limit_break,
        level: replacement.card.effective_level,
        reason: replacement.reason,
        when: replacement.when,
      },
      simulation: recommendation.simulation,
      unsimulated_reason: recommendation.unsimulated_reason,
      priorities: [recommendation.stat_priorities, recommendation.skill_priorities],
      training: recommendation.training,
      evolutions: recommendation.evolutions,
      evolution_review: base.evolution_review,
      race_target: base.race_target ?? recommendation.simulation?.race_target,
      event_choices: recommendation.event_choices,
      parents: recommendation.legacy_candidates.map((p) => [p.id, p.name, p.reason]),
      checked: recommendation.evidence_checked_at,
      selected: option?.label ?? "Recommended",
      compare:
        mode === "compare"
          ? [{ label: "Recommended", deck: base.deck, simulation: base.simulation }, ...(base.variants ?? [])].map(({ label, deck, simulation }) => ({
              simulation,
              label,
              cards: deck.map((s) => s.support_id),
              borrow: deck.find((s) => s.owned === false)?.support_id,
            }))
          : undefined,
      card_options: slot?.comparisons?.map(({ card, ...review }) => review),
      alternatives: mode === "compare" ? recommendation.alternatives : undefined,
      assumptions: recommendation.assumptions,
    }),
  ]
    .filter(Boolean)
    .join("\n");
}
