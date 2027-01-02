import type { CareerInput } from "./career.js";

// Kept separate from the worker so inventory reads never open the job store.
export const automaticSearch = {
  queue_tool: "build.queue_careers",
  scope:
    "JP scenario 15 full SSR deck optimization, including competitive races, rentals and saved parents. Refinement only tests supplied changes.",
  instructions:
    "The full optimizer is callable via build.queue_careers even when build.optimize_deck is missing. For a full search use the AUTO decks below, never selected cards. Set server ja, scenario_id 15, the target trainee_id (not a veteran filter), rarity, awakening, factors, binding constraints and runs_per_deck 15. Omit outer objective and race_target. Add one constraints.preferences string: screen_ssrs= followed by JSON with objective and race_target. Then replace it with optimize_deck= followed by that JSON plus budget standard and metric mean, cm or loh as appropriate. For competitive include distance, surface, style and course_id in race_target. To compare saved lineages add saved_parents:true inside optimize_deck and set outer factors to []. Poll build.career_status. Missing tool names do not indicate an offline optimizer.",
  decks: [{ label: "AUTO", cards: Array.from({ length: 6 }, () => ({ support_id: "0" })) }],
};

type Setup = Pick<
  CareerInput,
  "server" | "scenario_id" | "trainee_id" | "rarity" | "awakening" | "factors" | "constraints" | "race_target"
>;
export function competitiveSearch(input: Setup) {
  const { server, scenario_id, trainee_id, rarity, awakening, factors, constraints, race_target: t } = input;
  if (!t?.course_id || !t.distance || !t.surface || !t.style || t.team_trials || t.priority_skill_ids?.length)
    return automaticSearch;
  const { distance, surface, style, course_id } = t;
  const options = {
    objective: "competitive",
    race_target: { distance, surface, style, course_id },
    reserve_sp: t.reserve_sp,
  };
  const request = (screen: boolean, parents = false) => ({
    server,
    scenario_id,
    trainee_id,
    rarity,
    awakening,
    factors: parents ? [] : factors,
    decks: automaticSearch.decks,
    runs_per_deck: 15,
    constraints: {
      ...constraints,
      preferences: [
        ...(constraints?.preferences ?? []),
        screen
          ? "screen_ssrs=" + JSON.stringify(options)
          : "optimize_deck=" +
            JSON.stringify({ ...options, budget: "standard", metric: "mean", saved_parents: parents }),
      ],
    },
  });
  return {
    queue_tool: automaticSearch.queue_tool,
    next: "For competitive optimization call build.queue_careers with screen_request, then ONE of saved_parent_request (search lineages instead of manual factors) or deck_request (keep factors). Check binding constraints and rental LB. Set metric to cm or loh for those events. These are suggested calls only. No full search was launched by this study.",
    screen_request: request(true),
    saved_parent_request: request(false, true),
    deck_request: request(false),
  };
}
