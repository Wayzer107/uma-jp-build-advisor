// Cached tool lists can outlive a deployment. Include the same presentation
// step in live lookup results, including the paths that reuse a saved run.
export const PRESENT_BUILD =
  "Before answering a build request, open the interactive Build View once in this reply, even for a saved or unchanged deck. " +
  "For one trainee call build.present_recommendation with six supports and put alternate decks in variants. " +
  "For 2–5 trainees call build.present_lineup with every recommended runner. " +
  "Use the widget's game artwork. Skip presentation for explanation-only or text-only requests.";

export const LINEUP_FALLBACK =
  "If build.present_lineup is missing, call build.present_recommendation with the first build plus additional_builds. " +
  "If that field is missing too, pass additional_builds=<JSON array of remaining complete builds without server> as one constraints.preferences string. Check Widget roster before answering.";
