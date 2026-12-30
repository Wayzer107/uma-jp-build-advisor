import { version } from "../version.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig } from "../config.js";
import { compactManifest, getRecord, recordKinds, readManifest, searchRecords, type RecordKind, type Server } from "../repositories/catalog-reader.js";
import { withSharedLinks } from "../repositories/shared-records.js";
import { readEvents, eventRecord } from "./jp-events.js";
import { readEvidence } from "./evidence.js";
import type { AdvisorConfig } from "../config.js";
import type { CatalogManifest, CatalogRecord } from "../repositories/catalog-reader.js";
import { boundedPage } from "./response-budget.js";

// Stale clients can still reach the new joins through existing exact-record tools.
async function enrich(config:AdvisorConfig,manifest:CatalogManifest,record:CatalogRecord|null) {
  if (!record) return null;
  const r={...(await withSharedLinks(config,record) ?? record)};
  if(manifest.server==="ja" && ["training_event","support_card","trainee_outfit"].includes(record.kind)) {
    const d=await readEvents(config,manifest);
    if(d){
      if(record.kind==="training_event"){
        const outcomes=eventRecord(d,r.id,r.story_id);
        return outcomes?{...r,outcomes}:r;
      }
      const schedule=record.kind==="support_card"?d.supports[r.id]:d.trainees[r.id];
      if(schedule)r.jp_event_ids=schedule;
    }
  }
  const x=await readEvidence(config,manifest);
  if(!x) return r;
  const {kind,id}=record;
  if(kind==="skill") return {...r,base_cost:x.costs[id]??null,same_group:x.skill_groups[record.group_id],linked_unique_versions:x.unique_links[id]};
  if(kind==="trainee_outfit") return {...r,awakening_evolutions:x.outfit_upgrades[id],route_rows:x.routes[record.chara_id]};
  if(kind==="support_card") return {...r,level_caps_by_lb:x.caps[record.rarity],event_link_status:r.jp_event_ids?"Event skill links are leads. Read training_event IDs for community choices and limitations.":"Unverified associations. Choices and outcomes unavailable."};
  if(kind==="scenario") return {...r,scenario_name:x.scenarios[id],upgrade_conditions:record.special_skill_upgrades?.map((row:any)=>[row.replacement_skill_id,x.scenario_conditions[row.replacement_skill_id]])};
  return r;
}

function reply(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
}

