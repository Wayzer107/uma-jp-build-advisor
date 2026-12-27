import path from "node:path";
import { createHash } from "node:crypto";
import type { AdvisorConfig } from "../config.js";
import type { CatalogManifest } from "../repositories/catalog-reader.js";
import { readJsonCached } from "../repositories/json-file-cache.js";

type Hint = { id: number; level: number; alternative?: number };
type Effect = { partial?: boolean; hints?: Hint[]; end_chain?: boolean; [key: string]: unknown };
type Library = {
  server: "ja";
  master: string;
  source: string;
  coverage: Record<string, number>;
  supports: Record<string, { chain: number[]; common: number[] }>;
  trainees: Record<string, { fixed: Record<string, number>; outfit: number[]; regular: number[] }>;
  events: Record<string, { story: number; choices: Effect[][] }>;
  skills: Record<string, string>;
};
export const eventModel = "jp-choice-v1";
export async function readEvents(config: AdvisorConfig, manifest: CatalogManifest) {
  if (manifest.server !== "ja") return null;
  try {
    const data = await readJsonCached<Library>(
      path.join(config.publicRepoRoot, "data/supplements/ja/events.json"),
    );
    return data.server === "ja" && data.master && data.master === manifest.source?.master_sha256
      ? data
      : null;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
const revisions = new WeakMap<Library, string>();
export function eventRevision(data: Library) {
  let key = revisions.get(data);
  if (!key) {
    key = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    revisions.set(data, key);
  }
  return key;
}

function complete(b: Effect) {
  return !b.partial && Object.keys(b).some((k) => !["branch", "end_chain", "chance_conditions"].includes(k));
}
export function eventRecord(data: Library, id: string | number, story: number) {
  const row = data.events[id];
  if (!row || row.story !== story) return null;
  return {
    status: "jp_community",
    source: data.source,
    probabilities: null,
    note: "Choices are numbered in source order. Each list contains alternative outcomes. Numeric pairs are bounds. Partial options are excluded from simulation. Eligibility and timing are separate.",
    choices: row.choices.map((branches, i) => ({
      option: i + 1,
      fully_parsed: branches.every(complete),
      outcomes: branches,
    })),
  };
}

// Capture only the inputs needed by this experiment. Queued work survives library changes.
export function planEvents(data: Library, trainee: string, cards: number[], stars: number) {
  const who = data.trainees[trainee];
  if (!who) throw Error("JP outfit missing from event index.");
  const supports = Object.fromEntries(
    [...new Set(cards)]
      .sort((a, b) => a - b)
      .map((id) => [id, data.supports[id] ?? { chain: [], common: [] }]),
  );
  const outfit = stars >= 3 ? who.outfit : [];
  const ids = new Set([
    ...Object.values(who.fixed),
    ...who.regular,
    ...outfit,
    ...Object.values(supports).flatMap((s) => [...s.chain, ...s.common]),
  ]);
  const keys = [
    "speed",
    "stamina",
    "power",
    "guts",
    "wit",
    "skill_points",
    "energy",
    "mood",
    "max_energy",
    "bond",
  ];
  const events = Object.fromEntries(
    [...ids].filter(Boolean).map((id) => {
      const row = data.events[id];
      const options = (row?.choices ?? []).flatMap((branches, i) => {
        if (!branches.every(complete)) return [];
        return [
          {
            option: i + 1,
            branches: branches.map((b) => ({
              values: keys.map((k) => (Array.isArray(b[k]) ? b[k][0] : (b[k] ?? 0))),
              hints: (b.hints ?? []).map((h) => ({
                id: h.id,
                name: data.skills[h.id],
                level: Math.min(h.level, h.alternative ?? h.level),
              })),
              conditions: b.conditions ?? [],
              end: !!b.end_chain,
              uncertain:
                !!b.chance_conditions ||
                branches.length > 1 ||
                keys.some((k) => Array.isArray(b[k])) ||
                !!b.hints?.some((h) => h.alternative),
            })),
          },
        ];
      });
      return [id, options];
    }),
  );
  return {
    revision: eventRevision(data),
    source: data.source,
    payload: { supports, fixed: who.fixed, trainee: [...who.regular, ...outfit], events },
  };
}
