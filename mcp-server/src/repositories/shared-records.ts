import type { AdvisorConfig } from "../config.js";
import { getRecord, readIndex, type CatalogRecord } from "./catalog-reader.js";

/** Only share links and images after matching the Global record to its JP counterpart. */
export async function japanCounterpart(config: AdvisorConfig, global: CatalogRecord) {
  if (global.server !== "global" || (global.kind !== "support_card" && global.kind !== "trainee_outfit")) return null;
  const jp = await getRecord(config, "ja", global.kind, String(global.id)).catch(() => null);
  if (!jp || jp.rarity !== global.rarity) return null;
  const character = global.kind === "support_card" ? global.character_id : global.chara_id;
  if (!character || character !== (global.kind === "support_card" ? jp.character_id : jp.chara_id)) return null;
  if (global.kind === "support_card" && jp.support_type !== global.support_type) return null;
  return jp;
}

export async function withSharedLinks(config: AdvisorConfig, record: CatalogRecord | null) {
  if (!record || record.server !== "global" || record.kind !== "support_card") return record;
  const jp = await japanCounterpart(config, record);
  if (!jp) return record;
  // JP event links are supplemental leads only. Require the same event chain
  // and a Global skill ID. Never copy JP unlock levels, effects or skill text.
  const sameChain = record.training_event_ids?.length > 0
    && JSON.stringify(record.training_event_ids) === JSON.stringify(jp.training_event_ids);
  const skills = sameChain ? await readIndex(config, "global", "skill").catch(() => null) : null;
  const candidates = (jp.event_skill_ids_gametora as number[] ?? [])
    .filter(id => skills && Object.hasOwn(skills.by_id, id));
  return {
    ...record,
    jp_supplement: {
      gametora_url: jp.gametora?.url ?? null,
      ...(candidates.length ? { possible_event_skill_ids: candidates, global_rewards_confirmed: false } : {}),
    },
  };
}
