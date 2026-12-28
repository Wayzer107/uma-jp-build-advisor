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
  const d = await connect();
  const server = builds[0].server;
  const owner = ownerKey(config, server);
  const id = randomUUID();
  const now = Date.now();
  const data = gzipSync(JSON.stringify({ builds, details }), { level: 1 });
  transaction(d, () => {
    d.prepare("DELETE FROM lineup_views WHERE expires <= ?").run(now);
    d.prepare("INSERT INTO lineup_views (id,owner,expires,data) VALUES (?,?,?,?)")
      .run(id, owner, now + 86400000, data);
    d.prepare("DELETE FROM lineup_views WHERE id IN (SELECT id FROM lineup_views WHERE owner=? ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 32)").run(owner);
  });
  return { id, server, count: builds.length };
}

export async function restoreLineup(config: AdvisorConfig, { id, server }: z.infer<typeof Replay>) {
  const db = await connect();
  const row = db.prepare("SELECT data FROM lineup_views WHERE id=? AND owner=? AND expires>?")
    .get(id, ownerKey(config, server), Date.now());
  if (!(row?.data instanceof Uint8Array)) throw Error("Lineup unavailable or expired.");
  const { builds, details } = JSON.parse(gunzipSync(row.data, { maxOutputLength: MCP_REPLY_BUDGET }).toString());
  return {
    content: [{ type: "text" as const, text: "Restored this presentation." }],
    structuredContent: { builds },
    _meta: { lineup_ids: builds.map((b: BuildRecommendation) => b.trainee.id), card_details: details },
  };
}
