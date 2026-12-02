# Global reference data

This directory is the Global-server catalog, generated from the installed Global client's own `master.mdb` with `python scripts/export_catalog.py --server global`. Its text is the game's English `text_data`; no Japanese record, Japanese availability, or Hachimi dictionary entry was used.

Current state: `incomplete`. See `manifest.json` for the source hash and counts and `coverage-report.json` for the validator's result.

- Event choices, rewards, and branch conditions are unavailable (the Global master has no structured outcome payload, and two branch tables are absent).
- Trainee special skill upgrades and scenario special skill upgrades are unavailable (two tables are absent from the Global master).
- Story timelines were not extracted for Global, so most event records have no story asset.
- GameTora publishes no Global-scoped support or trainee card feed, so the full cross-check was not run. See `docs/reference-coverage.md` for the partial gacha-pool check and its unresolved IDs.

Rebuild only from the Global client after a deliberate review: `python scripts/export_catalog.py --server global --output-root data/global`, then `python scripts/validate_catalog.py --server global --catalog-root data/global`.
