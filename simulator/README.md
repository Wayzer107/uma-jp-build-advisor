# JP career simulator

See [planning tools](../docs/planning-tools.md) for background jobs, policy weights, refinement and the session calculator. The 200-run total below applies only to synchronous requests.

The optional Linux worker runs [mee1080/umasim at c4a32d5](https://github.com/mee1080/umasim/tree/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956) locally. Its [scenario notes](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/data/shuntaisai_memo.md) and [policy notes](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/data/shuntaisai_ai.md) describe assumptions. This directory's adapter is licensed under AGPL-3.0-or-later, as is umasim. See [LICENSE](LICENSE). The linked upstream revision and this directory provide the corresponding sources and build instructions. No upstream JAR or game data is committed here.

## How to use it

In ChatGPT ask to simulate two proposed decks on JP in 朋、史解き ―午式駿大祭―. Give the outfit, trainee stars, awakening rank and up to six blue factors, or request a no-factor baseline. The advisor can look up owned cards and propose the decks. For example, ask it to vary just the borrowed Guts support and compare skill points, Speed saturation and the low end of the Power distribution. Review the assumptions before using the results.

Call `build.simulate_career` with `server="ja"`, `scenario_id="15"`, `trainee_id` as a string, integer `rarity` and `awakening`, `factors` such as `[{"stat":"wit","stars":3}]` or `[]`, and one to three labelled `decks` as for `build.compare_decks`. Keep the baseline first. For synchronous calls the default is 30 runs per deck, minimum 10 and maximum 200 total. Each deck uses six distinct cards and normally one rental. The server checks JP records, ownership, stages, character conflicts and constraints before starting the process. The worker receives numeric setup, cards, factors and a compact event plan with JP skill names. It never needs a profile, secret, link, name or user-supplied path. It reads five files locally. Course analysis separately reads the pinned track geometry extracted at build time.

JP has used performance unlocks since [October 7, 2025](https://umamusume.jp/news/detail?id=2806). Use `limit_break` 0–4. A rental defaults to stage 4. Saved levels are ignored. Legacy checkpoint numbers are internal lookups for the stage's regular effects. Unique effects have no level gate and can still have activation conditions. Global uses separate data and retains level handling.

## Reading the results

Every sample runs 78 turns using a fresh Shuntaisai selector with default or objective-adjusted weights and random events. This is a fixed automated play style. The engine is a community approximation with a separate frozen roster. Newly added cards, outfits, special effects and events may be missing or modeled differently. Unsupported records cause an error. Re-run the same comparison if a narrow result matters. Only the supplied blue factors enter the inheritance model. Goal races consume turns. The model does not resolve racing, choose skill purchases or predict winning.

- `estimated_finish` reports nearest-rank percentiles, means and the number of runs at the scenario base cap. For five stats the display estimate halves points over 1200 at the end, rounds down, then limits the value to 1200 plus the JP scenario's recorded increase. Per-turn rounding and extra inherited cap increases are omitted. Skill points remain gross. Raw means are engine units, including any overshoot. Training raw means sum selected training action results and exclude later events.
- Mean action counts describe the policy. Per-card session counts include selected training attempts and friendship appearances, with overlaps possible. Hints count training sessions with a hint. These counts do not measure how many points a card caused.
- Each delta is the mean minus the first deck's mean. Its standard error is the square root of the sum of the two independent sample variances divided by their respective run counts. It measures sampling noise only. The tool does not rank decks. A result close to zero relative to its error offers weak evidence.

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
- The policy favors continuing chains and scores stats, skill points, energy headroom, mood, bond and capped hint levels. It chooses the lowest-scoring eligible outcome per option and uses lower endpoints for ranges. These assumptions can underestimate gains. The model does not check hint suitability for a race or buy skills. Verify the intended distance and style independently.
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

On Windows use `..\umasim\gradlew.bat -p simulator installDist`. Transfer the complete contents of `simulator/build/install/career/` to the Linux service user's `~/.local/share/uma-build-advisor/career-0.9.2/`. Keep that directory private and writable by the service user so it can lock a single batch. Install OpenJDK 21 headless and util-linux with /usr/bin/java and /usr/bin/flock. There is no network fallback. Enable the separate queue service from the planning guide for asynchronous runs. The server starts one JVM per chunk with a 128 MiB heap and 26 second deadline. One background and one interactive JVM can run concurrently. Further interactive requests get a busy response. An unavailable worker leaves the regular catalog and deck comparison paths usable.

Verify through the installed MCP tool with an owned JP deck, then repeat with a second rental. Check both decks report 78 turns, estimates and the second deck's sampling errors. A Global request and a JP rental with effective_level must fail. On engine updates review scenario and roster coverage, rebuild, and keep the revision in the Gradle project and tool source link in sync.
