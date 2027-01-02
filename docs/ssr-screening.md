# SSR screening and deck search

Call `build.screen_ssrs` after confirming the outfit and before selecting any new or revised deck. The source is the entire local catalog on the selected server. Browsing pages, prior results and named cards never define eligibility. The following example requests extra comparisons on JP.

```json
{
  "server": "ja", "scenario_id": "15", "trainee_id": "109401",
  "race_target": {"distance": "medium", "style": "late", "surface": "turf"},
  "objective": "rating", "factors": [], "rental_lb": 4,
  "simulation_budget": 16, "runs_per_deck": 20,
  "inspect_ids": ["30242", "30265", "30317"]
}
```

Omit inspect_ids for autonomous selection. Omit rarity and awakening to use saved progress. If absent, the fallback experiment uses base rarity and awakening 1. Confirm this assumption before recommending. Use relevant_only to restrict the rating purchase budget to compatible or potentially usable skills. reserve_sp protects a separate purchase budget. Encode fixed_ids, excluded_ids, rental_id and rental_count as structured constraints. A no-rental exception needs exception_reason. Free text cannot establish programmatic eligibility.

## Interpreting a result

* coverage counts unique catalog IDs and separately counts eligible owned and rental copies. One ID may appear in both totals, even at the same stage. Exclusions count copies and give exact reasons. A missing profile, partial section, count mismatch or unknown stage limits coverage. Complete means every eligible SSR was screened against this setup. It makes no claim that the source contains every released effect or event.
* rankings gives four leaders per type, source and axis, as ID and analytical score. Pal is Friend. Lower LB is an additional owned view. The inspected rows include regular effects, unknowns, conditional descriptions and retained axes. O denotes owned, R rental. The agenda never uses release dates or previous results.
* matched_pairs holds four slots constant for analytical comparisons. The simulation search may construct a different common background, including a supported outing. Use the actual six IDs in simulated for each measured comparison. comparisons includes every simulated one-card contrast. delta_se covers independent sampling error. Fresh confirmation reduces selection bias.
* finalists reports six legal substitution counts, leading changes, requested rivals and pair probes. A required slot can have zero legal substitutions. The search revisits the full pool around leaders, tests coordinated changes and reallocates the rental. It bounds multi-card generation and simulations. remaining counts generated simulation candidates only. Other combinations can still win.
* Zero simulation budget requests an analytical audit. The default allows 16 decks at 20 careers each. The server stops starting new decks after 42 seconds of foreground simulation search. The last deck can finish after that deadline. Matched specialist groups receive an automatic simulation allocation even without inspect_ids. Native targeted careers cover JP scenario 15 with the twelve supported Friend and Group scripts or no outing. Other outings stay in the scan. Use the existing explicit comparisons and saved jobs for confirmation. Historical evidence retains its original model and setup.

## Evidence and estimates

The server evaluates regular effects at the saved stage or requested rental stage, with level handling on Global. It reads support characters, group conflicts, growth rates, scenario caps, per-skill conditions and cost chains from that server. JP event branches are supplemental. Conditional uptime, expected attendance, event choices, opportunity cost, branch reliability, typical stat trajectories, co-training and overlap penalties are screening heuristics. Scores across axes do not share units. The event estimate uses an 82% continuation assumption. Career samples use the existing simulator's own training and scheduling model.