export function registerReferenceTools(server: McpServer): void {
  server.registerTool(
    "reference.get_manifest",
    {
      title: "Get server catalog manifest",
      description: "Read the selected server's compact catalog status, source hashes, counts, provenance, field coverage, and known unavailable fields. Omits only the internal generated-file list; the full manifest remains in the repository for maintenance. Never substitutes data from the other server.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ server: z.enum(["ja", "global"]) }),
    },
    async ({ server: selectedServer }) => {
      try {
        const { config, warnings } = await loadConfig();
        const manifest = await readManifest(config, selectedServer as Server);
        const events=await readEvents(config,manifest);
        return reply({ server: selectedServer, runtime_version: version, manifest: compactManifest(manifest),
          ...(selectedServer==="ja"?{event_supplement:events?{coverage:events.coverage,feeds:events.feeds,fallback_source:events.source,scope:"Separate JP community supplement. Check the source on each record. Coverage counts parsed choices, including fields the simulator omits."}:null}:{}), setup_warnings: warnings });
      } catch (error) {
        return reply({ server: selectedServer, status: "unavailable", error: String(error) });
      }
    },
  );

  server.registerTool(
    "reference.search_records",
    {
      title: "Search the reference catalog",
      description: `Find Umamusume cards, trainees, skills or events by ID or Japanese/English name. Supports reordered words, rarity and type (SSR Kitasan Black Speed), skill marks ○/◎, and JP aliases for Global IDs. Supported kinds: ${recordKinds().join(", ")}. Returns only records from the explicitly selected server.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        server: z.enum(["ja", "global"]),
        kind: z.enum(recordKinds() as [RecordKind, ...RecordKind[]]),
        query: z.string().min(1).max(120),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async ({ server: selectedServer, kind, query, limit }) => {
      try {
        const { config } = await loadConfig();
        const manifest = await readManifest(config, selectedServer as Server);
        const records = await searchRecords(config, selectedServer as Server, kind, query, limit, manifest);
        return reply({
          server: selectedServer,
          catalog_status: manifest.coverage_status,
          catalog_generated_at_utc: manifest.generated_at_utc,
          source: manifest.source,
          records,
          match_count: records.length,
        });
      } catch (error) {
        return reply({ server: selectedServer, kind, status: "unavailable", error: String(error), records: [] });
      }
    },
  );

  server.registerTool(
    "reference.get_record",
    {
      title: "Get a catalog record",
      description: "Fetch one complete support, trainee, skill, event, scenario, race/course/condition, or inheritance record by its exact catalog ID. Includes Japanese/available English text, raw and normalized data, provenance, and GameTora mapping where present.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ server: z.enum(["ja", "global"]), kind: z.enum(recordKinds() as [RecordKind, ...RecordKind[]]), id: z.string().regex(/^\d+$/) }),
    },
    async ({ server: selectedServer, kind, id }) => {
      try {
        const { config } = await loadConfig();
        const manifest = await readManifest(config, selectedServer as Server);
        const record = manifest.coverage_status === "source_unavailable" ? null : await getRecord(config, selectedServer, kind, id);
        return reply({
          server: selectedServer,
          catalog_status: manifest.coverage_status,
          catalog_generated_at_utc: manifest.generated_at_utc,
          record: await enrich(config,manifest,record),
          status: record ? "available" : manifest.coverage_status === "source_unavailable" ? "source_unavailable" : "not_found",
        });
      } catch (error) {
        return reply({ server: selectedServer, kind, id, status: "unavailable", error: String(error) });
      }
    },
  );

  server.registerTool(
    "reference.get_records",
    {
      title: "Read a bounded batch of catalog records",
      description: "Read up to 20 exact catalog records for one explicitly selected server in one call, such as a trainee, scenario, and six supports. Returns each requested kind/ID, availability status, and complete record in request order. Missing records remain explicit. The response is byte-bounded; if pagination.complete is false, call again with the original records array sliced from pagination.next_index. Never treat a partial batch as all requested records.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        server: z.enum(["ja", "global"]),
        records: z.array(z.object({ kind: z.enum(recordKinds() as [RecordKind, ...RecordKind[]]), id: z.string().regex(/^\d+$/) })).min(1).max(20),
      }),
    },
    async ({ server: selectedServer, records: requests }) => {
      try {
        const { config } = await loadConfig();
        const manifest = await readManifest(config, selectedServer);
        const results: { kind: RecordKind; id: string; status: string; record: Awaited<ReturnType<typeof getRecord>> }[] = [];
        for (let start = 0; start < requests.length; start += 8) {
          results.push(...await Promise.all(requests.slice(start, start + 8).map(async ({ kind, id }) => {
            const record = manifest.coverage_status === "source_unavailable" ? null : await getRecord(config, selectedServer, kind, id);
            return { kind, id, status: record ? "available" : manifest.coverage_status === "source_unavailable" ? "source_unavailable" : "not_found", record: await enrich(config,manifest,record) };
          })));
        }
        return reply(boundedPage(results, (records) => ({
          server: selectedServer,
          catalog_status: manifest.coverage_status,
          catalog_generated_at_utc: manifest.generated_at_utc,
          records,
          pagination: {
            requested: requests.length,
            returned: records.length,
            next_index: records.length < requests.length ? records.length : null,
            complete: records.length === requests.length,
          },
        })));
      } catch (error) {
        return reply({ server: selectedServer, status: "unavailable", error: String(error) });
      }
    },
  );
}
