# Private inventory profile

The GameTora Everything backup is the supported collection interchange format. It contains separate trainee, support, and veteran collections in one versioned JSON file. The importer requires a server selection, keeps the original JSON as a private sidecar, maps exact IDs against the corresponding catalog, and reports partial sections and unresolved IDs.

## Export from GameTora

On the matching server's Collection Tracker, open **Backup → Export → Everything → Export**, then choose **Download as a file**. Export Japan and Global separately unless the Everything export explicitly contains both server sections. Keep the downloaded JSON private: it includes your collection and veteran records.

The current client format is an object with `app: "gametora"`, `game: "umamusume"`, `type: "collection"`, `version: 4`, a timestamp, and `servers`. A selected server contains some or all of `charCards`, `supports`, and `veterans`. The importer also accepts version 3; unknown future versions are parsed best-effort with a warning and their raw source is preserved. Versions 1 and 2 and share-link JSON are rejected.

GameTora server keys are normalized only through the explicit aliases in `scripts/gametora_schema.py`: `ja`, `jp`, and `jpn` identify Japan; `global`, `en`, and `gl` identify Global. The caller still supplies `--server`; an export containing only the other server is rejected. Unknown server keys are retained in the raw file and never mapped by character names.

## Import to a private candidate

Use a temporary candidate location outside the public repo. The command writes both a normalized profile and a sibling `.source.json` file containing the original export.

```powershell
python scripts/import_gametora.py `
  --server ja `
  --input "$env:USERPROFILE\Downloads\uma-col-all-2026-10-18.json" `
  --catalog-root data/ja `
  --output "$env:LOCALAPPDATA\UmaBuildAdvisor\imports\ja-current.json"
```

For Global, pass `--server global --catalog-root data/global`. The Global catalog now has an independent master. Unknown IDs remain unresolved even when a Japanese record exists.

Review the summary before syncing. `supports` and `charCards` are keyed by the exact IDs in the selected server collection. The support tracker stores limit break as an integer from 0 through 4; if an unfamiliar value shape appears, it is preserved in `raw_value` and the normalized limit break remains unknown. Trainee ownership is based on membership in the export map. Veteran records keep their raw GameTora value and expose the known fields (`card_tid`, score, stats, aptitudes, skills, factors, lineage, selected races, and note). `card_tid` maps through the catalog's verified GameTora trainee `tid`, not by name.

If a section is absent, its normalized value is `null` and its name is listed in `partial_sections`. A present empty map means the exported collection is explicitly empty. During private sync, omitted sections carry forward from the last profile; an explicitly empty section clears that section. Unknown top-level and selected-server keys remain in the normalized profile, and the complete raw export remains in the sidecar.

## Sync to the private repository

Only the local checkout of `Wayzer107/uma-jp-build-advisor-private` is an allowed sync destination. Configure a local Git credential helper; the scripts store no access token. Sync verifies the `origin` remote before writing, retains a dated profile history and the raw export, fetches the private branch, and refuses a divergent update. A failed push leaves the local private snapshot and reports the error. It never falls back to the public catalog repo.

```powershell
python scripts/sync_inventory.py `
  --server ja `
  --profile "$env:LOCALAPPDATA\UmaBuildAdvisor\imports\ja-current.json" `
  --private-repo "$env:USERPROFILE\Documents\Codex\uma-jp-build-advisor-private"
```

Use `--no-push` for a local-only private commit. This action is separate from import, so an import can be reviewed before synchronization.

## Export back to GameTora

```powershell
python scripts/export_gametora.py `
  --server ja `
  --profile "$env:USERPROFILE\Documents\Codex\uma-jp-build-advisor-private\profiles\ja\current.json" `
  --output "$env:USERPROFILE\Downloads\uma-gametora-ja.json"
```

The exporter emits a GameTora version 4 Everything backup with the selected server and every section present in the profile. It omits sections whose value is `null`, preserves source values for round trips, and reports section counts. GameTora's import preview should be reviewed before applying the backup there.

