// Cached tool lists can outlive a deployment. Include the same presentation
// step in live lookup results, including the paths that reuse a saved run.
export const PRESENT_BUILD =
  "Before answering a build request, open the interactive Build View once in this reply, even for a saved or unchanged deck. " +
  "For one trainee call build.present_recommendation with six supports and put alternate decks in variants. " +
  "For 2–5 trainees use one build.present_lineup or a single build.present_recommendation with additional_builds (cached schema: one constraints.preferences entry additional_builds= plus JSON of all remaining rows). " +
  "If explicitly asked to call build.present_recommendation once per finalist, link calls in order. Start with one constraints.preferences string lineup= followed by a JSON array of all ordered outfit ID strings. On each next call use the returned lineup=UUID instead. Never submit unlinked singles. Check final Widget roster count and IDs. " +
  "On a lineup revision keep every trainee in order unless the user changes the roster. A selected trainee identifies the edit target. " +
  "Each trainee needs five stat_priorities (Speed, Stamina, Power, Guts, Wit) with target (string or null) and a reason on each. Omit unchanged variant goals or repeat all five. " +
  "Supply simulation for each deck including variants, using {job_id} or {runs_per_deck, estimated_finish} with mean and p10/p50/p90 for every stat and skill_points. Use unsimulated_reason for a static plan or explicitly untested variant. " +
  "Cached tools can pass simulations= followed by a JSON array of those objects in deck order (primary first), or a JSON object with unsimulated_reason, as one constraints.preferences entry per trainee. " +
  "Explain each card, key skills, opportunity costs and when to switch. " +
  "Use the widget's game artwork. Skip presentation for explanation-only or text-only requests.";
