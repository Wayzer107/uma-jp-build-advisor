# Optimizer implementation plan

**Goal** Make full-catalog searches reproducible and show how far each result was tested.

**Architecture** Keep foreground screening. Persist private adaptive studies in the worker database. Bind evidence to current inputs and render a compact snapshot in saved builds.

**Stack** TypeScript, SQLite, Rust, React and the existing MCP/browser gates.

For each item first exercise the missing behavior with a regression, implement it and rerun that test.

1. Add optimization.ts and worker dispatch. Test fresh finalist batches, uncertainty, stale setup rejection and cancellation.
2. Extend valuation.ts and screen.ts. Test priced purchases, caps, unique and evolution evidence with unknown requirements.
3. Extend deck-search.ts. Test diverse seeds, calibrated estimates and multi-slot recovery after a changed winner.
4. Test native support mechanics and events with cargo test. Keep unsupported interactions explicit.
5. Test inheritance.ts with saved family records, deduplication and missing data. Compare multiple lineages within the study.
6. Test racing.ts for course, style, conditions and stamina sensitivity. Use separate competitive metrics.
7. Render optimization evidence in Build View and both reports. Exercise old and new results through pnpm release:stage and release:check. Recheck JP #109401 and all three MLB cards privately.
