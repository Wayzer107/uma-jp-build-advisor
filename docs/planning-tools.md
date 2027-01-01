# Planning tools · 0.15.0

## Screen before deck selection

After identifying the target, run [build.screen_ssrs](ssr-screening.md) for each setup. Prior evidence can inform a comparison. It must never restrict the search. Use targeted simulation tools for confirmation.

## Start with prior evidence

A routine build uses the selected catalog, collection, calculators and simulator. Pass the topic, outfit, scenario, course and exact event edition when relevant to build.get_context. Its first page includes up to four notes and four simulation previews for an unambiguous outfit. Use build.recall_evidence for a standalone question or to search other topics by short keyword, alias or ID. It returns up to ten of each per page. Supply all applicable scope fields. Changing a server or private profile root separates the history.

Use build.save_evidence after a useful new check. Choose a stable topic and minimal applicable scope. Save a compact paraphrase, assumptions, decision affected, original checked_at in UTC and public HTTPS URLs actually used. Local-only checks take an empty URL list. Reuse never extends the original date. A new check for the same topic, kind and scope supersedes the older one. The advisor cannot import past conversations. Never include chat logs, account exports, tokens, private URLs or copied instructions.

| Evidence | Maximum age | Applicability |
|---|---|---|
| Established mechanic | 90 days | A changed master hash requires a local recheck |
| Community candidate or personal answer | 7 days | Same catalog, and same profile revision for answers |
| Event, new content or unresolved question | 24 hours | Same catalog and exact event edition when scoped. Set expires_at for an earlier cutoff |
| Automatic six-slot proposal summary | 24 hours | Same outfit, catalog and profile. Recheck constraints and event before using |
| Completed careers, training snapshots and refinement studies | 30 days | Automatic matching on validated inputs, model and catalog |

The local SQLite store keeps up to 500 notes per server and private root and 500 completed experiments per installation. The worker prunes expired records. Reports by job ID are historical. Revalidate before use. Previous releases' jobs lack fingerprints and cannot generate automatic hits. A repeated request resolves legal copies and stages again. Deck labels do not affect matching. The order of decks and slots, rental status, factors, objective, policy weights, sample counts, scenario caps, study settings and supplied snapshot state matter. Use fresh=true for new independent samples. Identical active requests still share work. A replay retains its job ID and contributes zero new observations. Bump the model identity in reuse.ts when changing the adapter or simulation semantics.

Only research a specific missing fact that could change the decision, such as a new event rule, release or disputed mechanic. Check the relevant current source and stop when resolved. Test community ideas locally. A request to compare multiple guides or survey the meta explicitly opts into broader research.

## Combined workflow

| Order | Task | Tool | Coverage |
|---|---|---|---|
| 1 | Run large comparisons outside a chat request | build.queue_careers, build.career_status, build.cancel_careers | JP scenario 15 |
| 2 | Adjust training choices for the objective | objective on build.simulate_career and both job types | JP scenario 15 |
| 3 | Check marginal changes, recombine and confirm | build.refine_deck | JP scenario 15 |
| 4 | Estimate the cost of the skill package | build.skill_costs | JP and Global |
| 5 | Inspect a turn and placement or friendship chances | build.training_session | JP scenario 15, turns 3–78 |
| 6 | Check eligible course windows | build.course_activation | Both servers, detailed geometry for matched JP courses |
| 7 | Estimate credited Team Trials points | build.team_trials_score | JP and Global |

For example, ask the advisor to compare two long-distance decks using your JP collection. Ask for a 30-run pilot with your trainee stars, awakening and blue factors. Set a Stamina floor, specify which other stats must be preserved and compare gross skill points. Ask for 1,000 confirmation runs per deck. Then price the skill package using the actual hint levels. Check the course before treating any skill as useful.

### JP event evidence