## Profile layout

The private repo keeps server snapshots separate:

```text
profiles/
  ja/
    current.json
    history/
    raw-imports/
  global/
    current.json
    history/
    raw-imports/
```

Only this private repository stores ownership, veteran/legacy details, and source exports. The public repo contains the profile schema and import/export/sync code, never an actual profile.

For each selected server, `profiles/<server>/current.json` is the sole canonical current inventory/progress record. Import candidates are proposed updates; `history/`, `raw-imports/`, and embedded `raw_value` fields preserve provenance and GameTora round trips. Readers do not merge those archives into the current collection or count them as additional owned records. The MCP projection and its pages are derived reads of `current.json`, not separately maintained profiles.

## Build lookup and presentation

For builds and comparisons, start with `build.get_context` and the selected server. For example, a Global request could include the following arguments.

```json
{
  "server": "global",
  "trainee": "Special Week",
  "support_types": ["Speed", "Power", "Wit"],
  "support_queries": ["SSR Kitasan Black Speed"],
  "skill_ids": ["200332"]
}
```

### Evidence and pagination

Use `detail: "matrix"` for a broad numeric pass (100 rows by default, up to 120). Read matrix_columns and effect_codes together. Matrix zeros can indicate absent or locked effects. Inspect exact IDs for unlocks, uniques, links and skill access. The ordinary overview returns 28 rows by default. Names alone default to 12 full results, with explicit matches first. Continue with pagination.next_offset as offset. Use outfit_offset for another five outfits. Per_type is an optional legacy page size for unnamed pools. Never equate the first page with the best candidates. Candidate order interleaves support types by character unless an explicit regular effect is requested.

Use pool owned for known copies and rental for all potential borrows, including upgraded copies. Pool all evaluates owned copies and treats the remainder as hypothetical rentals. rental_lb defaults to 4. Explicit IDs bypass pool filters. Use skill_ids to retrieve mechanics, base costs, source links and related groups. Add source_filter to browse those support sources, including unconfirmed event associations. Use inventory.query_records with detail lineage for compact ancestor positions, outfits and factors.

The planning index in each catalog is bound to the server and master hash. The exporter derives caps from support_card_limit, costs from single_mode_skill_need_point, evolution rank and condition rows from skill_upgrade_description, skill_upgrade_speciality and skill_upgrade_condition, and unique links from skill_data. Career goals join single_mode_route and single_mode_route_race to single_mode_program and race instance names. Rank, condition groups, route conditions and raw units retain their source meaning. Check selected scenario applicability. A missing or mismatched index disables the additional joins. The legacy exact-record tools expose supplemental fields too.

Use `build.compare_decks` with server, trainee_id, optional scenario_id, constraints and up to six labelled decks. Send six cards per deck with support_id, mark the rental borrowed:true and specify limit_break and optionally effective_level on Global only. JP uses performance unlock stages and ignores historical saved levels. JP scenario 15 also supports [career simulation](../simulator/README.md). The result links each deck to a common table of distinct copies. Inspect regular sums, type distribution, duplicate hints, possible native overlap and scenario evolution links. The latter include unconfirmed event sources. A linked evolution does not grant its base skill.

### Evolution and style selection

Use `build.get_context` for the exact outfit and supply `race_target` with distance and surface or an exact course. The outfit includes `saved_progress` and an `evolution_fit` review when there are indexed upgrades. Only the matching owned record supplies saved rarity and awakening. The tool also exposes these values in trainee inventory queries. Missing progress stays unknown. Targeted career reads evaluate their original setup and preserve the original scores.

Inspect `evolutions` for each replacement, base IDs, acquisition conditions and independent race checks. An awakening rank has at most one usable branch. Unavailable ranks and special unlocks are separate. Missing awakening shows potential through rank five. Static checks use matching preconditions and independent activation paths. A dependent secondary effect cannot rescue a blocked primary. A distance threshold inside a distance band is conditional until the course is fixed. Check training requirements, dynamic triggers and full prerequisite prices separately.

