# JP Team Trials skill activation

Version 0.9.5 estimates a single runner’s expected personal points per race. A score with no placement or bonus inputs is a skill subtotal. The model uses the JP skill catalog and scoring tables. The community data supplies estimates for conditions that require race context. It has no gameplay calibration.

## Comparing decks

Choose `objective` of `team_trials` in a JP scenario 15 career, queue or refinement. Use this example for `race_target` with Summer Bamboo Memory as a Late Surger. Level 4 and 400 reserved SP are illustrative.

```json
{
  "distance": "sprint",
  "surface": "turf",
  "style": "late",
  "reserve_sp": 400,
  "team_trials": {
    "unique": { "level": 4 }
  }
}
```

A style and course ID also work. Without `team_trials`, the buyer scores just the purchased skills. Supply the intrinsic unique level to include its points. Use `team_trials_points` as the refinement metric. On older clients lacking `race_target`, encode the object once as a constraints.preferences string beginning with `race_target=`. Check the echoed target before relying on the result.

The event chooser discounts hints for less reliable skills using a 1,200 Wit benchmark because the career is still in progress. For compatible golds, a new group is worth more than a duplicate hint. The final Rust buyer uses each career's displayed Wit, SP after reserve, prior steps, hint levels and Fast Learner. Only one terminal purchase per group earns points.

## Scoring a trained runner

Pass the following to `build.team_trials_score` for one straight, one corner and one seasonal skill. Specify only a final tier per group. Include `unique_level` on intrinsic unique entries.

```json
{
  "server": "ja",
  "activation_target": {
    "wit": 1200,
    "style": "late",
    "distance": "sprint",
    "surface": "turf",
    "conditions": { "mood": "normal" }
  },
  "skills": [
    { "id": "200361" },
    { "id": "200331" },
    { "id": "200192" }
  ]
}
```

The example gives about 92.5%, 86.72% and 22.75%. On course 10301 the corner opportunity is zero. In autumn the passive applies at 100%. Supply `probabilities` on any entry to use your own marginal rates. Repeated activations require explicit probabilities and a scoring rule that credits them. Global uses explicit rates and its own scoring index.

## Assumptions and overrides

- For careers, a skill ID in `team_trials.skill_probabilities` takes precedence over `gold_activation_probability` or `normal_activation_probability`. Both tiers are optional. A supplied `unique.probability` takes precedence for that unique. Zero is respected. Overrides are final probabilities so the Wit roll is applied only once. An incompatible target or impossible geometric window cannot be enabled with a rate.
- `conditions` belongs under `race_target.team_trials` or `activation_target`. Mood defaults to normal. Other values are awful, bad, good and great. Season codes 1–4 mean spring, summer, autumn and winter. Weather codes mean sunny, cloudy, rain and snow. Ground codes mean firm, good, soft and heavy. Supply any known fields. The remaining environmental distributions are independent historical estimates.
- Personal finishing, start, positioning, ace and additional bonuses require separate inputs. An explicit finishing distribution must sum to one. Team win is separate and counts once per team. Margins, time, streaks, team combinations, penalties and career evolution choices are omitted.
- Read `activation_model` for source links, survey size, rank assumptions and unresolved career skill conditions. A gap marked partial has an alternative modeled trigger. A fully unresolved route earns no automatic credit. Standalone results show gaps per skill. A manually supplied rate can cover an unknown dynamic gate.
- In `team_trials_points.purchased`, activation is averaged over careers where that skill was bought. The skill's mean points include zeroes when absent, and the personal bonus. Mean Wit roll averages all careers. The unique is reported separately. Percentiles describe career variation. Sample error excludes uncertainty in the model itself.

## Calculation and evidence

1. **Wit.** The [community mechanics reference](https://umamusu.wiki/Game%3AMechanics) gives the roll as max(0.20, 1 − 90 / base Wit). Multiply displayed Wit by the mood coefficient (0.96, 0.98, 1, 1.02, 1.04) and clamp to 1–2,000. The JP catalog's activate_lot decides whether to roll. See the [pinned umasim implementation](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/RaceCalculator.kt#L120-L133). A skill exempt from the roll must still meet its conditions.
2. **Course mix.** The [first survey](https://owadablog.com/team-arena-trend/) and [second survey](https://owadablog.com/team-arena-trend-c6/) report 1,000 JP races each from 2021. The numeric weights map to 78 course IDs across five pools. The [pooled survey](https://owadablog.com/team-arena-summary/) informs season (169, 65, 91, 75 sets), weather (1,192, 598, 188, 22 races) and ground (1,530, 267, 95, 108 races). The modern rotation may differ. Filter by requested distance and surface, normalize, or give matching Japanese courses equal weight if there are no observations. A selected course takes precedence.
3. **Windows.** Match catalog alternatives independently against local metre bins, phase, direction, track, surface, distance, corners, slopes and straights. Use roughly 20 m/s for elapsed time and assume the last spurt starts at two-thirds. Random opportunities use eligible regions, weighting straights equally before distance within each. Narrow preconditions and repeated corner windows are approximate. Overlapping alternatives use the strongest route in each rank interval to avoid double credit.
4. **Order.** Following [early position keeping by style](https://umamusumeschool.com/position_keep/) and [rounded percentage cutoffs](https://kamigame.jp/umamusume/page/235690043149153771.html), approximate a 12-runner field. We assume an even style mix and estimate the number ahead with a binomial distribution over 11 opponents, using a probability of 1/8, 3/8, 5/8 or 7/8 by style. After 35% race progress, linearly blend toward the supplied finish distribution or a uniform rank. These are modeling choices. The uniform fallback awards no finish points.
5. **Traffic.** The [umasim approximate conditions](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data2/SkillData.kt#L151-L313) provide heuristic start and continuation rates for overtaking, blocking and nearby runners. Apply per-second opportunities and a consecutive-success calculation over an approximate eligible window. Combined conditions use independence where joint data is absent. Treat these rates as less certain than static restrictions or the Wit formula.
6. **Activation counters.** Estimate the chance of at least the required number of other triggers from their individual probabilities and phase weights. The Rust buyer first solves the ordinary grouped budget, then reprices dependent skills, solves once more and checks the final purchases. Keep the higher verified subtotal. Dependencies cannot count themselves or form cycles. The career counter uses only independent purchases, excluding the separately scored unique. This is a two-pass heuristic. Shared weather, timing and interdependent activations can introduce correlations.

The model is local and deterministic for a fixed career record and target. New jobs use a versioned cache key. Reusing an old experiment does not provide fresh observations.
