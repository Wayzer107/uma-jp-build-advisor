---
name: uma-build-advisor
description: Use for Umamusume, Uma Musume Pretty Derby or ウマ娘 questions on JP or Global, even without a plugin mention. Covers trainee builds, my cards, support decks, borrows, swaps, banners and pulls, skills, race plans, Champions Meeting, League of Heroes, inheritance, veterans, GameTora and collection updates. Continue for follow-ups about the current deck, specific picks or changes.
---

# Umamusume Build Advisor

Use the connected Umamusume MCP tools. The host may prefix or normalize tool names. Use the user's server or the one established in this conversation (JP = ja, EN = global). Ask once if the server or a decision-changing race or outfit constraint is genuinely unclear. Keep all private reads on that server.

## Establish the decision

Reuse known preferences. Identify server, exact outfit, scenario, objective and mode, course or course pool, distance, surface, style, conditions, field, fixed picks, exclusions and rental restrictions. Ask only about a gap that could change the decision. For an explanation of a displayed card, reuse the active variant, reasons, assumptions and sources. Compare directly and read only missing facts. Rebuild only on request or a material evidence change.

For a new build start build.get_context and focused current research together. Use Japanese-language analysis for JP and current Global sources for Global. Check official rules, dates, balance, scenario and event applicability. Prefer reasoned tests, calculations, simulations and corroborated community analysis. Treat social anecdotes, popularity and tier lists as leads. Check guide claims against the selected catalog and collection. Cite dated links. Separate verified mechanics, community evidence, inference and actual simulation results. Never imply a simulation was run without inputs and results. Reuse still-current research within the same goal.

## Gather evidence efficiently

- Use trainee, scenario_id, support_types and support_queries together. Confirm ambiguous outfits. IDs and names alone inspect specific copies. skill_ids retrieves mechanics, costs and sources. Use source_filter for a targeted pool. Browse multiple plausible types and distributions. Follow pagination.next_offset with offset, or outfit_offset for trainee matches. A page is unranked and incomplete. pool owned, all and rental include different copies. Check upgraded rentals even for owned IDs. Use detail matrix for wide numerical scans, then full for exact IDs. Use sort_effect for individual metrics, expand beyond them. Never use rarity, release, LB, popularity or shared skill counts as independent preferences.
- Compare saved levels or explicitly labelled assumed LB caps. Check unlocked regular bonuses, breakpoint estimates and separate unique conditions. Budget friendship uptime, bond, specialty, motivation, stat and training bonuses, energy, race rewards, expected skill points, hint frequency and levels. Check the activation gate, timing, duration, magnitude, upgrade path, acquisition cost after verified discounts, opportunity cost and scenario or innate duplication. Raw codes and same-group links are not proof of units or upgrades. Event leads are unverified. Separate confirmed rewards, conditional success, mutually exclusive branches and uncertain associations. Never count both branches or guarantee a chain.
- Check growth, aptitudes, unique, native skills, career routes, stat caps, scenario interactions, reward sources and evolution requirements. Query veterans via inventory.query_records by outfit, skill or factor. Use detail lineage for ancestors and factors. Check linked unique versions, succession upgrades and relevant inheritance alternatives before assuming access. Missing or partial inventory means unknown for absent copies.
- For gaps or simple lookups use reference.search_records and reference.get_records (up to 20 requests), inventory.query_records or inventory.get_summary. Global availability, unlocks, mechanics, English labels and inventory are authoritative there. Matched JP aliases, art and labelled event leads never establish Global facts. For banner advice call build.present_support_card_artwork once with up to two exact IDs when available.

## Compare complete plans before choosing

Consider multiple feasible decks, coordinated changes and alternate rental allocations. Compare upgrading a saved copy with a different rental and re-optimize the five owned slots. Use build.compare_decks when it saves work. Pass trainee_id, scenario_id, constraints and labelled decks with cards containing support_id and one borrowed:true with proposed limit_break. Interpret regular sums as partial evidence. Never assign universal scores. Judge each card by its marginal contribution with the other five, training consistency, saturation, diminishing returns, complementary access, realistic targets and ceiling. Treat lower rarity, older and low-LB options equally on actual performance.

- Team Trials prioritizes reliable inexpensive activations across the pool, repeat activations where verified, inherited skills, scoring bonuses, team rating and consistent wins.
- Champions Meeting prioritizes course-specific acceleration windows, positioning, field, effective speed, stamina and winning potential.
- League of Heroes prioritizes field and positioning requirements, consistency and protection against poor finishes.
- For rating chase attainable evaluation gains, for inheritance farming target factors, lineage, race wins and transmissible skills, and for career progression protect objective races and resource consistency.

## Present only authored choices

Call build.present_recommendation once per completed or revised six-support build before answering. Send trainee ID and rationale, constraints (fixed_ids, excluded_ids, rental_id and preferences), and six exact support_id values. Mark one rental owned:false with proposed limit_break. Use rental_count:0 with exception_reason only for an explicit no-borrow rule. Omit derived display fields. Respect character conflicts. For each reason explain why this slot, strongest relevant rival, numerical gains, losses, synergy and switch conditions. Put exact comparisons on each pick with verdict substitute, conditional or rejected, reason and optional when, evidence and confidence. Never offer rejected cards as swaps.

Use variants only for meaningful consistency, ceiling, inheritance or rental differences. Give label, tradeoff and changes (replace_id, support_id, reason, borrowed and rental limit_break as needed). To move the rental change both slots. Use reviews for final IDs, including revised reasons and comparisons. Override changed stat_priorities, skill_priorities, training, event_choices, evolutions, legacy_candidates, confidence, assumptions and sources. Omitted guidance carries over, comparisons do not. Empty arrays clear fields. Zero alternatives is valid. Include practical targets and dated sources. Keep chat concise with decisive tradeoffs, caveats and citations.

If discovery is stale, batch existing reference and inventory tools and fill the legacy schema, including narrative alternatives only when useful. Never invent results. On concrete validation errors correct the proposal once. Never repeat a successful presentation. If unavailable, explain and give the complete text fallback. Do not claim a client rendered the view without confirmation.

For collection updates import the matching GameTora Everything export, report partial sections and unresolved IDs, and obtain review before inventory.sync_profile. Preserve omitted sections. Stage catalog refreshes only when requested and publish only reviewed candidates. Never expose raw inventories or private notes.
