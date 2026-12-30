import { randomUUID } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import {
  BuildRecommendationSchema, LineupReference, type BuildInput, type BuildRecommendation, type LineupStep,
} from "../types/recommendation.js";
import { connect, ownerKey, transaction } from "./reuse.js";
import { viewWire, wireExtras } from "../types/view-wire.js";
import { MCP_REPLY_BUDGET } from "./response-budget.js";

export const Replay = z.object({
  server: z.enum(["ja", "global"]),
  id: z.string().uuid(),
}).strict();
export type LineupRef = z.infer<typeof LineupReference>;
const ReportReference = z.object({ server: Replay.shape.server, report_id: z.string().uuid() });
const snapshot = z.object({
  builds: z.array(BuildRecommendationSchema).min(1).max(5),
  details: z.record(z.string(), z.object({
    rarity: z.string(), unique: z.array(z.string()),
    stats: z.array(z.object({ name: z.string(), values: z.record(z.string(), z.union([z.number(), z.literal("?")])) })),
  })),
  previous_lineup: LineupReference.optional(),
  report_ref: ReportReference.optional(),
});

export function viewReceipt(ref: LineupRef, earlier = false) {
  return (earlier ? "Earlier " : "") + "Build View " + ref.server + "/" + ref.id + "/" + ref.count;
}

export async function loadView(config: AdvisorConfig, { id, server }: z.infer<typeof Replay>) {
  const row = snapshot.safeParse(await readSnapshot(ownerKey(config, server), id));
  if (!row.success || row.data.builds.some(b => b.server !== server) ||
      (row.data.report_ref && row.data.report_ref.server !== server) ||
      new Set(row.data.builds.map(b => b.trainee.id)).size !== row.data.builds.length ||
      (row.data.previous_lineup && (row.data.previous_lineup.server !== server || row.data.previous_lineup.id === id)))
    throw Error("The requested Build View is incomplete.");
  return { ...row.data, ref: { id, server, count: row.data.builds.length } };
}

// Only an explicit link to an independently completed presentation can
// extend a roster. Drafts and Markdown resources have separate owner scopes.
export async function previousLineup(
  config: AdvisorConfig, rows: BuildInput[], appendTo?: string, step?: z.infer<typeof LineupStep>,
) {
  const first = rows[0], prefix = "append_to=";
  if (rows.slice(1).some(row => row.constraints?.preferences?.some(p => p.startsWith(prefix))))
    throw Error("Supply append_to only on the first trainee.");
  const preferences = first.constraints?.preferences ?? [];
  const encoded = preferences.filter(p => p.startsWith(prefix));
  if (!encoded.length && appendTo == null) return;
  if (encoded.length + Number(appendTo != null) !== 1)
    throw Error("Supply append_to once, as a field or one encoded preference.");
  if (step != null || preferences.some(p => p.startsWith("lineup=")))
    throw Error("Cannot combine append_to with a lineup draft.");
  const id = Replay.shape.id.safeParse(appendTo ?? encoded[0].slice(prefix.length).trim());
  if (!id.success) throw Error("Use the earlier completed Build View UUID for append_to.");
  const { builds, details, ref, previous_lineup } = await loadView(config, { server: first.server, id: id.data });
  if (previous_lineup) throw Error("Only two independent groups can be linked. Use the first Build View UUID.");
  const all = [...builds, ...rows];
  if (rows.length > 5 || all.some(row => row.server !== first.server) ||
      new Set(all.map(row => row.trainee.id)).size !== all.length)
    throw Error("Use two groups of 1–5 distinct outfits on the same server.");
  if (encoded.length)
    first.constraints = { ...first.constraints, preferences: preferences.filter(p => !p.startsWith(prefix)) };
  return { builds, details, ref };
}

// A single presentation, never "the latest team" for a user or trainee.
// Keep display data private and bounded. Artwork is fetched separately.
export async function saveLineup(
  config: AdvisorConfig, builds: BuildRecommendation[], details: unknown,
  previous?: LineupRef, report?: z.infer<typeof ReportReference>,
) {
  const server = builds[0].server;
  const id = await writeSnapshot(ownerKey(config, server),
    { builds, details, previous_lineup: previous, report_ref: report }, 86400000);
  return { id, server, count: builds.length };
}

export async function writeSnapshot(owner: string, value: unknown, ttl: number, limit = MCP_REPLY_BUDGET) {
  const d = await connect();
  const id = randomUUID();
  const now = Date.now();
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > limit) throw Error("Shorten the lineup explanations.");
  const data = gzipSync(json, { level: 1 });
  transaction(d, () => {
    d.prepare("DELETE FROM lineup_views WHERE expires <= ?").run(now);
    d.prepare("INSERT INTO lineup_views (id,owner,expires,data) VALUES (?,?,?,?)")
      .run(id, owner, now + ttl, data);
    d.prepare("DELETE FROM lineup_views WHERE id IN (SELECT id FROM lineup_views WHERE owner=? ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 32)").run(owner);
  });
  return id;
}

export async function readSnapshot(owner: string, id: string, limit = MCP_REPLY_BUDGET): Promise<unknown> {
  const db = await connect();
  const row = db.prepare("SELECT data FROM lineup_views WHERE id=? AND owner=? AND expires>?")
    .get(id, owner, Date.now());
  if (!(row?.data instanceof Uint8Array)) throw Error("Lineup unavailable or expired.");
  return JSON.parse(gunzipSync(row.data, { maxOutputLength: limit }).toString());
}

export async function restoreLineup(config: AdvisorConfig, { id, server }: z.infer<typeof Replay>) {
  const { builds, details, ref, previous_lineup, report_ref } = await loadView(config, { id, server });
  const restored = {
    content: [{ type: "text" as const, text: ["Restored this presentation.", viewReceipt(ref),
      previous_lineup && viewReceipt(previous_lineup, true),
      report_ref && "Build report server=" + server + " report_id=" + report_ref.report_id,
    ].filter(Boolean).join("\n") }],
    structuredContent: { builds: builds.map(viewWire) },
    _meta: { view_extras: wireExtras(builds), lineup_ids: builds.map(b => b.trainee.id), card_details: details, lineup_ref: ref, previous_lineup, report_ref },
  };
  if (Buffer.byteLength(JSON.stringify(restored)) > MCP_REPLY_BUDGET) throw Error("Build View exceeds the replay limit.");
  return restored;
}
