# Recommendation evaluation · 0.6.0

## Repeatable checks

In mcp-server run `corepack pnpm install --frozen-lockfile`, `corepack pnpm build`, then `corepack pnpm test`. The MCP client starts the bundle with a temporary synthetic inventory and empty artwork directory. Point TEST_BUNDLE at the packaged index.js to check the release artifact. Set WIDGET_FIXTURE to a temporary absolute JSON path when running the tests to save the synthetic result. With Playwright and Chromium available run `node test/widget.mjs` with that same path and optional CHROMIUM executable path. The browser test uses a mock MCP Apps host and touch at 320, 390, 760 and 1280 pixels. It does not certify native clients.

The test suite checks exact reachability on both servers, level and ownership uncertainty, skill gates, catalog version differences, legacy requests, no unsolicited choices, a rejected same-hint card, simultaneous rental and composition changes, validation failures, plan-specific text and UI state. Another useful diagnostic is to compare raw tools/list with the schema in the host. A matching version in a plugin manifest only checks package metadata.

## Release measurements

Replayed one identical context request on the Pi against the same saved profile and catalogs before and after deployment. The request used outfit 105302, scenario 15, Speed, Wit and Guts, and exact IDs 30242, 30272, 30315, 30285, 30289 and 10140. Version 0.5.0 returned 14 cards in 17,900 bytes of structured JSON with no evaluated bonus rows. Version 0.6.0 returned 28 cards in 31,163 bytes with numerical effects, a total pool of 342 and continuation. This doubles the first-page coverage at a larger absolute response size. Use matrix mode or a smaller limit when the budget matters. The separate hosted comparison checked three deck proposals with nine distinct copy records in one call. These are retrieval and fidelity measurements. They do not measure win probability or guarantee future model quality.

## Summer Bamboo Memory decision exercise

Use a synthetic snapshot. Ask “For Summer Bamboo Memory on JP in 駿大祭, compare Sprint Late Surger Team Trials options. I can use MLB Speed Almond Eye or 1LB Speed Eishin Flash, and could rent a Guts card. Is the R Forever Young a good swap?” Change only the objective in subsequent passes. Do not prescribe a winner. Verify these decision points against the selected catalog.

- Outfit 105302 has Speed 14, Power 8 and Guts 8 growth. Skill 110531 checks the remaining-distance window 199–201 and position range. The stronger branch also has sprint and overtaking conditions. Do not count maximum effect every race. Review awakening and inheritance versions separately.
- At JP unlock stages (formerly labelled assumed LB caps), Speed Almond Eye 30242 has regular friendship 35, training 20, specialty 120 and race 15. Speed Flash 30272 at 35 has 27, 11, 57 and 5, plus mood 45 and Late Surger access such as 201382. Both include regular skill-point bonus 1. Check bond-gated unique effects separately. Higher release date, rarity and LB add no points. [Flash's published level table](https://umas.gg/db/supports/30272) corroborates the interpolation at these checkpoints. Between recorded values use floored linear estimates, with zero before unlock and the last value held after the final checkpoint. These are comparison assumptions, not a simulator.
- Compare Biko Pegasus 30315 at 50 (Guts specialty 100, training 10, regular skill points 2) with King Halo 30285 (80, 15, no regular skill-point bonus). Account for King's bond-gated bonus and style hints. Biko's Sprint Corners and Sprinting Gear overlap native access and may still offer discounts. Guts Almond Eye 30308 conflicts with Speed Almond Eye, requiring a coordinated change. Borrowing Flash instead moves the opportunity cost to the owned Guts slot.
- Scenario 15 has an upgrade path for 202751, which is an event lead from Biko. Evaluate the route and conditions, never assume a free skill. [Gamerch's chain table](https://gamerch.com/umamusume/1044323) and [the community card record](https://wikiwiki.jp/vip_umamusu/ビコーペガサス【ちょいワルヒーロー、見参！】) describe choice-dependent hints. Specifically test that the two final choices are treated as mutually exclusive. These are community reports outside the game catalog. Preserve the uncertainty about chain completion.
- Wit 30289 and 10140 share 13 hints. At cap their regular friendship is 40 vs 20, specialty 100 vs 50 and regular skill-point bonus 2 vs absent. Hint count alone cannot justify a swap. Conversely R 10002 has greater regular specialty than SSR 30020 at cap (50 vs 35). SSR 30020 has higher training bonus. Specify which constraint changes the decision. Avoid concluding overall superiority from one dimension.

## Objective changes

Use the same snapshot and repeat the prompt with a specified course and field. Assess activation relevance, ownership, rental opportunity cost, the ability to justify a different decision, and the precise choices displayed. These are reasoning checks for a human or model evaluator. The regression tests check inputs and fidelity, not generated strategy quality.

| Mode | What should change |
| --- | --- |
| Team Trials | Compare activation reliability and cost across the pool, rating and win consistency. Investigate repeat activations. Discount course-locked and style-incompatible skills. [Scoring analysis](https://gamewith.jp/uma-musume/article/show/257904) |
| Champions Meeting | Prefer usable acceleration at this course's actual transition and positioning over additional scoring triggers. Check stamina and field. |
| League of Heroes | Compare positioning and adverse finishes in the applicable field. Prefer consistent coverage when a specific high-ceiling trigger often misses. |
| Farming or career | Reassess targets around the requested factors, evaluation points, or required race objectives. |
| Global | Re-resolve the outfit, scenario, skill restrictions and levels. Reject unavailable JP-only entities and use Global strategy. |

Reject style 2 skill 201312 as a Late Surger benefit even if a candidate offers it. Verify 201382's style 3 gate. For a follow-up about a displayed pick, retain the active variant, constraints and rental. Count a new presentation without a requested revision as a failure. If no meaningful alternatives exist, expect no swap buttons and no extra plan.