The default style preference compares native B or better without a known intrinsic unique conflict. First maximize compatible ranks, then conditional ranks. Review trigger quality, SP, reliability and upside within that choice. A style losing every available rank cannot be suggested when an equally or better suited style covers those ranks with at least one confirmed compatible route and none blocked. An explicit user restriction or comparison can set `user_requested_style` with the matching style, visibly labeled in the report. An analysis can always inspect an old result. A new recommendation checks the saved copy and must agree with the style of every attached simulation. Cached callers can use a clear target label or a `race_target=` preference for presentation.

For example, JP outfit #113701 has two Late base golds. Both replacements require Front, and #113701211 also requires at least 2,000 m. On long turf, the advisor selects Front ahead of a higher Late subtotal. The career engine excludes evolved effects. Conditional estimates from `build.team_trials_score` must replace the corresponding base tiers and account for SP opportunity cost.

### Career results in Build View

For each trainee send exactly five `stat_priorities` named Speed, Stamina, Power, Guts and Wit. Each needs a reason and a target string or explicit null. A variant may share those training goals by omitting the field. A partial override, a duplicate or an empty array fails validation. Simulation results are separate from goals and never inherit.

Supply `simulation` on the main deck and **each** variant. The shortest form is `{"job_id":"<completed job UUID>"}`. Repeat it when a job contains multiple displayed decks. The server uses the requesting owner’s career status lookup. It checks server, outfit, all six support IDs, LB and rental, independent of order. Only JP scenario 15 reports or the confirmation stage of a refinement qualify. Check the actual objective, scenario, race conditions, stars, awakening, factors and model before citing a job. Numeric matches alone cannot verify a natural-language target. Screening means lack percentiles.

For immediate runs send `{"runs_per_deck":30,"estimated_finish": ...}` using the exact report count and that deck’s full finish object. The display uses mean, p10, p50 and p90 for speed, stamina, power, guts, wit and skill_points. These are displayed stats and gross SP. Extra raw training fields are ignored. Direct summaries are caller-supplied. Keep the report provenance in assumptions. Do not mix samples or treat mean differences as proof of a better deck.

For a simulated primary with an explicitly untested alternative, supply the variant’s own `unsimulated_reason` instead of its simulation. A cached client can place an object with just that reason in the corresponding slot in the `simulations=` array. The variant shows targets without a measured distribution. Missing results on a tested deck still require retrieval.

For a wholly static plan, supply only a top-level `unsimulated_reason` per trainee instead of simulation fields. The table shows goals and dashes for unavailable results. Never hide missing variant results this way. For cached descriptors put one `simulations=` preference under constraints.preferences per trainee followed immediately by a JSON array of the simulation objects in primary/variant order, or a single object with unsimulated_reason. Do not mix representations. All presentation routes use the same validation.

## Build reports

Every complete presentation returns two private resources. The advisor retrieves the exact illustrated HTML and Markdown for the final presentation and attaches both to the answer without waiting for a widget click. Where a host cannot attach files, disclose the limitation and keep the original resources available. The scope is the entire selection, including both linked groups, all variants and the supplied tables. Drafts have no downloadable report. The **Save HTML**, **Download .md** and **Copy** controls in Build View are additional ways to get the reports. With a native host download capability the app requests a file only on a user click. Otherwise it can use a browser download or selectable Markdown. No public image host or report URL is needed.

HTML embeds verified WebP portraits from the installed game cache. Missing portraits retain the ID. The main report shows the authored plans, comparisons, exact rental changes, training targets, events, skills, parents, evidence and assumptions. For supported saved JP jobs the appendix covers all decks in the referenced batch or refinement confirmation, including event chains and skips, hint eligibility, purchases, activations and their gaps. Each job is listed once per trainee. An original batch difference and SE refer to that batch’s first deck. Across batches compare absolute means and percentiles under matching conditions. The two-SE check is descriptive and excludes model uncertainty. Team win remains separate.

