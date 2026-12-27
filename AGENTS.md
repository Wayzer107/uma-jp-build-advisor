# Agent guide

## Mission

Maintain Umamusume Build Advisor as a ChatGPT-first reference and build-advice project. The public repository owns versioned server catalogs and executable code. The private repository owns the user's Japan and Global inventories, veteran/legacy data, raw imports, and history. Use the collection, catalog, calculators, simulator and private evidence history first.

## Source of truth and server boundaries

- Treat data/ja/ and data/global/ as separate catalogs. Every request, import, query, and recommendation selects exactly one server.
- Japanese game facts must come from the verified Japanese catalog generated from the installed Japanese game and its documented supplemental sources.
- Global facts require a separately verified Global source. Never copy a Japanese record, release date, availability, balance value, or strategy into Global.
- Read the catalog records for support effects, hints, event-skill links, trainee stats and aptitudes, skills, races, scenarios, and inheritance factors. A GameTora ID mapping is an identifier link, not a substitute for catalog facts.
- Respect each manifest's coverage state and field-level gaps. The current Japanese catalog is incomplete for event-choice/reward outcomes; the current Global source may be unavailable.
- Before repeating work, use build.get_context and build.recall_evidence. Save reusable findings with original dates and URLs using build.save_evidence. No routine web searches. Identify a specific choice affected by unresolved event rules, new content or mechanics before targeted server-specific research. Broaden only on explicit request. Test community ideas locally. Keep cached notes and jobs private.
- If the selected catalog lacks a fact, report the gap. Do not silently fill it from a live guide or the other server.

## Private data and credentials

- Never add an actual inventory, GameTora export, veteran note, account identifier, game database, local config, API token, SSH private key, or tunnel credential to this public repository.
- Keep profiles/ja/ and profiles/global/ in the private repo. Keep Japanese and Global exports and histories separate.
- A missing profile is unknown ownership, not an empty collection.
- Inventory imports should remain reviewable candidates before a deliberate private sync. Preserve omitted sections and do not merge servers.
- Runtime credentials belong in a secret manager or a permission-restricted local file, never in source, command output, handoff docs, or the GPT instruction text.
- The optional Actions REST API is read-only and requires a strong bearer token on every catalog or inventory route. Keep its default bind on loopback and expose it only behind HTTPS.

## Architecture

- `mcp-server/src/` contains the TypeScript MCP server, reference/inventory/maintenance tools, embedded Build View, and optional GPT Actions REST adapter.
- `mcp-server/openapi/uma-build-advisor-actions.yaml` describes a separate read-only GPT Actions integration; it is not required for the ChatGPT web plugin.
- The primary ChatGPT experience is a private remote MCP plugin. Configure its remote server through the web Plugins flow and OpenAI Secure MCP Tunnel, then package the plugin with the verified tunnel binding. The Plugin Creator ZIP requirements explicitly support `tunnelId` for remote MCP servers and prohibit combining it with `url` or `server_url`.
- The Build View uses the standard MCP Apps UI bridge and responsive layout. The MCP tools also return a complete text result. Keep the source folder's local `stdio` config for compatible local hosts; do not use it as the account plugin's online configuration.
- The user explicitly asked us to ignore the Help Center article about custom MCP availability. Use current official OpenAI developer/plugin documentation and direct checks in the target ChatGPT clients when assessing mobile behavior. Keep the Build View responsive and the text response complete; verify the plugin connection, MCP tool calls, and UI rendering separately on web and native mobile before claiming each works. Treat GPT Actions as a separate optional text-only integration, not the mobile fallback by default.
- The configured Raspberry Pi is the intended persistent runtime host. The target public checkout path is ~/Sources/uma; the private checkout should be separate at ~/Sources/uma-private. The Pi refreshes the Japanese catalog and artwork from CDN files that `umadl` downloads (`scripts/refresh_from_umadl.py`, daily timer); the installed Japanese game remains on Windows.
- Use Tailscale Funnel or an equivalent authenticated HTTPS ingress only if GPT Actions are deployed. Funnel is public internet exposure; API bearer authentication must remain enabled.
- The MCP tunnel and Actions API are different transports. Do not assume a Secure MCP Tunnel endpoint can serve the REST Action schema. Local `stdio` plugin execution is for compatible local hosts; the account plugin uses the generated remote tunnel binding.

