# JP career simulator

See [planning tools](../docs/planning-tools.md) for background jobs, policy weights, refinement and the session calculator. The 200-run total below applies only to synchronous requests.

The optional Linux worker runs [mee1080/umasim at c4a32d5](https://github.com/mee1080/umasim/tree/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956) locally. Its [scenario notes](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/data/shuntaisai_memo.md) and [policy notes](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/data/shuntaisai_ai.md) describe assumptions. This directory's adapter is licensed under AGPL-3.0-or-later, as is umasim. See [LICENSE](LICENSE). The linked upstream revision and this directory provide the corresponding sources and build instructions. No upstream JAR or game data is committed here.

## How to use it

In ChatGPT ask to simulate two proposed decks on JP in 朋、史解き ―午式駿大祭―. Give the outfit, trainee stars, awakening rank and up to six blue factors, or request a no-factor baseline. The advisor can look up owned cards and propose the decks. For example, ask it to vary just the borrowed Guts support and compare skill points, Speed saturation and the low end of the Power distribution. Review the assumptions before using the results.

Call `build.simulate_career` with `server="ja"`, `scenario_id="15"`, `trainee_id` as a string, integer `rarity` and `awakening`, `factors` such as `[{"stat":"wit","stars":3}]` or `[]`, and one to three labelled `decks` as for `build.compare_decks`. Keep the baseline first. For synchronous calls the default is 30 runs per deck, minimum 10 and maximum 200 total. Each deck uses six distinct cards and normally one rental. The server checks JP records, ownership, stages, character conflicts and constraints before starting the process. The worker receives only numeric setup and cards plus blue factor choices. It never needs a profile, secret, link, name or user-supplied path. It reads five files locally. Course analysis separately reads the pinned track geometry extracted at build time.

JP has used performance unlocks since [October 7, 2025](https://umamusume.jp/news/detail?id=2806). Use `limit_break` 0–4. A rental defaults to stage 4. Saved levels are ignored. Legacy checkpoint numbers are internal lookups for the stage's regular effects. Unique effects have no level gate and can still have activation conditions. Global uses separate data and retains level handling.

## Reading the results

The parallel adapter schedules independent careers from one deck at a time on up to three JVM threads per process. Each career has its own simulator, selector, event queue and history. Deck and sample order are preserved. For a serial control run, pass `-Duma.career.workers=1` before the Java main class. This setting also accepts 2 or 3. It affects scheduling only. An interactive call and a background chunk can overlap, so their combined demand can exceed the four cores on the Pi. The snapshot calculator bypasses this pool.

Production requests continue to sample fresh randomness when executed. Matching the deck and objective alone does not reproduce an individual career. See the [controlled comparison](parallel-comparison.md) for what was held constant during verification.

Every sample runs 78 turns using a fresh Shuntaisai selector with default or objective-adjusted weights and random events. This is a fixed automated play style. The engine is a community approximation with a separate frozen roster. Newly added cards, outfits, special effects and events may be missing or modeled differently. Unsupported records cause an error. Re-run the same comparison if a narrow result matters. Only the supplied blue factors enter the inheritance model. Goal races consume turns. The model does not resolve racing, choose skill purchases or predict winning.

- `estimated_finish` reports nearest-rank percentiles, means and the number of runs at the scenario base cap. For five stats the display estimate halves points over 1200 at the end, rounds down, then limits the value to 1200 plus the JP scenario's recorded increase. Per-turn rounding and extra inherited cap increases are omitted. Skill points remain gross. Raw means are engine units, including any overshoot. Training raw means sum selected training action results and exclude later events.
- Mean action counts describe the policy. Per-card session counts include selected training attempts and friendship appearances, with overlaps possible. Hints count training sessions with a hint. These counts do not measure how many points a card caused.
- Each delta is the mean minus the first deck's mean. Its standard error is the square root of the sum of the two independent sample variances divided by their respective run counts. It measures sampling noise only. The tool does not rank decks. A result close to zero relative to its error offers weak evidence.

## Rebuild and install

Use a JDK 25 build host, a clean sibling checkout named umasim and the pinned upstream wrapper. From the public advisor repository root run

~~~sh
git clone --filter=blob:none --no-checkout https://github.com/mee1080/umasim.git ../umasim
git -C ../umasim checkout --detach c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956
sh ../umasim/gradlew -p simulator installDist
~~~

On Windows use `..\umasim\gradlew.bat -p simulator installDist`. Transfer the complete contents of `simulator/build/install/career/` to the Linux service user's `~/.local/share/uma-build-advisor/career-0.8.0/`. Keep that directory private and writable by the service user so it can lock a single batch. Install OpenJDK 21 headless and util-linux with /usr/bin/java and /usr/bin/flock. There is no network fallback. Enable the separate queue service from the planning guide for asynchronous runs. The server starts one JVM per chunk with a 128 MiB heap and 26 second deadline. One background and one interactive JVM can run concurrently. Further interactive requests get a busy response. An unavailable worker leaves the regular catalog and deck comparison paths usable.

Verify through the installed MCP tool with an owned JP deck, then repeat with a second rental. Check both decks report 78 turns, estimates and the second deck's sampling errors. A Global request and a JP rental with effective_level must fail. On engine updates review scenario and roster coverage, rebuild, and keep the revision in the Gradle project and tool source link in sync.