Use completed job references wherever possible. For direct results, provide the exact deck’s optional `team_trials_points` with mean and ordered p10/p50/p90, plus original `deck_label`, `reference_label`, `race_target`, `activation_model` and setup when known. Preserve zero rates. Extra comparison batches can be supplied as `report_jobs`, up to ten job UUIDs per trainee matching the completed primary’s setup, target, owner and model. These appear in the HTML appendix without becoming suggested swaps. A stale report or mismatched job cannot supply a new comparison.

For checked prices, purchase order and team decisions, send up to five `report_tables` per trainee. Each has a title, optional note, optional placement (`overview` or `trainee`), 1–12 column names and 1–160 rows of string cells in matching order. The advisor supplies these facts from its checks. For example, show prerequisite and learned steps, effective hints, discounts and final SP alongside an explicit budget. Put team-wide tables on one row only. Cached callers may use a separate `report_tables=` or `report_jobs=` preference followed by the corresponding JSON array.

The receipt gives the server and report UUID. Use `build.get_report` with `server`, `report_id`, `format` (`html` by default, or `markdown`) and `offset` (initially 0). Append each text block in order with no separators. Follow `structuredContent.next_offset` until `has_more` is false. Check `total_chars` in UTF-16 code units. If the tool list lacks `build.get_report`, use `build.get_context` with only `server` and `topic` set to `report=<UUID>:html:0` or `report=<UUID>:markdown:0`. Use the report UUID and replace the last number with the returned offset for each subsequent chunk. Both paths use the same private snapshot and checks. The final presentation returns private resource links for both filenames, embedding Markdown when it fits. Never substitute a generated summary for the original illustrated HTML. The wire budget remains 900 KiB per call. Private local snapshots expire after 24 hours with at most 32 compressed reports per repository and server and a 12 MiB uncompressed limit per report. Expired downloads can rebuild from the validated displayed plans and available art, with a warning that extra career records may be absent. Report, display and draft IDs have separate namespaces.

## Multi-build presentation

Present the complete selection in each requested build reply. Reuse earlier calculations when they still apply, recheck the selected copies and call the presentation tool again when asked to show the deck. A returned job report or an earlier chat's widget does not display the build in the current reply. A standalone explanation of an existing card or a text-only request can skip this step. If presentation fails, report the specific error with the text fallback and keep the game artwork separate from search imagery.

Include builds for trainees the advisor chose. Unlinked presentations are independent. The first build opens immediately. Selecting a trainee switches all six supports, guidance and the active deck in place. Each trainee retains its own draft and selections within that result. **All builds** opens the comparison list. Repeated deliveries preserve the selection and comparison mode. The same mounted widget ignores shorter rosters and invalid or unrelated non-build results. An independent presentation starts in its own widget. Refinement prompts include the ordered team and identify the trainee to edit. Where the host supports text context updates, the widget shares the selected trainee and deck with the next turn. Switching sends no chat message and requires no new recommendation.

For six to ten distinct outfits or an explicit split, make two sequential calls with 1–5 trainees each on the same server. Use the first completed **Build View** UUID as `append_to` on the second call. A cached descriptor accepts `append_to=<UUID>` in the first row’s preferences of the second group. Keep `additional_builds=` in its own preference. The second receipt names both groups in **Combined roster**. The first displayed trainee in the second group carries both snapshot references. Within the 900 KiB reply limit the server includes a compressed copy of the earlier group there, plus a compatible copy in widget metadata for older clients. It prioritizes the structured copy if only one fits. The current widget checks both references, server, count, six-card decks and unique outfits before combining the groups. It opens the first new trainee and keeps both groups selectable. If neither copy is available the widget requests the exact earlier snapshot. An unavailable group cannot be silently presented as a complete team. Cached widgets may still need the restore tool. A host that omits metadata and blocks image calls can display the builds without artwork. The current component accepts split host updates and offers a retry for an interrupted transfer. Neither a draft nor a report UUID can extend a group. Duplicate outfits, cross-server links and chains fail validation. No timing window or implicit last group is used.

