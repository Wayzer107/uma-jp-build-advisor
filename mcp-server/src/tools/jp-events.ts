import path from "node:path";
import { createHash } from "node:crypto";
import type { AdvisorConfig } from "../config.js";
import type { CatalogManifest } from "../repositories/catalog-reader.js";
import { readJsonCached } from "../repositories/json-file-cache.js";

type Hint = { id: number; level: number; alternative?: number };
type Effect = {
  partial?: boolean;
  hints?: Hint[];
  end_chain?: boolean;
  [key: string]: unknown;
};
type Row = {
  story: number;
  choices: Effect[][];
  feed?: string;
  source?: string;
  supplement?: string;
  limitation?: string;
  merged_event_ids?: number[];
};
type Library = {
  feeds: Record<string, string>;
  server: "ja";
  master: string;
  source: string;
  coverage: Record<string, number>;
  supports: Record<string, { chain: number[]; common: number[] }>;
  trainees: Record<
    string,
    { fixed: Record<string, number>; outfit: number[]; regular: number[] }
  >;
  events: Record<string, Row>;
  skills: Record<string, string>;
};
export const eventModel = "jp-rust-target-v1";
export async function readEvents(
  config: AdvisorConfig,
  manifest: CatalogManifest,
) {
  if (manifest.server !== "ja") return null;
  try {
    const data = await readJsonCached<Library>(
      path.join(config.publicRepoRoot, "data/supplements/ja/events.json"),
    );
    return data.server === "ja" &&
      data.feeds?.evrew &&
      data.master &&
      data.master === manifest.source?.master_sha256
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

const metadata = new Set([
  "branch",
  "end_chain",
  "chance_conditions",
  "when",
  "requires",
  "requires_story",
  "requires_option",
  "affects_step",
  "moods",
  "energy_min",
  "energy_max",
]);
const unmodeled = new Set([
  "chance_conditions",
  "when",
  "random_stats",
  "last_training",
  "additional_effects",
  "cure",
  "condition_ids",
  "chance_rewards",
  "acquired",
  "other_bonds",
  "highest_stat",
  "lowest_stat",
]);
function complete(b: Effect) {
  return !b.partial && Object.keys(b).some((k) => !metadata.has(k));
}
function sourceFor(data: Library, row: Row) {
  return row.source ?? (row.feed ? data.feeds[row.feed] : data.source);
}
export function eventRecord(data: Library, id: string | number, story: number) {
  const row = data.events[id];
  if (!row || row.story !== story) return null;
  return {
    status: "jp_community",
    source: sourceFor(data, row),
    dictionary: row.feed ? data.feeds.evrew : undefined,
    supplement: row.supplement,
    limitation: row.limitation,
    merged_event_ids: row.merged_event_ids,
    unmodeled_fields: [
      ...new Set(
        row.choices
          .flat(1)
          .flatMap((b) => Object.keys(b).filter((k) => unmodeled.has(k))),
      ),
    ],
    probabilities: null,
    note: "One-based source choices. Each outcome is a separate branch. Stat pairs are bounds. requires lists [event ID, option] pairs. Moods run from 1 (awful) to 5 (great). Energy bounds are inclusive. Unmodeled fields and partial options are excluded from career calculations. Merged finale IDs represent one step.",
    choices: row.choices.map((branches, i) => ({
      option: i + 1,
      fully_parsed: !!branches.length && branches.every(complete),
      outcomes: branches,
    })),
  };
}

// Capture only the inputs needed by this experiment. Queued work survives library changes.
export function planEvents(
  data: Library,
  trainee: string,
  cards: number[],
  stars: number,
) {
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
        if (!branches.length || !branches.every(complete)) return [];
        return [
          {
            option: i + 1,
            branches: branches.map((b) => ({
              values: keys.map((k) =>
                Array.isArray(b[k]) ? b[k][0] : (b[k] ?? 0),
              ),
              hints: (b.hints ?? []).map((h) => ({
                id: h.id,
                name: data.skills[h.id],
                level: Math.min(h.level, h.alternative ?? h.level),
              })),
              requires: b.requires,
              moods: b.moods,
              energy_min: b.energy_min,
              energy_max: b.energy_max,
              conditions: b.conditions ?? [],
              end: !!b.end_chain,
              uncertain:
                !!row?.limitation ||
                Object.keys(b).some((k) => unmodeled.has(k)) ||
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
    source: [
      ...new Set(
        [...ids].flatMap((id) => {
          const row = data.events[id];
          if (!row) return [];
          return [
            sourceFor(data, row),
            ...(row.feed ? [data.feeds.evrew] : []),
            ...(row.supplement ? [row.supplement] : []),
          ];
        }),
      ),
    ],
    payload: {
      supports,
      fixed: who.fixed,
      trainee: [...who.regular, ...outfit],
      events,
    },
  };
}
