# Umamusume Build Advisor Reference Data

This repository is the public, versioned source for static Umamusume game facts used by the private ChatGPT Build Advisor. The advisor keeps user inventory and training progress in a separate private repository.

## Server separation

- Japanese-server records belong under `data/ja/` and must come from verified Japanese game data.
- Global-server records belong under `data/global/` and must come from an independently verified Global source.
- Never copy Japanese availability or balance values into Global records.
- User ownership, veteran/legacy inventory, local game files, credentials, and runtime configuration do not belong here.

## Current state

The Japanese and Global catalogs come from their respective game clients. The December snapshots include 572 Japanese and 283 Global supports, 276 and 118 trainee outfits, and 2,255 and 1,007 skills. Consult each manifest for current counts and gaps. Both catalogs lack structured event outcomes.

Global search accepts Japanese aliases for records present in Global. The advisor reuses Japanese artwork for matched IDs and marks supplemental Japanese event links as unconfirmed. Global text, unlock levels, effects, skill conditions and inventory remain local to Global. For example, the same card can have identical regular bonuses and different unique-effect unlock requirements.

## Build and compare

Use `build.get_context` to read catalog coverage, collection status, trainee variants, named cards, and compact owned and rental options in one request. The role and skill filters come from the public support index. The shortlist prioritizes requested skill matches, rarity and saved limit breaks. Apply current race and scenario evidence before picking cards.

`build.present_recommendation` takes one six-card deck with short reasons and up to two variants expressed as changes to it. Each deck uses one borrowed support. The server verifies exact cards against the selected catalog and saved collection, supplies the display fields, and returns all decks together. Click a card in Build View for its rationale, bonuses by level, alternative cards or a follow-up question. See [the lookup and presentation workflow](docs/inventory-profile.md#build-lookup-and-presentation).

Every published catalog version must include a source build/hash, record counts, field coverage, unresolved relationships, and unavailable fields. Static game facts are read from this repository. The advisor must not fill server-specific catalog gaps from a live page; live community sources are checked separately for current strategy advice and cited in each recommendation.

The advisor's primary experience is a remote ChatGPT MCP plugin for web chat, with the interactive Build View rendered through the MCP Apps UI bridge. Register the remote server through OpenAI Secure MCP Tunnel in the web Plugins flow, verify its tools, then attach the verified registered app ID through `.app.json` when packaging the advisor. A healthy tunnel and a bundled MCP configuration alone do not register tools in an ordinary ChatGPT conversation. The UI is responsive and MCP tools also return a complete text recommendation. Verify connection, tool calls, and UI rendering separately in ordinary ChatGPT web and the target native mobile client using current official developer documentation and direct observations. A read-only GPT Actions REST API is included as a separate, optional text-only route through a Custom GPT if native mobile access to the MCP app is unavailable. OpenAI Secure MCP Tunnel connects ChatGPT to the local MCP process without publishing the private inventory or exposing a public MCP server; the local package can also run through `stdio` in compatible local hosts. The MCP tools read these catalogs and the private server profile, expose ID/name lookup and maintenance actions, and render a structured build recommendation with six support slots, trainee, legacy candidates, swaps, priorities, assumptions, and evidence. Strategy is researched live for each build; the skill ranks Japanese-server community analysis ahead of generic Global guides and uses commercial guide sites only with corroboration. The same prebuilt MCP bundle can run on Windows or a 64-bit Raspberry Pi Linux host. Run catalog refreshes on Windows where the installed game data is available; the Pi can serve and sync the published catalogs and private inventory. The separately packaged local plugin does not contain inventory or the local game database. See [ChatGPT online setup](docs/local-plugin-setup.md), [mobile and web setup](docs/mobile-chatgpt-setup.md), [inventory profile and sync](docs/inventory-profile.md), and [catalog coverage](docs/reference-coverage.md).

## Updating

Use `python scripts/export_catalog.py --refresh-gametora --output-root .staging/ja` against the installed game data, review the generated records and `coverage-report.json`, then promote the accepted catalog into `data/ja/` as an explicit repository update. The refresh saves versioned GameTora support and trainee ID/slug snapshots under the ignored `.staging/gametora/` folder. `python scripts/init_global_catalog.py` initializes the Global source as unavailable; never use it to mirror JP facts. Inventory imports and private synchronization use a different toolchain and a different repository.

See `docs/superpowers/specs/2026-10-18-uma-jp-build-advisor-design.md` and the implementation plans in `docs/superpowers/plans/` for the current architecture and workflow.
