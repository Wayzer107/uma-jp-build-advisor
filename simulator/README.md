# JP career simulator

See [planning tools](../docs/planning-tools.md) for background jobs, policy weights, refinement and the session calculator. The 200-run total below applies only to synchronous requests.

The optional Linux worker runs [mee1080/umasim at c4a32d5](https://github.com/mee1080/umasim/tree/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956) locally. Its [scenario notes](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/data/shuntaisai_memo.md) and [policy notes](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/data/shuntaisai_ai.md) describe assumptions. This directory's adapter is licensed under AGPL-3.0-or-later, as is umasim. See [LICENSE](LICENSE). The linked upstream revision and this directory provide the corresponding sources and build instructions. No upstream JAR or game data is committed here.

## How to use it

In ChatGPT ask to simulate two proposed decks on JP in 朋、史解き ―午式駿大祭―. Give the outfit, trainee stars, awakening rank and up to six blue factors, or request a no-factor baseline. The advisor can look up owned cards and propose the decks. For example, ask it to vary just the borrowed Guts support and compare skill points, Speed saturation and the low end of the Power distribution. Review the assumptions before using the results.

Call `build.simulate_career` with `server="ja"`, `scenario_id="15"`, `trainee_id` as a string, integer `rarity` and `awakening`, `factors` such as `[{"stat":"wit","stars":3}]` or `[]`, and one to three labelled `decks` as for `build.compare_decks`. Keep the baseline first. For synchronous calls the default is 30 runs per deck, minimum 10 and maximum 200 total. Each deck uses six distinct cards and normally one rental. The server checks JP records, ownership, stages, character conflicts and constraints before starting the process. The worker receives numeric setup, cards, factors and a compact event plan with JP skill names. It never needs a profile, secret, link, name or user-supplied path. It reads five files locally. Course analysis separately reads the pinned track geometry extracted at build time.

JP has used performance unlocks since [October 7, 2025](https://umamusume.jp/news/detail?id=2806). Use `limit_break` 0–4. A rental defaults to stage 4. Saved levels are ignored. Legacy checkpoint numbers are internal lookups for the stage's regular effects. Unique effects have no level gate and can still have activation conditions. Global uses separate data and retains level handling.

## Reading the results

Every sample runs 78 turns using a fresh Shuntaisai selector with default or objective-adjusted weights and random events. This is a fixed automated play style. The engine is a community approximation with a separate frozen roster. Newly added cards, outfits, special effects and events may be missing or modeled differently. Unsupported records cause an error. Re-run the same comparison if a narrow result matters. Only the supplied blue factors enter the inheritance model. Goal races consume turns. A separate post-career budget estimates Team Trials purchases with [automatic activation rates](../docs/activation.md) from version 0.9.5 onward. The model does not simulate races or predict winning.

- `estimated_finish` reports nearest-rank percentiles, means and the number of runs at the scenario base cap. For five stats the display estimate halves points over 1200 at the end, rounds down, then limits the value to 1200 plus the JP scenario's recorded increase. Per-turn rounding and extra inherited cap increases are omitted. Skill points remain gross. Raw means are engine units, including any overshoot. Training raw means sum selected training action results and exclude later events.
- Mean action counts describe the policy. Per-card session counts include selected training attempts and friendship appearances, with overlaps possible. Hints count training sessions with a hint. These counts do not measure how many points a card caused.
- Each delta is the mean minus the first deck's mean. Its standard error is the square root of the sum of the two independent sample variances divided by their respective run counts. It measures sampling noise only. The tool does not rank decks. A result close to zero relative to its error offers weak evidence.

## Rust careers and Team Trials in 0.9.3

The scenario 15 native engine (`jp-rust-target-v3`) supports decks without outings and twelve JP Friend or Group scripts. The supported IDs are 30021, 30036, 30052, 30067, 30137, 30160, 30180, 30188, 30207, 30241, 30257 and 30323. Other outing scripts can run through the existing JVM without race_target. A targeted request with unsupported outings returns an error so a comparison cannot silently mix models. The standalone training calculator stays on the JVM. Versioned cache keys separate engine revisions, targets, scoring assumptions and card stages.

### Set the race before comparing decks

### Native support and event model v3

The adapter checks the executable's reported model before accepting a native batch. Run `cargo test --locked` in `simulator/native` and `node --test test/jp-outings.mjs` in `mcp-server`. The latter checks script IDs against the JP catalog and event supplement, including owner, story ID, feed and parsed rewards. These checks cover source joins and engineering behavior. They do not measure in-game probabilities.

- Friendship counters advance for each card's own friendship training. The next-turn specialty increase affects other participating supports and expires after one turn. Bond gates are checked at placement or training time. Multiple placements represent one member with separate locations. Scenario-wide hint draws include the bond-gated extra draw. Previews consider eligible skills in the full unknown pool.
- The five existing scenario link assignments and SSR Azuma's extra scenario levels remain in the native scenario module. The adapter now includes scenario reward skills in the pricing pool consistently across decks. A positive earned hint or independent starting access is still required. Skill-count uniques still approximate learned counts from gross SP. Random outcomes and less common conditions remain incomplete.
- A skipped required chain step stops that chain. The estimated benefit of continuing decreases as future event slots run out. Available energy headroom, mood limits and remaining training turns affect choices. Outings now compete directly with rest and training using their projected reward and useful hints. Each voluntary outing uses a turn.
- The [JP scripts](../mcp-server/src/tools/jp-events.ts) use the first shared training as introduction. Each subsequent turn assumes a 5% chance to unlock below 60 bond or 50% otherwise. Repeat training events, where provided, use 40%. Unlock choices avoid alternatives that could end the chain. Group visits use a fixed estimated order and approximate passion duration. New Year rewards, when provided, require an unlocked script on turn 25. A completed script has five visits. The model omits unavailable follow-ups and gauges belonging to other scenarios. #30257 has no reviewed unlock reward and receives timing only. #30323 keeps the upstream unlock estimate and omits the partial ending. Positive stat and energy rewards use the pinned card event multipliers. Supplement values and multiplier treatment remain uncalibrated.
- Option counts include catalog-backed outings. Passive scenario hints affect purchases but are outside those counts. The older JVM replay and timing results below predate these changes.

The 0.9.4 MCP adapter also accepts older clients that omit the race_target property. Send one constraints.preferences string starting with `race_target=` immediately followed by the serialized target object. Use only one representation. Both are validated identically. Check event_model.race_target in the result. If a client has an older metric list, compare fixed decks through synchronous or queued careers.

The following example is a complete race_target object for build.simulate_career, build.queue_careers or build.refine_deck. Choose objective team_trials. The unique level and reserve are illustrative. Omit team_trials to estimate purchased skills alone.

```json
{
  "distance": "sprint",
  "style": "late",
  "surface": "turf",
  "reserve_sp": 400,
  "team_trials": { "unique": { "level": 4 } }
}
```

- Use style front, pace, late or end. Use distance sprint, mile, medium or long plus surface turf or dirt. A JP course_id can supply course distance and surface. The adapter rejects inconsistent inputs.
- The planner checks static distance, style, surface and available course restrictions across alternative activation paths. For a complete JP Team Trials target the activation model estimates dynamic triggers and uses a labeled 50% prior for each unrecognized gate before Wit. Hard restrictions still apply. The event selector excludes branches that cannot occur given prior choices, energy and mood. When an option without blocked golds exists it excludes choices that can give blocked golds. Forced outcomes remain in the ledger. One optional priority_skill_ids array can emphasize target skills. Priority cannot bypass incompatibility.
- New gold groups receive more weight than repeated hints. Energy value depends on current energy, available headroom and remaining turns. The event policy uses conservative branch comparisons. It cannot infer success probabilities or make irreversible choices with future knowledge.
- For Sprint Late Surger on turf, inspect event 14817 for Almond Eye option 2 and 20729 for Mayano option 3. Their alternatives include distance or style restrictions. Event 17866 option 2 grants Vitality, a dirt skill. A level gain alone does not establish a useful purchase.
- The event_golds distribution counts distinct compatible event gold groups affordable in isolation, cheapest first after reserve_sp. Inspect received, already_available and forced_incompatible_option_counts. The separate team_trials_points estimate optimizes a portfolio from all priced available skills. It includes the trainee's starting skills, awakening access and actual positive hint levels. additional_skill_ids supplies explicit other purchase access. Purchased prerequisites receive no duplicate activation credit. Repeated hints reduce costs up to level five. Fast Learner reduces step costs when recorded. Unpriced or ambiguous paths are omitted.
- The JP estimator checks base thresholds using all five displayed stats. It estimates endurance and traffic, then applies the Wit roll where required. The Rust buyer and the independent report calculation select the same stat cases. See [activation assumptions](../docs/activation.md). Optional gold_activation_probability and normal_activation_probability replace the entire rate of one credited activation. Optional skill_probabilities entries with id and probability override individual rates, including zero. Include unique.level for the intrinsic skill and optionally unique.probability to override its rate. Place probabilities run from first through last and must sum to one. Probabilities range from zero to one. The calculator uses the JP scoring table, personal bonuses and supplied finish, start and positioning inputs. Missing components contribute zero. A complete target enables automatic estimates.
- team_trials_points.mean is expected personal points per race averaged across the simulated careers. purchased lists each final skill, frequency and mean contribution after personal bonuses. P10, P50 and P90 describe career variation, not individual race results. team_win_separate is added once for the team. No margin, time, streak, team combination, penalty or evolution model is included. Fixed finish assumptions do not predict how changing a deck affects race placement.
- For refinement, use metric team_trials_points with a complete target or event_golds for affordability. Add meaningful stat floors. Confirm against a fresh baseline and inspect sampling error. Repeat with alternative probabilities for important activation and placement assumptions.

### Verification and performance

I compared 30 scripted baseline careers to an instrumented JVM replay using the same seeds. All 3,390 choices, final vectors and counters matched. I checked candidate scores to 1e-8 tolerance. The separate target-aware choice policy deliberately changes event selection. A local sweep covered 960 career runs including zero budget, zero activation, ace bonus and alternative distances. These are engineering checks. No gameplay calibration or measured branch coverage is claimed.

On the deployment Pi, I timed three fresh processes per build with 120 SSR careers across three decks. Median JVM time was 11,561 ms, Rust release 139 ms, and Rust with profile-guided optimization and thin LTO 117 ms for the baseline. The targeted scoring batch took 135 ms on the optimized engine. Maximum resident memory was about 86 MiB on the JVM and 12 MiB in Rust. These numbers include process startup and JSON handling and exclude MCP, queue, catalog preparation and network overhead. Profile-guided and unprofiled release runs returned identical JSON for the seeded targeted batch.

## JP event model in 0.9.2

The JP adapter replaces generic random rewards for supports and trainees. Upstream umasim still handles Shuntaisai presentations, teaching changes, linked characters, outings, races on the calendar and end-of-career rewards.

### What the data covers

The [supplement](../data/supplements/ja/events.json) has 9,872 matches among 18,561 catalog records. These include duplicate gallery rows and partial records. 8,930 have at least one parsed option and 7,974 have every listed option parsed. These counts describe the source data. The simulator schedules a narrower set.

| Scheduled set | IDs with all listed choices parsed |
| --- | ---: |
| Ordinary support chains across 406 cards | 1,103 / 1,103 |
| Shared support events | 272 / 272 |
| Trainee events across 276 outfits | 1,915 / 1,915 |
| Total distinct scheduled IDs | 3,290 / 3,290 |

The [GameTora SSR feed](https://gametora.com/data/umamusume/training_events/ssr.db697b52.json), related feeds and [reward dictionary](https://gametora.com/data/umamusume/dict/evrew.c7713fa4.json) supply 2,871 scheduled IDs, including 1,097 chain steps. These joins use the JP story ID and the relevant support, character or outfit ID. The importer validates skill IDs and uses the current outcomes in the pinned snapshot. Six steps use U-tools for [30221](https://xn--gck1f423k.xn--1bvt37a.tools/supports/30221/event) and [30240](https://xn--gck1f423k.xn--1bvt37a.tools/supports/30240/event). Reviewed exceptions link to U-tools or GameWith. The [UmaUmaChecker tables](https://github.com/Cilda/UmaUmaChecker/tree/b170f482e75e512e76b5b36fbc6ed9ff494b016e/UmaUmaChecker/Library) provide the fallback by normalized owner and event title, including 406 scheduled fixed events. Conflicting title matches are discarded.

Use reference.get_manifest for coverage, feeds and fallback_source. Look up jp_event_ids on a JP support or outfit via reference.get_records. Fetch the training_event records for one-based options, alternative outcomes, source, supplement, limitation and unmodeled_fields. The JP base master and Global are independent. For [Forever Young](https://gametora.com/umamusume/supports/30289-forever-young), event 17866 option 2 includes hint 203982 at level 1. In event 20729 each of the three Mayano choices has two strengths. Each outcome grants a pair of hints. Keep each pair together and count only one outcome.

### What a career applies

- Fixed trainee choices run on turns 25, 40 and 49 when present. Up to six ordinary and outfit events are sampled. Outfit events require at least three stars. Up to three non-outing deck members contribute one common event each. The model shuffles these slots alongside support-chain steps. Each support advances in its own order. No off-deck events are added.
- Each eligible even turn before turn 72 outside scenario camp has an assumed 85% opportunity for one queued event. A fixed event has priority. These rates are uncalibrated.
- A requires pair identifies an earlier event ID and a one-based option. The model orders sampled prerequisites first and filters branches by earlier selections, mood and inclusive energy bounds. Unmet prerequisites give no reward. Two split finales have merged_event_ids. Each pair uses one representative ID and one scheduled slot.
- The policy favors continuing chains and scores stats, skill points, energy headroom, mood, bond and capped hint levels. It chooses the lowest-scoring eligible outcome per option and uses lower endpoints for ranges. These assumptions can underestimate gains. The native career adds target checks and a separate conditional Team Trials budget as described above.
- 370 scheduled IDs have at least one unmodeled field. These include chance bonuses, cures, random or relative stat changes and some prior-success, fan, season or placement conditions. Unmodeled rewards are omitted. Branches with unsupported predicates remain possible alternatives under the conservative policy. An option with a partial branch is excluded. No probabilities are inferred.
- events.raw_mean_change measures applied event deltas after clamping. option_counts tracks one-based selections. skipped_counts identifies steps with no eligible option. conservative_mean tracks chosen outcomes with bounds, alternatives or omissions. careers_gaining_hint_by_skill_id counts each career once per skill. Inspect event_ids, modeled_steps, mean_applied and complete_careers for each chain. These counters exclude separate upstream callbacks.

### Refresh the supplement

Run `python scripts/build_jp_events.py` from the repository root after a JP master change. For an offline rebuild, pass `--source-dir PATH` for Events.json and Chara.json and `--gametora-dir PATH` for dict/evrew.json and training_events/{ssr,sr,shared,char,char_card,friend,group}.json. The script pins SHA-256 digests and rejects incomplete scheduled choices, invalid skill links and unresolved choice references. Review coverage and source exceptions before committing the supplement with the master refresh. A mismatched master disables the supplement and career calculations. Training snapshots still work independently.

New jobs capture the chosen inputs. The cache key includes the adapter version and event data revision. Prior jobs stay available by ID. Finish active jobs before an adapter upgrade.

## Rebuild and install

Use a JDK 25 build host, a clean sibling checkout named umasim and the pinned upstream wrapper. From the public advisor repository root run

~~~sh
git clone --filter=blob:none --no-checkout https://github.com/mee1080/umasim.git ../umasim
git -C ../umasim checkout --detach c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956
sh ../umasim/gradlew -p simulator installDist
~~~

On Windows use `..\umasim\gradlew.bat -p simulator installDist`. Transfer the complete contents of `simulator/build/install/career/` to the Linux service user's `~/.local/share/uma-build-advisor/career-0.15.0/`. Keep that directory private and writable by the service user so it can lock a single batch. Install OpenJDK 21 headless and util-linux with /usr/bin/java and /usr/bin/flock. There is no network fallback. Enable the separate queue service from the planning guide for asynchronous runs. Each chunk has a 26 second deadline. One background and one interactive process can run concurrently. JVM fallback uses a 128 MiB heap. Further interactive requests get a busy response. An unavailable worker leaves the regular catalog and deck comparison paths usable.

Build the native executable on the target architecture with a recent Rust toolchain. The deployed Pi used Rust 1.101 beta with the matching LLVM tools. Use the same pinned upstream data files installed above.

~~~sh
cd simulator/native
cargo build --release --locked
install -m 700 target/release/uma-career "$HOME/.local/share/uma-build-advisor/career-0.15.0/uma-career"
~~~

The binary reads newline-delimited adapter requests on stdin. The default data directory is data in its working directory. UMA_DATA overrides it. UMA_THREADS is bounded to 1–3. Supply a numeric seed directly to the binary for deterministic diagnostics. A release build works without profiling. For the measured profile-guided build, compile twice with the explicit host target. Use -Cprofile-generate on the first pass, run representative baseline and targeted requests, merge raw profiles using the matching llvm-profdata, then use -Cprofile-use with that merged profile. Keep private experiment inputs out of the public repository.

Verify through the installed MCP tool with an owned JP deck, then repeat with a second rental. Check both decks report 78 turns, estimates and the second deck's sampling errors. A Global request and a JP rental with effective_level must fail. On engine updates review scenario and roster coverage, rebuild, and keep the revision in the Gradle project and tool source link in sync.