For two to five trainees use `build.present_lineup` once. The request has `server`, `scenario`, `evidence_checked_at` and an ordered `builds` array. Use each outfit once. A row is a full proposal without `server` or nested builds. Only the scenario and evidence date default from the group. Repeat applicable constraints on each row. Each six-card deck, rental and variant is validated independently before any proposal leads are saved. A rejected row fails the set. The result has one ordered `structuredContent.builds` array. Compare the first line of text, **Widget roster**, to the selected outfit IDs before answering. A one-trainee result for a team is incomplete.

For one trainee use `build.present_recommendation`. Hosts missing the lineup tool can still send the first build at the root and the remaining 1–4 complete rows in `additional_builds`. If that field is absent from discovery, pass a single `additional_builds=` string followed immediately by the JSON array in the first row's `constraints.preferences`. Use only one encoding. This input preserves the root proposal and `structuredContent.additional_builds`. For the encoded form the server also includes named options marked `lineup_index` so clients with old cached HTML can switch trainee and deck together. Those options are compatibility copies. The current component removes them from deck variants. All registered resource addresses serve the same current HTML.

When a template specifically requires one call per finalist, use linked `build.present_recommendation` calls. Pass `lineup` as an ordered array of two to five distinct outfit ID strings on the first complete build. On every subsequent row pass the draft UUID from the immediately preceding receipt. With a cached descriptor, put one string in `constraints.preferences` instead, first `lineup=["105302","102802"]` and then `lineup=<returned UUID>`. Keep the row’s `simulations=` and ordinary preferences separate. Do not mix with `additional_builds`. A draft receipt shows progress only. The final row revalidates the full roster and returns the ordinary multi-build result. Check the count, order and IDs in **Widget roster**.

Drafts store the submitted plans in the private SQLite cache for one hour, up to 32 immutable prefixes per private repository and server. An invalid next outfit cannot advance a draft. Reusing an earlier receipt creates a separate continuation. Drafts have their own namespace and cannot be loaded with the display replay tool. The server never groups independent presentations by time, target or user.

For complete presentations the server stores at most 32 compressed display snapshots per private repository and server in the existing local SQLite cache. Entries expire after 24 hours. The app-only `build.restore_lineup` lookup requires the exact random presentation ID and server. There is no latest-team lookup. The receipt and metadata carry a reference. Hosts that support per-widget state can retain that pointer as well. If a freshly recreated widget receives a partial result with a known lineup size, it recovers the original builds and card details or reports the gap. It never simulates careers or imports inventory. The original complete result remains usable without the cache. When all references are stripped, a recreated frame cannot distinguish a lone build from an old partial result.

The trainee artwork index uses the exact `card_rarity_data.race_dress_id` for alternate outfits. When the master lists several dresses it must include the outfit's own ID to resolve. All output keys still use the trainee's catalog ID.

For the private art cache, run `scripts/extract_game_images.py --previews-only` with the extractor environment to backfill previews from verified portraits. Regular JP extractions maintain them thereafter. The renderer reuses each image once per response. Existing caches without previews can serve full portraits with bounded app-only continuation. Missing artwork never changes a deck.

### Model-authored plans

For `build.present_recommendation` send each support_id and reason. Mark exactly one rental owned:false with proposed limit_break. Unspecified rental LB defaults to 4. Constraints accept fixed_ids, excluded_ids, rental_id and preferences. Only an explicit user or mode exception may supply rental_count 0 plus exception_reason. Preferences are text for the advisor. Encode hard restrictions as IDs. Verified data overrides legacy display fields. Missing copies in incomplete sections stay unknown. A known missing copy cannot fill an owned slot.

