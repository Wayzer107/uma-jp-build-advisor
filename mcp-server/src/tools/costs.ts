import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readManifest } from "../repositories/catalog-reader.js";
import { readEvidence } from "./evidence.js";
import { ID } from "../types/recommendation.js";

export const Costs = z
  .object({
    server: z.enum(["ja", "global"]),
    skill_ids: z
      .array(ID)
      .min(1)
      .max(40)
      .describe("Skills to buy. Unique consecutive positive group ranks are expanded automatically."),
    hints: z
      .array(z.object({ id: ID, level: z.number().int().min(0).max(5) }))
      .max(120)
      .optional()
      .describe("Hint level for each individual purchase step, including prerequisites. Omitted steps use zero."),
    learned: z.array(ID).max(120).optional(),
    fast_learner: z.boolean().optional(),
    budget: z.number().int().min(0).max(99999).optional(),
    expand_prerequisites: z
      .boolean()
      .optional()
      .describe("Default true. False prices only listed purchase steps."),
  })
  .strict();

export async function costs(config: AdvisorConfig, x: z.infer<typeof Costs>) {
  const idx = await readEvidence(config, await readManifest(config, x.server));
  if (!idx) throw Error("Missing matching skill cost index.");
  const hints = new Map(x.hints?.map((v) => [v.id, v.level]));
  if (hints.size !== (x.hints?.length ?? 0)) throw Error("Supply each hint once.");
  const learned = new Set(x.learned);
  const get = async (id: string) => {
    const s = await getRecord(config, x.server, "skill", id);
    if (!s) throw Error("Unknown skill #" + id + " on " + x.server);
    return s;
  };
  for (const id of learned) await get(id);
  const steps = new Map<string, any>(),
    chains: Record<string, string[]> = {};
  for (const id of x.skill_ids) {
    const s = await get(id);
    const rate = s.raw_game_row?.group_rate;
    const chain = [];
    if (x.expand_prerequisites !== false && rate > 1) {
      const ids = idx.skill_groups[s.group_id] ?? [];
      const related = await Promise.all(ids.filter((k) => idx.costs[k] != null).map((k) => get(String(k))));
      for (let n = 1; n < rate; n++) {
        const lower = related.filter((r) => r.raw_game_row?.group_rate === n);
        if (lower.length !== 1 || rate > 3 || ![1, 2].includes(s.rarity) || lower[0].rarity !== 1)
          throw Error(
            "Ambiguous prerequisite for #" +
              id +
              ". Check the purchase path and specify individual steps with expand_prerequisites=false.",
          );
        chain.push(lower[0]);
      }
    }
    chain.push(s);
    chains[id] = chain.map((v) => String(v.id));
    const already = chain.reduce((last, r, i) => (learned.has(String(r.id)) ? i : last), -1);
    for (const [i, r] of chain.entries()) {
      const key = String(r.id),
        base = idx.costs[key];
      if (i <= already || steps.get(key)?.learned) {
        steps.set(key, { id: key, name: r.name, learned: true, cost: 0 });
        continue;
      }
      if (!Number.isInteger(base) || base <= 0 || r.raw_game_row?.group_rate < 1)
        throw Error(
          "No standard purchase cost for #" + key + ". Exclude unique, removal or evolution-only steps.",
        );
      const hint = hints.get(key) ?? 0;
      const discount = [0, 10, 20, 30, 35, 40][hint] + (x.fast_learner ? 10 : 0);
      steps.set(key, {
        id: key,
        name: r.name,
        base,
        hint,
        discount_percent: discount,
        cost: Math.floor((base * (100 - discount)) / 100),
      });
    }
  }
  const list = [...steps.values()];
  const total = list.reduce((n, r) => n + r.cost, 0);
  return {
    server: x.server,
    chains,
    steps: list,
    total,
    remaining: x.budget == null ? undefined : x.budget - total,
    affordable: x.budget == null ? undefined : x.budget >= total,
    unused_hints: [...hints.keys()].filter((k) => !steps.has(k) || steps.get(k).learned),
    assumptions:
      "Standard per-step hint discounts 0/10/20/30/35/40%, plus Fast Learner 10 points, rounded down separately. Missing hints use zero. Shared steps purchased once. Positive same-group rank chains are inferred, not proof of availability. Verify special paths and scenario discounts separately.",
    source: "https://umas.gg/tools/optimizer",
  };
}