## Updating data

### Japanese catalog

1. On the Pi, the daily `uma-asset-refresh.timer` stages a candidate when the master database changes; its ID is in `<umadl output>/state/catalog-candidate.json`. On Windows, run maintenance.preview_catalog_refresh with the installed Japanese game.
2. Review the staged candidate, source hashes, coverage report, unresolved references, and unavailable fields.
3. Publish only the reviewed ja candidate with the maintenance publish path.
4. For a changed JP master, rebuild and verify data/supplements/ja/events.json using scripts/build_jp_events.py. See simulator/README.md. Keep the community supplement separate from base facts.
5. Pull the public repository on the Pi so its MCP service and optional Actions service read the new catalog.
6. Do not publish Global from a Japanese source.

### Inventory

1. Export GameTora's Everything JSON separately for Japan and Global.
2. Import the matching file with explicit server selection.
3. Review support, trainee, and veteran counts, partial sections, unresolved IDs, and warnings.
4. Sync only the reviewed candidate to the private repository; verify the remote is Wayzer107/uma-jp-build-advisor-private.
5. Never commit a profile to the public repository.

## Build and setup

From mcp-server/:

~~~sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
~~~

The build runs TypeScript checks and produces the single-file Build View and bundled MCP/optional Actions server output. For local development, use the repository's documented `stdio` or Secure MCP Tunnel workflow. For the Pi, keep the source at ~/Sources/uma, point the config at the separate private checkout, and use the service examples in deploy/.

Read before changing behavior:

- README.md
- docs/local-plugin-setup.md
- docs/inventory-profile.md
- docs/reference-coverage.md
- docs/mobile-chatgpt-setup.md
- docs/mobile-gpt-instructions.md
- docs/handoff/current-status.md

## Change and verification practice

- The user authorizes deployment as part of requested MCP/plugin changes. Build and deploy the Pi MCP runtime and update the existing account plugin together when affected; verify both without waiting for a separate deployment request. Preserve the existing plugin, app connection, tunnel, and audience. Report any host-side discovery refresh that available tools cannot perform separately from the completed deployment.
- Preserve the existing public/private repository boundary and server separation in every change.
- Prefer the existing catalog readers, profile reader, and import/export scripts instead of creating a second interpretation of game or inventory data.
- Avoid unrelated dependencies. Keep the Pi runtime compatible with Node.js 22 on 64-bit ARM Linux.
- Do not add tests unless the user asks. For behavior changes, run the relevant build/typecheck or direct smoke check and state exactly what it proves.
- Before claiming an operation is live, verify it at that layer: built code is not a running service; a running service is not a connected plugin; a connected plugin is not a verified mobile MCP App.
- After deployment, verify catalog and private-profile reads against both server keys, health status, the Secure MCP Tunnel connection, and the connected MCP App in ChatGPT web. Separately check the target mobile client and report whether the MCP connection and UI are available there. Test Action bearer authentication only if that optional API is deployed.
- Keep the handoff files current when stopping work so another agent can resume without relying on conversation history.

## Current known limitations

- OpenAI's plugin developer docs provide mobile UI guidance and require public submissions to work on desktop and mobile. For this private tunnel plugin, verify connection, tool calls, and UI directly in the target native mobile client. Do not rely on the Help Center article for this compatibility question, as the user explicitly instructed.
- GPT Actions require a Custom GPT and account/workspace support. The project's REST Action route is optional, text-only, and a possible mobile fallback if the target ChatGPT mobile client cannot use the custom MCP app.
- The Actions API is read-only. Use the MCP plugin for catalog publication and GameTora inventory import/sync.
- Global catalog completeness, inventory contents, Pi deployment, and native mobile client support must each be verified independently before claiming support. Tailscale Funnel and a configured Custom GPT are needed only for the optional Actions API route.
