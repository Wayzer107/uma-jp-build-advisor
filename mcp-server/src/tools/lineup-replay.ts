import { randomUUID } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import type { BuildRecommendation } from "../types/recommendation.js";
import { connect, ownerKey, transaction } from "./reuse.js";
import { MCP_REPLY_BUDGET } from "./response-budget.js";

export const Replay = z.object({
  server: z.enum(["ja", "global"]),
  id: z.string().uuid(),
}).strict();

// A single presentation, never "the latest team" for a user or trainee.
// Keep display data private and bounded. Artwork is fetched separately.
export async function saveLineup(config: AdvisorConfig, builds: BuildRecommendation[], details: unknown) {
  const server = builds[0].server;
  const id = await writeSnapshot(ownerKey(config, server), { builds, details }, 86400000);
  return { id, server, count: builds.length };
}

export async function writeSnapshot(owner: string, value: unknown, ttl: number) {
  const d = await connect();
  const id = randomUUID();
  const now = Date.now();
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MCP_REPLY_BUDGET) throw Error("Shorten the lineup explanations.");
  const data = gzipSync(json, { level: 1 });
  transaction(d, () => {
    d.prepare("DELETE FROM lineup_views WHERE expires <= ?").run(now);
    d.prepare("INSERT INTO lineup_views (id,owner,expires,data) VALUES (?,?,?,?)")
      .run(id, owner, now + ttl, data);
    d.prepare("DELETE FROM lineup_views WHERE id IN (SELECT id FROM lineup_views WHERE owner=? ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 32)").run(owner);
  });
  return id;
}

export async function readSnapshot(owner: string, id: string): Promise<unknown> {
  const db = await connect();
  const row = db.prepare("SELECT data FROM lineup_views WHERE id=? AND owner=? AND expires>?")
    .get(id, owner, Date.now());
  if (!(row?.data instanceof Uint8Array)) throw Error("Lineup unavailable or expired.");
  return JSON.parse(gunzipSync(row.data, { maxOutputLength: MCP_REPLY_BUDGET }).toString());
}

export async function restoreLineup(config: AdvisorConfig, { id, server }: z.infer<typeof Replay>) {
  const { builds, details } = await readSnapshot(ownerKey(config, server), id) as {
    builds: BuildRecommendation[]; details: unknown;
  };
  return {
    content: [{ type: "text" as const, text: "Restored this presentation." }],
    structuredContent: { builds },
    _meta: { lineup_ids: builds.map((b: BuildRecommendation) => b.trainee.id), card_details: details },
  };
}
