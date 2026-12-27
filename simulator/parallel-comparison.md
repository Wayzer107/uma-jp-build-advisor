# Parallel career execution with the original training policy

This comparison uses public advisor revision `2533125c` and umasim `c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956`. It covers JP scenario 15 with the upstream random event model. It does not evaluate a different event model or claim accuracy against live gameplay.

## What changed

Only the scheduling of independent careers changed. The selector, score weights, candidate order, tie breaking, training math, event rules, 78 turns, sample fields and deck order stay fixed. All 616 upstream class files under `io/` were byte-identical between the two release builds. The serial JAR built from the baseline also matched the original Pi JAR by SHA-256.

## What matched

In temporary diagnostic builds on Windows, both schedules used the same seeded random stream per deck and sample. The comparison included shuffles, high-risk failure penalties, event and hint choices, placement and action outcomes. For each selector call we compared the turn, status, scenario status, available action names, score vector, selected index and name. For every turn we also compared the selected action, outcome, status and scenario status after the turn. Finally we compared every returned sample field.

Three synthetic decks with ten careers per deck ran under each of default, sprint, mile, medium, long, Team Trials and rating. The two outfits used across the suite were Summer Bamboo Memory and Special Week. All 210 pairs matched over 16,380 turns and 23,730 selector calls. Repeating the sprint and Team Trials subset on the Pi gave the same agreement across 60 pairs. These repeats overlap with the original sample.

As a sensitivity check, doubling only the sprint Speed multiplier from 1.22 to 2.44 in one diagnostic request changed decisions and final stat vectors in all 30 paired careers. This intentional change was confined to the comparison. The distributed code includes neither a policy change nor the temporary random stream and trace instrumentation.

## Raspberry Pi 400 timings

Isolated Java 21 processes with the server JVM flags, the same six-card synthetic Bamboo Memory deck and no factors produced these wall times. They include JVM startup and data loading. They exclude queue, MCP and ChatGPT latency.

| Careers | Original serial | Three threads |
|---:|---:|---:|
| 10 | 2.85 s | 2.54 s |
| 120 | 9.90 s | 6.32 s and 6.74 s |
| 200 | 15.14 s (earlier run) | 8.83 s |

At 120 careers, peak resident memory increased from 84 MiB to about 94–95 MiB. CPU time increased from 11.7 to 14.5–15.0 seconds across cores. Concurrent workloads may change the result.

## How to evaluate later changes

Keep the engine, policy, event model, roster and random stream versions separate. Compare scheduler or engine changes with the original policy and event model first. Trace the first divergent decision before attributing a change to final stats. Then freeze the validated engine and compare policies across a separate set of paired careers. After a decision diverges the two paths may consume randomness differently. Use independent confirmation samples for any selected winner. Check modeled transitions against observed gameplay separately.