A pick's comparisons contain support_id, verdict (substitute, conditional or rejected), reason and optional when, confidence, evidence, borrowed, limit_break or effective_level. A selectable swap must form a valid full deck on its own. Rejected cards are reference-only. A variant supplies label, tradeoff, and simultaneous changes with replace_id, support_id, reason and optional borrowed, limit_break and effective_level. Rental status carries by slot. To move it, change both affected slots, including same-ID changes if needed. Override reasons or supply comparisons on final IDs via reviews. Primary comparisons and legacy narrative alternatives never carry to another plan. Other omitted guidance inherits the primary values. Explicit arrays replace them, including empty arrays except for the required five stat priorities. Simulation results never inherit. Override training, event_choices, evolutions, legacy_candidates, stat_priorities, skill_priorities, sources, assumptions and confidence as appropriate.

The structured plans and both reports come from the validated proposal. Cached widgets receive evolution advice in the existing guidance fields. Newer clients restore the typed fields from matching metadata. The widget adds artwork and checkpoint metadata. No swaps or further decks are generated, including when a legacy caller omits variants. Validation reports the conflicting proposal.

## MCP response projection

Start with `inventory.get_summary` for profile availability, import time, section status/counts, partial sections, and unresolved-ID count. It returns no owned records. Use `inventory.query_records` to select one section (`supports`, `trainees`, or `veterans`) and fetch relevant records rather than sending the whole collection to ChatGPT.

Queries support exact `ids`, a catalog name, alias, role or rarity in `query`, `minimum_limit_break` for supports, and `trainee_outfit_id` for trainees/veterans. Veteran `skill_id` and `factor_id` filters match exact stored IDs in the normalized fields; they do not interpret undocumented codes or search raw import copies. Unknown limit breaks do not pass a minimum filter. Combining filters requires all of them to match. Invalid filter/section combinations return an explicit error.

Query pages default to 20 records and accept `limit` 1–50 plus `offset`. Follow `pagination.next_offset`; `pagination.total` counts filtered matches. Missing sections return `records: null`, `section_status: unknown`, and an unknown total; a known empty section returns an empty array and complete pagination. Veteran summaries include IDs, score, stats, aptitudes, skills, factors, and catalog mapping. Use `detail: full` with selected veteran IDs for lineage, race history, and notes. Raw import copies are omitted in all modes. If `imported_at_utc` changes during inspection, restart paging against the updated collection.

`inventory.get_profile` remains compatible with existing callers. It reads the same stored profile but returns a compact projection for MCP. It omits per-record `raw_value` copies and top-level raw/unknown import fields; the on-disk profile, raw exports, and history are unchanged. Present support and trainee sections retain their normalized ownership data. Missing sections remain `null`, and a missing profile remains unknown ownership.

Veterans default to a page of 25. Use `veteran_offset` and `veteran_limit` (1–100) and follow `pagination.veterans.next_offset` to inspect additional pages. `total`, `returned`, and `complete` distinguish a partial page from the full collection. The server may reduce a page to keep the full text-plus-structured reply below a 900 KiB budget. If even the collection projection exceeds that budget, it returns an explicit unavailable result instead of an oversized reply or an empty inventory.

This bound matters because Secure MCP Tunnel and the SDK have a 10 MiB message ceiling. Returning a large stored profile in both `content` and `structuredContent` can exceed that ceiling even when the file itself is readable. Refresh the registered ChatGPT connection after changes to this tool's schema.

Both query and compatibility pages fit the byte budget using binary search over a contiguous prefix, avoiding repeated removal/serialization of individual veterans. A single record or mandatory metadata that cannot fit returns an explicit unavailable result; the server never silently skips records or returns an empty collection to conceal an oversized response.

Parsed files and compact projections are cached only in process memory. Every file read checks device/inode, size, and nanosecond modification/change times, so private sync, catalog publication, atomic replacement, deletion, and config edits refresh the corresponding cached value. Concurrent reads of the same version share one load. The parsed-file cache is bounded to 256 files and 64 MiB of source bytes (parsed memory can be larger); least-recently-used entries are evicted. No second progress file or database is created.
