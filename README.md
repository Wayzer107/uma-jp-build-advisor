# Umamusume Build Advisor Reference Data

This repository is the public, versioned source for static Umamusume game facts used by the private ChatGPT Build Advisor. The advisor keeps user inventory and training progress in a separate private repository.

## Training calibration · 0.24.0

The [JP scenario 15 dataset](mcp-server/calibration/README.md) covers 184,320 synthetic careers across 15,360 decks and 64 characters. The optimizer uses the fitted training estimates alongside local measurements. MCP, Build View and reports distinguish held-out errors from fresh finalist evidence. Run the calibration audit to reproduce subgroup results and check source compatibility before reusing the model.

## Adaptive optimization · 0.23.0

For JP scenario 15 use [build.optimize_deck](docs/ssr-screening.md#background-optimization) to compare support distributions, rental choices and optional saved lineages. The worker screens the complete SSR catalog, tests diverse challengers, and repeats finalist careers on fresh samples. Build View and both reports display matching evidence, uncertainty and setup limits.

## SSR screening · 0.16.0

Before choosing supports, use [build.screen_ssrs](docs/ssr-screening.md) to evaluate every eligible SSR in both owned and rental configurations. Inspect specialist rankings, slot alternatives and controlled career comparisons. Coverage and search limits travel with the evidence.

## Build View checks · 0.15.2

The [release checks](docs/build-view-testing.md) exercise the interactive widget in Chromium and WebKit with synthetic MCP responses, including six trainees, 24 decks, interrupted deliveries and older cached readers. From `mcp-server/`, run `corepack pnpm test` for development or `corepack pnpm release:stage` to refresh the packaged bundles after both browser suites pass.

## JP Team Trials activation · 0.15.0

The [activation estimator](docs/activation.md) checks each career’s displayed stats before buying skills. It estimates spurt, duel, lane and spacing requirements. New, unrecognized conditions receive a labeled 50% probability before the Wit check. The planner still excludes incompatible skills. Historical v1 studies remain available by ID and are separate from v2 comparisons.

## Full lineup and two reports in chat · 0.14.2

The final presentation now supplies two private report resources. The advisor retrieves and attaches both the illustrated HTML and Markdown in the answer. The [report instructions](docs/inventory-profile.md#build-reports) include a fallback for older tool lists. The widget can display a linked group from its own response even when the host blocks additional tool calls. Saved snapshots and exports stay on the private backend.

## Evolution-aware style selection · 0.14.1

The advisor [compares outfit evolutions](docs/inventory-profile.md#evolution-and-style-selection) before using career points to choose a style. Base golds and evolved skills can have opposite race conditions. Build View and the downloadable reports show compatible, conditional and blocked upgrades and flag differences between the saved trainee and the simulated copy.

## Illustrated build reports and linked lineups · 0.14.0

Every completed Build View includes **Save HTML**, **Download .md** and **Copy**. The offline HTML puts runner portraits, six-card decks, rentals, reasons and skill plans alongside score ranges. Open a deck to inspect changes and tradeoffs. The [career appendix](docs/inventory-profile.md#build-reports) includes other tested decks from the same completed jobs, with purchases, event counts and activation estimates. Markdown covers the displayed plans and submitted tables.

For six to ten trainees the advisor sends two [linked groups](docs/inventory-profile.md#multi-build-presentation). Even if the client keeps only the second widget, its switcher and downloads cover both groups. Attachments and native downloads depend on the chat host.

Two to five finalists share one trainee switcher. When a prompt requires one call per finalist, the advisor can link the rows in order and show the whole lineup on the final call. An untested variant shows training targets without copying another deck’s simulated results.

A repeated or partial tool result keeps the complete lineup and your current selection in the open widget. A recreated widget can recover the same [multi-trainee presentation](docs/inventory-profile.md#multi-build-presentation) from a short-lived private snapshot.

Every deck shows Speed, Stamina, Power, Guts, Wit and gross SP. Simulated plans include run count, means and P10/P50/P90. Switch decks to see mean changes from the recommendation and the reasons for all six picks. [Presentation inputs](docs/inventory-profile.md#career-results-in-build-view) support direct summaries and completed jobs.

Ask for a new build, a revision or a saved deck again. For a single trainee the advisor calls `build.present_recommendation` with six supports and any alternate decks. It can reuse a previous simulation without running new careers. The widget shows verified game art, rental status and guidance. You can ask for text only or ask about a card without reopening the build.

Ask for up to ten trainees together on one server, with up to five per group. The advisor sends teams through `build.present_lineup`, which requires two to five distinct outfits and a complete deck for each. The first full build opens immediately. Select a name or portrait above the deck to switch trainees. Each remembers its deck choice, selected support, guidance tab and draft edits while the widget is open. Choose **All builds** to compare every six-card deck and rental. See [multi-build presentation](docs/inventory-profile.md#multi-build-presentation) for the request format and compatibility path.

## Rust careers and Team Trials · 0.9.5

Read the [race target and scoring guide](simulator/README.md#rust-careers-and-team-trials-in-093) for compatible event choices, per-career skill budgets and estimated personal points per race. A complete JP target enables [automatic skill activation estimates](docs/activation.md). For a finished runner, enter displayed Wit and a target in build.team_trials_score. Use the same model for synchronous, queued and refinement requests.

## JP events · 0.9.2

Read [choice coverage, simulation assumptions and source hashes](simulator/README.md#jp-event-model-in-092). JP event records include per-event sources, reward branches, prerequisites and fields omitted from simulation. The GameTora importer checks the JP story and owner and verifies skill IDs. Simulation reports expose applied and skipped events, card chain coverage and skill hint gains.

## Reusable evidence · 0.9.0

Start with the selected collection, catalog, calculators and simulation history. The first page of `build.get_context` includes prior evidence. Use `build.recall_evidence` to find answers and completed jobs across conversations. Record new reusable findings with `build.save_evidence`. Simulation tools automatically check matching experiments. [Scope, retention and fresh runs](docs/planning-tools.md).

## Simulation and planning tools

See the [combined workflow and tool guide](docs/planning-tools.md) for background jobs, objective-specific training, automatic candidate refinement, training snapshots, placement probabilities, skill budgets, course windows and Team Trials estimates.

## Career simulation

For JP scenario 15 the advisor can compare one to three proposed decks across repeated 78-turn careers. See the [simulator guide](simulator/README.md) for setup, source and limitations. JP uses performance unlock stages only. Global uses its own support levels and static deck comparisons.

## Server separation

- Japanese-server records belong under `data/ja/` and must come from verified Japanese game data.
- Global-server records belong under `data/global/` and must come from an independently verified Global source.
- Never copy Japanese availability or balance values into Global records.
- User ownership, veteran/legacy inventory, local game files, credentials, and runtime configuration do not belong here.

## Current state

The Japanese and Global catalogs come from their respective game clients. The December snapshots include 572 Japanese and 283 Global supports, 276 and 118 trainee outfits, and 2,255 and 1,007 skills. Consult each manifest for current counts and gaps. The base catalogs lack structured event outcomes. JP has a [separate community event supplement](simulator/README.md#jp-event-model-in-092) for reference and career calculations.

Global search accepts Japanese aliases for records present in Global. The advisor reuses Japanese artwork for matched IDs and marks supplemental Japanese event links as unconfirmed. Global text, unlock levels, effects, skill conditions and inventory remain local to Global. For example, the same card can have identical regular bonuses and different unique-effect unlock requirements.

## Build and compare

Use `build.get_context` to investigate the selected server, outfit, scenario, skill sources and the full paged card pool. Use `detail: "matrix"` for broad numeric scans, then expand exact IDs. Compare proposed six-card plans with `build.compare_decks`. The advisor interprets the evidence in light of current strategy and player constraints.

`build.present_recommendation` validates the model's choices and returns the interactive Build View and text. Every substitution, rejection and variant is optional and model-authored. See [lookup and presentation](docs/inventory-profile.md#build-lookup-and-presentation) and [evaluation and testing](docs/recommendation-evaluation.md).

Every published catalog version must include a source build/hash, record counts, field coverage, unresolved relationships, and unavailable fields. Static game facts are read from this repository. The advisor must not fill server-specific catalog gaps from a live page. Cite dated external evidence when used.

The advisor's primary experience is a remote ChatGPT MCP plugin for web chat, with the interactive Build View rendered through the MCP Apps UI bridge. Register the remote server through OpenAI Secure MCP Tunnel in the web Plugins flow, verify its tools, then attach the verified registered app ID through `.app.json` when packaging the advisor. A healthy tunnel and a bundled MCP configuration alone do not register tools in an ordinary ChatGPT conversation. The UI is responsive and MCP tools also return a complete text recommendation. Verify connection, tool calls, and UI rendering separately in ordinary ChatGPT web and the target native mobile client using current official developer documentation and direct observations. A read-only GPT Actions REST API is included as a separate, optional text-only route through a Custom GPT if native mobile access to the MCP app is unavailable. OpenAI Secure MCP Tunnel connects ChatGPT to the local MCP process without publishing the private inventory or exposing a public MCP server; the local package can also run through `stdio` in compatible local hosts. The MCP tools read these catalogs and the private server profile, expose ID/name lookup and maintenance actions, and render a structured build recommendation with six support slots, trainee, legacy candidates, swaps, priorities, assumptions, and evidence. Use targeted current research only for a material gap in event rules, new content or mechanics. Expand on explicit request. Test community ideas locally. The same prebuilt MCP bundle can run on Windows or a 64-bit Raspberry Pi Linux host. Run catalog refreshes on Windows where the installed game data is available; the Pi can serve and sync the published catalogs and private inventory. The separately packaged local plugin does not contain inventory or the local game database. See [ChatGPT online setup](docs/local-plugin-setup.md), [mobile and web setup](docs/mobile-chatgpt-setup.md), [inventory profile and sync](docs/inventory-profile.md), and [catalog coverage](docs/reference-coverage.md).

## Updating

Use `python scripts/export_catalog.py --refresh-gametora --output-root .staging/ja` against the installed game data, review the generated records and `coverage-report.json`, then promote the accepted catalog into `data/ja/` as an explicit repository update. The refresh saves versioned GameTora support and trainee ID/slug snapshots under the ignored `.staging/gametora/` folder. `python scripts/init_global_catalog.py` initializes the Global source as unavailable; never use it to mirror JP facts. Inventory imports and private synchronization use a different toolchain and a different repository.

See `docs/superpowers/specs/2026-10-18-uma-jp-build-advisor-design.md` and the implementation plans in `docs/superpowers/plans/` for the current architecture and workflow.