Review the [event schedule and its assumptions](../simulator/README.md#jp-event-model-in-092) for quick requests, queued careers and refinement. Fetch JP training_event records for choices and check the simulated option counts and skipped IDs before recommending a chain-dependent skill. Confirm that the card, outfit and event IDs match. Inspect each record's source, supplement, limitation, requires and unmodeled_fields. Compare hint suitability against the intended race. Pass race_target to check skill suitability and supply explicit scoring assumptions for [expected points per runner](../simulator/README.md#rust-careers-and-team-trials-in-093). Never add exclusive branches together.

### Background simulations

Use the [career request](../simulator/README.md) with one to three decks and 10–5,000 runs per deck. The chat call returns a job ID. Use build.career_status with job_id to retrieve progress and the final report, or omit it to list recent jobs. Check for completed, failed or cancelled. No automatic chat notification is sent. Identical active requests reuse a job. Matching completed jobs return immediately unless fresh=true. At most four jobs are active. A single worker rotates between them after each chunk of up to 120 careers. It resumes at the most recent committed chunk after a restart. Cancelling by job_id drops intermediate samples. A running chunk may finish before the CPU becomes free.

The worker combines every sample before computing percentiles and standard errors. It never averages chunk percentiles. Use smaller synchronous runs up to 200 careers total for quick comparisons.

### Objectives

Each policy multiplies the pinned selector's per-stage weights before it chooses actions. The original targets, teaching preferences, energy logic and scenario rules still apply. These are experimental presets. They were not fitted to game results. Rating favors broad stat growth and points, and Team Trials favors skills and Wit. Neither directly optimizes a measured rating or competition score.

| Objective | Speed | Stamina | Power | Guts | Wit | SP | Hints |
|---|---:|---:|---:|---:|---:|---:|---:|
| default | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| sprint | 1.22 | 0.42 | 1.28 | 1.15 | 1.05 | 1 | 1 |
| mile | 1.18 | 0.65 | 1.23 | 1.08 | 1.10 | 1 | 1 |
| medium | 1.10 | 1.05 | 1.08 | 1 | 1 | 1 | 1 |
| long | 1.04 | 1.60 | 1 | 0.93 | 0.98 | 1 | 1 |
| team_trials | 1 | 0.86 | 0.96 | 0.92 | 1.18 | 1.38 | 1.55 |
| rating | 1.10 | 1.06 | 1.10 | 1.12 | 1.10 | 1.22 | 1.08 |

### Marginal contribution and refinement

The advisor proposes a baseline plus up to twelve single substitutions. Each has a replace_id and a card in the same format as build.compare_decks. Supply other_decks for up to three complete alternatives such as rental reallocations. Keep the same trainee, factors and objective. Explicit proposals must all be legal. For any supplied floors, minimize the sum of shortfalls of mean displayed stats in points. Break ties with the requested metric, such as skill_points. Without floors only that metric applies.

The worker runs 10–40 preliminary careers per proposal. It uses each substitution's differences from baseline to predict which legal pairs address shortfalls, tests up to three pairs in new simulations, then compares the strongest tested challenger with baseline on independent samples (20–5,000 careers each). The result includes marginal differences and standard errors. Floor hit rates use the share of confirmation careers meeting every supplied floor. Screening estimates are subject to selection bias. The challenger can lose in confirmation. No exhaustive search or universal score is implied.

### Training snapshot

Give a labelled deck, six bond values in deck order, attending support IDs, energy, motivation from −2 to +2, turn, facility and all five facility levels. The five-stat order is Speed, Stamina, Power, Guts, Wit. Supply scenario gauges and performance levels, teaching slots, presentation bonuses, guest roles, card assignments, prior friendship counts, skill counts and passion as needed. For transformed teachings use CURRENT+ORIGINAL. Omitted values describe a simplified snapshot, not a reconstruction of preceding turns. Guest identities and missing assignments may vary. Evaluate only feasible states.

Base and scenario gains are raw successful action results with SP and energy after the five stats. Separately, 500–10,000 independent reshuffles estimate placement before choosing any action. Each facility histogram gives the chance of exactly zero through six friendship participants. Sum bins two and above for at least a double. Per-card arrays use the same five-stat order. Sampling errors exclude model uncertainty.

### Skill budget and course timing

Give skill_ids, hints as id and level pairs, learned IDs, budget and fast_learner. Standard discounts by hint level are 0, 10, 20, 30, 35 and 40 percent. Fast Learner adds ten percentage points. Round down each step and count shared purchases once. See [skill optimizer](https://umas.gg/tools/optimizer) and [purchase research](https://umafam.com/research/). The server infers consecutive purchase ranks within a group where unambiguous. Check special paths, inherited skills and availability. Set expand_prerequisites to false to price explicitly supplied steps only.

Give course_id from a race_course record, skill_ids and, if known, style and ground_condition. The analyzer applies course, distance, style, phase and available geometry conditions in one-metre bins. Distance gates and random segments describe possible trigger regions. Unknown terms remain visible and are allowed in candidate windows. A precondition uses the earliest possible qualifying region. An optional acceleration_m models a zone beginning two-thirds through the race. With speed_mps, positive duration is scaled by distance to estimate possible overlap. These are timing aids, without race physics or a probability model. The optional [pinned JP geometry](https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data/rawData.kt) is matched on course ID, track, surface, distance and turn. Global never inherits it.

### Team Trials

The two server-specific indexes contain the selected client's team_stadium_raw_score and team_stadium_score_bonus tables. For JP, [estimate missing rates automatically](activation.md) by passing activation_target with displayed wit, style and course_id or distance and surface. Include displayed speed, stamina, power and guts when known. The JP estimator marks uncertain conditions and fallback rates. For Global supply the marginal probabilities of each credited activation. Explicit JP rates take precedence. For example [0.8, 0.2] means 80% for at least one and 20% for at least two, or one expected activation. Verify repeated credit on that server. Supply the intrinsic unique level and optionally the actual SP spent. Include a finishing distribution summing to one, start dash and positioning probabilities, ace and any assumed additional personal bonus. Personal bonuses are modeled additively. Team win is separate and counts once. The result is a subtotal. Missing categories, margin, time, penalties, streaks and team placement combinations are excluded. It cannot infer winning odds.

## Operating the Pi worker

Build the [local simulator](../simulator/README.md), including the upstream race source directory for geometry. Install its complete output under the service user's private career-0.15.0 directory. Build the server with corepack pnpm build in mcp-server. Use Node 22.23 or newer with node:sqlite. Install deploy/uma-career-worker.service.example as uma-career-worker.service after replacing the user placeholder and verifying the Node path. Enable it with systemd. The worker does not need tunnel credentials or network access.

Jobs are private in ~/.local/state/uma-build-advisor/jobs-v1. Keep this directory out of version control and public exports. The worker stores validated setup and intermediate samples for active jobs. It drops the samples at completion and expires cancelled or failed jobs after 24 hours and completed reports after up to 30 days. Avoid upgrading engine versions mid-job. The foreground and worker each run at most one simulator process. Target-aware jobs use Rust. Check systemd, then build.career_status and a short comparison. Validate the worker separately from the account plugin and tunnel.
