import path from "node:path";
import type { AdvisorConfig } from "../config.js";
import { catalogRoot, type CatalogManifest, type CatalogRecord } from "../repositories/catalog-reader.js";
import { readJsonCached } from "../repositories/json-file-cache.js";
import type { Evaluation } from "../types/card-details.js";

export type Copy = { support_id: string; owned?: boolean; limit_break?: number | null; level?: number | null };
type Index = {
  server: string;
  master_sha256: string;
  caps: Record<string, number[]>;
  costs: Record<string, number>;
  trials?: number[][];
  trials_bonus?: number[][];
  skill_groups: Record<string, number[]>;
  unique_links: Record<string, number[]>;
  outfit_upgrades: Record<string, { rank: number; skill_id: number; conditions: unknown }[]>;
  scenarios: Record<string, string>;
  scenario_conditions: Record<string, unknown>;
  routes: Record<string, number[][]>;
  goals: Record<string, (number | string | null)[][]>;
};

export async function readEvidence(config: AdvisorConfig, manifest: CatalogManifest) {
  try {
    const data = await readJsonCached<Index>(
      path.join(catalogRoot(config, manifest.server), "indexes/build_evidence.json"),
    );
    return data.server === manifest.server &&
      data.master_sha256 &&
      data.master_sha256 === manifest.source?.master_sha256
      ? data
      : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
export const label = (text: any): string => text?.en || text?.ja || "";
export const effectName = (effect: any) => label(effect.name_text) || "Effect " + effect.type_code;
export const hints = (card: CatalogRecord): any[] =>
  (card.hints_and_rewards ?? []).filter((x: any) => x.skill_ref_status === "resolved");
export const events = (card: CatalogRecord): any[] =>
  (card.event_skill_links_gametora ?? []).filter((x: any) => x.ref_status === "resolved");
const skills = (links: any[]) => [...new Set(links.map((x) => (x.skill_name || "Skill") + " #" + x.skill_id))];

export function regularAt(values: Record<string, number>, level: number | null) {
  const keys = Object.keys(values)
    .map(Number)
    .sort((a, b) => a - b);
  if (!keys.length || level == null) return { value: null };
  if (level < keys[0]) return { value: 0 };
  if (values[level] != null) return { value: values[level] };
  const high = keys.findIndex((n) => n > level);
  if (high < 0) return { value: values[keys[keys.length - 1]] };
  const a = keys[high - 1],
    b = keys[high];
  return {
    value: Math.floor((values[a] * (b - level) + values[b] * (level - a)) / (b - a)),
    estimated: values[a] !== values[b],
  };
}

export function evaluate(
  server: "ja" | "global",
  card: CatalogRecord,
  caps: number[] | undefined,
  copy: Copy | undefined,
  complete: boolean,
  rental?: { lb: number; level?: number | null },
): Evaluation {
  const lb = rental ? rental.lb : copy?.limit_break;
  const cap = lb == null ? null : caps?.[lb];
  const jp = server === "ja";
  // JP removed card levels in October 2025. Only the lookup table still uses them.
  const actual = jp ? null : rental ? rental.level : copy?.level;
  const level = actual ?? cap ?? null;
  if (level != null && (!Number.isInteger(level) || level < 1 || level > (cap ?? caps?.[4] ?? 50)))
    throw Error(
      "Support " + card.id + ": invalid level " + level + " for LB" + (lb ?? "?") + ". Check this copy.",
    );
  const bonuses: Evaluation["bonuses"] = {};
  const estimated: string[] = [];
  for (const effect of card.effects ?? []) {
    const name = effectName(effect);
    const result = regularAt(effect.values_by_level ?? {}, level);
    bonuses[name] = result.value;
    if (result.estimated) estimated.push(name);
  }
  return {
    rarity: card.rarity_label,
    level: jp ? null : level,
    basis:
      jp && cap != null
        ? "JP unlock stage"
        : actual != null
          ? rental
            ? "proposed"
            : "saved"
          : level != null
            ? "assumed cap"
            : "unknown",
    own_copy: copy?.owned ?? (complete ? false : null),
    saved_lb: copy?.limit_break ?? null,
    bonuses,
    estimated,
    unique: (card.unique_effect_rows ?? []).map((row: any) => {
      if (jp)
        return (
          "No level gate · " + (row.description_text?.ja || label(row.description_text) || "condition unavailable")
        );
      const req = row.level_requirement_raw;
      const state = level == null || req == null ? "unknown" : level >= req ? "unlocked" : "locked";
      return (
        "Lv " +
        (req ?? "?") +
        " (" +
        state +
        ") " +
        (row.description_text?.ja || label(row.description_text) || "condition unavailable")
      );
    }),
    hints: skills(hints(card)),
    event_leads: skills(events(card)),
  };
}

export function deckMetrics(deck: { role: string; evaluation: Evaluation }[]) {
  const types: Record<string, number> = {};
  const counts = new Map<string, number>();
  const regular_sums: Record<string, number | null> = {};
  for (const { role, evaluation } of deck) {
    types[role] = (types[role] ?? 0) + 1;
    for (const hint of evaluation.hints) counts.set(hint, (counts.get(hint) ?? 0) + 1);
    for (const [name, n] of Object.entries(evaluation.bonuses)) {
      if (/^(Race Bonus|Fan (Count )?Bonus|Initial (Speed|Stamina|Power|Guts|Wit|Skill Pt)( Boost)?)$/.test(name))
        regular_sums[name] = n == null || regular_sums[name] === null ? null : (regular_sums[name] ?? 0) + n;
    }
  }
  return {
    types,
    regular_sums,
    repeated_hints: [...counts].filter(([, n]) => n > 1).map(([name]) => name),
    assumptions:
      "Regular race, fan and starting bonuses only. Excludes uniques. Null means incomplete. Interpolation may apply. Only Global uses assumed level caps. No run simulation.",
  };
}
