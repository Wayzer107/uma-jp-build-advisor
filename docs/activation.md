# JP Team Trials skill activation

Version 0.15.0 (`jp-activation-v2`) estimates a single runner’s expected personal points per race. A score with no placement or bonus inputs is a skill subtotal. The model uses the JP skill catalog and scoring tables. The community data supplies estimates for conditions that require race context. It has no gameplay calibration.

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

During training the event chooser estimates hint value at 2,100 Speed, 1,400 Stamina and 1,200 each in Power, Guts and Wit. It values new compatible gold groups above duplicate hints. At the end of each career the Rust buyer checks the actual displayed stats against the catalog cutoffs and selects the corresponding endurance estimates. It uses SP after reserve, prior steps, hint levels and Fast Learner. Only the final purchase in a group earns points. The report recalculates the entire portfolio independently and rejects a mismatched native subtotal.

## Scoring a trained runner

Pass the following to `build.team_trials_score` for one straight, one corner and one seasonal skill. Specify only a final tier per group. Include `unique_level` on intrinsic unique entries.

```json
{
  "server": "ja",
  "activation_target": {
    "speed": 2100,
    "stamina": 1400,
    "power": 1200,
    "guts": 1200,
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

Wit is required. The four other displayed stats are optional. If a stat is absent, its threshold gets a labeled 50% chance. Missing inputs to the endurance model use the benchmarks above. The example gives about 92.5%, 86.72% and 22.75%. On course 10301 the corner opportunity is zero. In autumn the passive applies at 100%. Supply `probabilities` on any entry to use your own marginal rates. Repeated activations require explicit probabilities and a scoring rule that credits them. Global uses explicit rates and its own scoring index.

## Assumptions and overrides

- For careers, a skill ID in `team_trials.skill_probabilities` takes precedence over `gold_activation_probability` or `normal_activation_probability`. Both tiers are optional. A supplied `unique.probability` takes precedence for that unique. Zero is respected. Overrides are final probabilities so the Wit roll is applied only once. An incompatible target or impossible geometric window cannot be enabled with a rate.
- `conditions` belongs under `race_target.team_trials` or `activation_target`. Mood defaults to normal. Other values are awful, bad, good and great. Season codes 1–4 mean spring, summer, autumn and winter. Weather codes mean sunny, cloudy, rain and snow. Ground codes mean firm, good, soft and heavy. Supply any known fields. The remaining environmental distributions are independent historical estimates.
- Personal finishing, start, positioning, ace and additional bonuses require separate inputs. An explicit finishing distribution must sum to one. Team win is separate and counts once per team. Margins, time, streaks, team combinations, penalties and career evolution choices are omitted.
- Read `activation_model.assumptions` and `fallbacks` for affected career skill IDs. Standalone results list `assumptions` and `fallback_conditions` on each skill. New or malformed requirements get a 50% chance per distinct gate in a route, multiplied by the other conditions before the Wit check. Missing triggers get one 50% estimate. If the lottery flag is absent the model assumes a Wit check. These defaults are modeling choices and have no gameplay calibration.
- A zero can still be correct. Known mismatches in style, course, weather, displayed thresholds or prerequisites can prevent activation. A Racing Carnival-only stat bonus has no Team Trials race trigger. The buyer only spends SP on accessible, affordable, priced skills and counts each group once. Evolution unlocks are a separate decision.
- Completed v1 jobs keep their original scores and activation gaps. Look them up by ID for historical review. New Team Trials comparisons use the new cache identity. Never compare a v1 score directly with a v2 score.
- In `team_trials_points.purchased`, activation is averaged over careers where that skill was bought. The skill's mean points include zeroes when absent, and the personal bonus. Mean Wit roll averages all careers. The unique is reported separately. Percentiles describe career variation. Sample error excludes uncertainty in the model itself.

## Calculation and evidence

1. **Wit.** The [community mechanics reference](https://umamusu.wiki/Game%3AMechanics) gives the roll as max(0.20, 1 − 90 / base Wit). Multiply displayed Wit by the mood coefficient (0.96, 0.98, 1, 1.02, 1.04) and clamp to 1–2,000. The JP catalog's activate_lot decides whether to roll. See the [pinned umasim implementation](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/RaceCalculator.kt#L120-L133). A skill exempt from the roll must still meet its conditions.
2. **Course mix.** The [first survey](https://owadablog.com/team-arena-trend/) and [second survey](https://owadablog.com/team-arena-trend-c6/) report 1,000 JP races each from 2021. The numeric weights map to 78 course IDs across five pools. The [pooled survey](https://owadablog.com/team-arena-summary/) informs season (169, 65, 91, 75 sets), weather (1,192, 598, 188, 22 races) and ground (1,530, 267, 95, 108 races). The modern rotation may differ. Filter by requested distance and surface, normalize, or give matching Japanese courses equal weight if there are no observations. A selected course takes precedence.
3. **Windows.** Evaluate preconditions in their own windows, including streaks and random draws. Combine complementary stat or count branches that affect only the strength of the effect. Match catalog alternatives independently against local metre bins, phase, direction, track, surface, distance, corners, slopes and straights. Use roughly 20 m/s for elapsed time and assume the last spurt starts at two-thirds. Random opportunities use eligible regions, weighting straights equally before distance within each. Narrow preconditions and repeated corner windows are approximate. Overlapping alternatives use the strongest route in each rank interval to avoid double credit.
4. **Order.** Following [early position keeping by style](https://umamusumeschool.com/position_keep/) and [rounded percentage cutoffs](https://kamigame.jp/umamusume/page/235690043149153771.html), approximate a 12-runner field. We assume an even style mix and estimate the number ahead with a binomial distribution over 11 opponents, using a probability of 1/8, 3/8, 5/8 or 7/8 by style. After 35% race progress, linearly blend toward the supplied finish distribution or a uniform rank. These are modeling choices. The uniform fallback awards no finish points.
5. **Traffic.** The [umasim approximate conditions](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data2/SkillData.kt#L151-L313) provide heuristic start and continuation rates for overtaking, blocking and nearby runners. Apply per-second opportunities and a consecutive-success calculation over an approximate eligible window. Combined conditions use independence where joint data is absent. Treat these rates as less certain than static restrictions or the Wit formula.
6. **Activation counters.** Estimate the probability of at least the required number of other triggers from their individual probabilities and phase weights. The second half covers the final third of the middle phase and all later phases. Recovery and passive counts use positive healing effects and passive categories respectively. A named prerequisite requires the specific purchased skill to trigger. Exact simultaneous triggers use a one-other-trigger approximation. Counters affecting only one alternative are estimated separately. The Rust buyer first solves the ordinary grouped budget, then reprices dependent skills, solves once more and checks the final purchases. Keep the higher verified subtotal. Dependencies cannot count themselves or form cycles. The career counter uses only independent purchases, excluding the separately scored unique. This is a two-pass heuristic. Shared weather, timing and interdependent activations can introduce correlations.

7. **Stats and endurance.** The [pinned condition checks](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/SkillChecker.kt#L208-L218) compare displayed base stats directly. For example, #204202 requires both Speed and Power at least 1,000 in medium or long races. #203701 and #203702 need a maximum-speed last spurt. The separate full-speed mechanic requires Speed above 2,000. The model estimates endurance from [running-style coefficients](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data/constants.kt#L211-L252), [HP and phase speeds](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/RaceState.kt#L592-L645) at A aptitude and flat-course HP costs. It uses the estimated balance 60 m from the finish and a logistic scale of 3.5% of starting HP for uncertainty. The buyer uses Stamina bands starting at 600 and then every 200 through 2,200, a Speed split at 1,800, a Guts split at 1,000 and benchmark Wit for endurance. Known base thresholds and the actual Wit lottery remain exact. The standalone calculator uses supplied stats directly. Recovery timing, course elevation, opponent behavior and the actual spurt decision can change the outcome.
8. **Duels, spacing and lanes.** Use the [simulator’s final-straight opportunity](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/RaceCalculator.kt#L310-L382) of 40% per second while at least 15% HP remains. A duel may start before a final 200 m trigger window. Model consecutive gaps as exponential with a style and race-progress dependent mean. A length is 2.5 m. #202482 tests a 10 m leader gap. For #200752 use the [inner 20% lane band](https://umamusumeschool.com/lane_move/) with an assumed preference for the rail among leaders. Opponent skill adoption and rushing each have a 10% prior. Actual lane choices and opponent builds are unknown.
9. **Other assumptions.** Use the catalog percentage for random lotteries. Model a random post in a 12-runner field, uniform popularity and a start delay uniformly distributed over 0–0.1 seconds. Domestic regional dirt tracks proxy regional graded races. Night races and grade 100 have assumed probabilities of 10% and 25% respectively. Missing fan and inherited-skill counts use 50% each. These estimates are individually labeled and can be overridden with observed rates.

The model is local and deterministic for a fixed career record and target. New jobs use a versioned cache key. Reusing an old experiment does not provide fresh observations.