Rating uses capped projected stats and an individual multiple-choice knapsack per career. Group alternatives share prerequisites and only one terminal branch earns credit. Catalog grade values are adjusted by an estimated aptitude multiplier. Discounts apply per purchase step with earned hints and Fast Learner. An evolution replaces its base only when the modeled requirements are met. The two-pass purchase solver revisits requirements that depend on the other purchases. Missing evidence can undercount conditional unlocks. Supply unique_level when known, otherwise JP uses starting level. The [community curve](https://umakonga-t.github.io/hyokatenCalc/) covers 0–2500 and differs from [GameWith](https://gamewith.jp/uma-musume/article/show/279308) at 333, 529 and 740. The upper range remains estimated. [Initial blue caps](https://gamewith.jp/uma-musume/article/show/360428) add 4, 9 or 16. Later random activations remain uncertain.

## Background optimization

For JP scenario 15 call `build.optimize_deck` with the same setup, omitting runs_per_deck and simulation_budget. Read `build.career_status` by job_id, or cancel with `build.cancel_careers`. Each stage uses new samples. Sizes are ceilings when there are fewer legal choices.

| Budget | Pilot | Second | Third | Confirmation |
| --- | --- | --- | --- | --- |
| pilot | 12 × 10 | 6 × 20 | 3 × 40 | 2 × 60 |
| standard | 60 × 15 | 15 × 50 | 5 × 200 | 2 × 500 |
| deep | 150 × 20 | 30 × 50 | 10 × 200 | 5 × 1000 |

The [shared training model](../mcp-server/calibration/README.md) supplies six projected outcomes to the local objective fit and nominates training and gross SP challengers when space permits. The corpus field reports applicability, revision, split sizes and validation errors. The model requires matching JP scenario 15 catalog, event and simulator sources. A mismatch falls back to local fitting. Shared careers never count toward the current job or confirmation.

The first wave keeps matched pairs, support distributions, rental types and non-dominated alternatives. A ridge regression trained separately on pilot measurements guides expansion around four leaders. With at least twelve distinct decks, every fifth sorted group of unordered support IDs estimates prediction error before refitting. Rental and parent variants stay together. This small, selected sample measures within-study error only. At each cut, retain top estimates and challengers by upper uncertainty bound. Fresh final samples alone determine order. Confirmation requires at least 500 careers each and a lead exceeding 2.58 combined estimated standard errors against every other finalist. Quantile uncertainty uses approximate order statistics. Results are limited to the tested field and model.

The server records stages, slots, comparisons, example purchases, assumptions and a seven-day receipt. Present the primary simulation by job_id. A mismatch in copy, inventory, catalog, model, target, progression or constraints blocks attaching that receipt. Legacy saved views keep their original evidence.

Use rating with metric mean, rating_p90, rating_p95 or inheritance (stat thresholds plus skill breadth, no drop-rate prediction). The saved_parents option compares legal parent pairs and four grandparents using saved factors, initial red aptitude gains, starting green hints and overlap in won races. Exact compatibility points, later white hints and relation bonuses are unresolved. Team Trials uses the [activation model](activation.md). Competitive requires JP course geometry. Its mean metric estimates percentage of opponents beaten, cm individual win percentage and loh estimated personal placing points. Each career faces 12 synthetic fields. Dynamics, field strength, traffic and overlap are approximations. The model omits hero bonuses and team coordination. Foreground competitive screening without geometry retains the stat and skill proxy.

The process-local cache keys on the catalog files, mechanics, event revision, server, profile, trainee, target, constraints and other experiment settings. Restarting clears it. The screen does not overwrite prior jobs or inventory. Each newly assembled presentation rechecks the catalog and records coverage in its assumptions. Where all six SSR copies and the target are resolved, it also probes slot and pair alternatives around the actual submitted deck. The targeted refinement endpoint reports its separate analytical audit alongside the original queued study. Explicit proposals and their simulation samples remain intact. Supply screening and race_target on each row. Historical restores can remain provisional if original context is missing.

### Clients with cached tool lists

The JP scenario 15 response from build.get_context includes automatic_search. When a client exposes only the older build.queue_careers schema, copy the returned AUTO deck with six empty slots. Send one constraints.preferences entry beginning with `screen_ssrs=` or `optimize_deck=` followed by JSON for the search options, including objective and race_target. Keep the trainee, progression, factors, binding constraints and freshness in the outer queue request. Omit outer objective and race_target. Use runs_per_deck 10, 15 or 20 to match pilot, standard or deep. Screening always uses zero simulations. Optimization uses the full selected budget and returns a normal job ID. The server rejects ambiguous requests and never uses placeholder IDs to construct a deck. Ordinary queue calls retain their existing behavior.

### Follow-ups from veteran and refinement tools

An existing chat may resume from a JP veteran query without fetching context again. The veteran response and career status now advertise automatic_search directly. The veteran filter identifies a possible parent, never the trainee for a new job. Ordinary veteran queries and targeted studies do not start extra work.

For a complete JP competitive course target, the explicit refinement response supplies ready-to-use queue arguments. Check the user’s constraints and metric before submitting screen_request, then choose saved_parent_request to compare eligible saved lineages with an empty manual factor list or deck_request to keep the specified factors. Standard search defaults to mean. Set the metric to cm or loh if requested. Targeted stat floors and skill point metrics have no direct competitive equivalent. Requests with priority skills or Team Trials settings receive general guidance to avoid dropping these settings. A receipt only describes the work actually performed. A separate completed optimization job provides the full search evidence.
