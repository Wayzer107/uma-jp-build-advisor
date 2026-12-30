function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function outfitId(value: unknown) {
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) return value;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
}

function level(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

/** Project only verified GameTora progress from the selected server's original profile row. */
export function traineeProgress(entry: unknown): { rarity?: number; awakening?: number } {
  if (!record(entry) || entry.owned !== true || !record(entry.raw_value)) return {};
  const { card_id, rarity, talent_level } = entry.raw_value;
  const id = outfitId(entry.trainee_outfit_id);
  if (!id || id !== outfitId(card_id)) return {};
  if ((entry.rarity != null && entry.rarity !== rarity) ||
      (entry.awakening != null && entry.awakening !== talent_level)) return {};
  return {
    ...(level(rarity) ? { rarity } : {}),
    ...(level(talent_level) ? { awakening: talent_level } : {}),
  };
}
