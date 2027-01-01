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
* Zero simulation budget requests an analytical audit. The default allows 16 decks at 20 careers each. The server stops starting new decks after 42 seconds of foreground simulation search. The last deck can finish after that deadline. Matched specialist groups receive an automatic simulation allocation even without inspect_ids. Native targeted careers cover JP scenario 15 with Azuma or no outing. Other outings stay in the scan. Use the existing explicit comparisons and saved jobs for confirmation. Historical evidence retains its original model and setup.

## Evidence and estimates

The server evaluates regular effects at the saved stage or requested rental stage, with level handling on Global. It reads support characters, group conflicts, growth rates, scenario caps, per-skill conditions and cost chains from that server. JP event branches are supplemental. Conditional uptime, expected attendance, event choices, opportunity cost, branch reliability, typical stat trajectories, co-training and overlap penalties are screening heuristics. Scores across axes do not share units. The event estimate uses an 82% continuation assumption. Career samples use the existing simulator's own training and scheduling model.

Rating uses capped projected stats and an individual multiple-choice knapsack per career. Group alternatives share prerequisites and only one terminal branch earns credit. Catalog grade values are adjusted by an estimated aptitude multiplier. Discounts apply per purchase step with earned hints and Fast Learner. Evolution gains receive half weight for uncertain requirements. No unique-level points or unobserved skill sources are assumed. The nonlinear projection interpolates community anchors through 1600 and extrapolates above that. Sources include [GameWith's evaluation tables](https://gamewith.jp/uma-musume/article/show/279308) and [post-1200 observations](https://note.com/legatus235/n/n0da579ac049c). Treat the subtotal as a comparison estimate. A race-ready objective uses distance-weighted stats and affordable compatible skill coverage. Only JP Team Trials career results use the full [activation and purchase model](activation.md).

The process-local cache keys on the catalog files, mechanics, event revision, server, profile, trainee, target, constraints and other experiment settings. Restarting clears it. The screen does not overwrite prior jobs or inventory. Each newly assembled presentation rechecks the catalog and records coverage in its assumptions. Where all six SSR copies and the target are resolved, it also probes slot and pair alternatives around the actual submitted deck. The targeted refinement endpoint reports its separate analytical audit alongside the original queued study. Explicit proposals and their simulation samples remain intact. Supply screening and race_target on each row. Historical restores can remain provisional if original context is missing.
