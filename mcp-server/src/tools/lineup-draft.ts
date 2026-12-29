import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { BuildInputSchema, LineupStep, Roster, type BuildInput } from "../types/recommendation.js";
import { ownerKey } from "./reuse.js";
import { readSnapshot, writeSnapshot } from "./lineup-replay.js";

const Draft = z.object({ ids: Roster, rows: z.array(BuildInputSchema).min(1).max(4) }).strict();

// Cached descriptors have preferences but no lineup field. A draft belongs
// to one explicit ordered request, never to a time window or "latest team".
export async function collectRows(config: AdvisorConfig, rows: BuildInput[], step?: z.infer<typeof LineupStep>) {
  const [row] = rows;
  const preferences = row.constraints?.preferences ?? [];
  const encoded = preferences.filter(p => p.startsWith("lineup="));
  if (encoded.length) {
    if (step || encoded.length !== 1) throw Error("Supply lineup once.");
    const raw = encoded[0].slice("lineup=".length).trim();
    try { step = LineupStep.parse(raw.startsWith("[") ? JSON.parse(raw) : raw); }
    catch { throw Error("Use lineup= followed by an ordered JSON array of 2–5 outfit ID strings or the previous draft UUID."); }
    row.constraints = { ...row.constraints, preferences: preferences.filter(p => !p.startsWith("lineup=")) };
  }
  if (!step) return { rows };
  if (rows.length !== 1) throw Error("Send one draft row at a time or all builds together, never both.");
  const owner = "draft:" + ownerKey(config, row.server);
  const { ids, rows: prior } = Array.isArray(step)
    ? { ids: step, rows: [] }
    : Draft.parse(await readSnapshot(owner, step));
  if (new Set(ids).size !== ids.length) throw Error("Use distinct outfit IDs in lineup.");
  if (row.trainee.id !== ids[prior.length]) throw Error("Next lineup row must be outfit #" + ids[prior.length]);
  const combined = [...prior, row];
  if (combined.length === ids.length) return { rows: combined };

  // Save only after the new row passes the normal deck/job checks. Each
  // immutable prefix can be retried without advancing an unrelated request.
  return { rows: [row], stage: async () => {
    const id = await writeSnapshot(owner, { ids, rows: combined }, 60 * 60 * 1000);
    const count = combined.length;
    return {
      progress: { count, total: ids.length },
      text: "Lineup in progress (" + count + "/" + ids.length + "). Next outfit #" + ids[count] +
        ". Continue build.present_recommendation with constraints.preferences entry lineup=" + id +
        " and its own complete deck. This is not the final widget.",
    };
  }};
}
