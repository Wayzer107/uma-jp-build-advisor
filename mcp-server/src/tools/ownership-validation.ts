import type { ProfileResult } from "../repositories/profile-reader.js";
import type { BuildRecommendation } from "../types/recommendation.js";

/** Validate exact card IDs, never ownership shared by a character's variants. */
export function validateOwnedSupports(value: Pick<BuildRecommendation, "deck">, result: ProfileResult): string[] {
  const supports = result.status === "available" ? result.profile.supports : null;
  const errors: string[] = [];
  for (const slot of value.deck) {
    if (slot.owned === false) continue; // Rental limit breaks describe the borrowed copy.
    if (slot.borrowed_from?.trim()) {
      errors.push(`Support ${slot.support_id}: a rental must be marked owned: false.`);
      continue;
    }
    if (slot.owned === null) continue;
    if (supports == null) {
      errors.push(`Support ${slot.support_id}: saved ownership is unknown; use owned: null.`);
      continue;
    }
    const matches = supports.filter((item) => item && typeof item === "object" && String((item as Record<string, unknown>).support_id) === slot.support_id) as Record<string, unknown>[];
    if (matches.length !== 1 || matches[0].owned !== true) {
      errors.push(`Support ${slot.support_id}: no unique owned copy exists in the selected server's saved profile. Query this exact ID and revise the deck.`);
      continue;
    }
    const stored = matches[0].limit_break;
    if (slot.limit_break !== null && (typeof stored !== "number" || stored !== slot.limit_break)) {
      errors.push(`Support ${slot.support_id}: claimed limit break ${slot.limit_break}, saved limit break ${typeof stored === "number" ? stored : "unknown"}. Use the saved value (or null when unknown), or explicitly select a rental.`);
    }
  }
  return errors;
}
