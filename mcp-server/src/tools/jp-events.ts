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
export const eventModel = "jp-rust-target-v3";

// JP supplement event IDs, in the estimated play order. Do not mix in other
// scenarios' gauges. Azuma's unlock has only partial rows and stays scripted.
type Outing = {
  intro: number;
  unlock?: number;
  visits: number[];
  training?: number;
  new_year?: number;
  finish?: number;
  incomplete?: number;
};
const scripts: Record<string, Outing> = {
  30021: { intro: 2387, unlock: 2389, visits: [2390,2391,2392,2393,2394], training: 2388, new_year: 3475, finish: 2395, incomplete: 1985 },
  30036: { intro: 4121, unlock: 4123, visits: [4124,4125,4126,4127,4128], training: 4122, new_year: 4129, finish: 4119, incomplete: 4118 },
  30052: { intro: 7499, unlock: 7501, visits: [7503,7504,7505,7506,7507], training: 7500, new_year: 7508, finish: 7497, incomplete: 7496 },
  30067: { intro: 7740, unlock: 7741, visits: [7745,7746,7747,7748,7749], training: 7743, new_year: 7752, finish: 7750, incomplete: 7751 },
  30137: { intro: 10447, unlock: 10448, visits: [10452,10453,10454,10455,10456], training: 10450, new_year: 10459, finish: 10457, incomplete: 10458 },
  30160: { intro: 11565, unlock: 11567, visits: [11569,11570,11571,11572,11573], finish: 11563, incomplete: 11562 },
  30180: { intro: 12274, unlock: 12275, visits: [12280,12281,12282,12283,12284], training: 12277, finish: 12285, incomplete: 12286 },
  30188: { intro: 12562, unlock: 12564, visits: [12566,12567,12568,12569,12570], training: 12563, new_year: 12571 },
  30207: { intro: 13433, unlock: 13435, visits: [13437,13438,13439,13440,13441], training: 13434, new_year: 13442, finish: 13431, incomplete: 13430 },
  30241: { intro: 14564, unlock: 14565, visits: [14569,14570,14571,14572,14573], training: 14567, new_year: 14576, finish: 14575, incomplete: 14574 },
  // #16754 has no reviewed rewards. Model the unlock timing alone.
  30257: { intro: 16737, visits: [16738,16739,16740,16741,16742], training: 16747, new_year: 16743, finish: 16744 },
  30323: { intro: 20695, visits: [20696,20697,20698,20699,20700], training: 20705, new_year: 20701, finish: 20702 },
};
export const nativeOuting = (id: string) => Object.hasOwn(scripts, id);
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
  const outings = Object.fromEntries(
    Object.keys(supports).filter(nativeOuting).map((id) => [id, scripts[id]] as const),
  );
  const outingIds = Object.values(outings).flatMap((script) => Object.values(script).flat() as number[]);
  const outfit = stars >= 3 ? who.outfit : [];
  const ids = new Set([
    ...outingIds,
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
  for (const id of outingIds) {
    if (!events[id]?.length || !["friend", "group"].includes(data.events[id]?.feed ?? ""))
      throw Error("Missing reviewed JP outing event #" + id);
  }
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
      outings,
      supports,
      fixed: who.fixed,
      trainee: [...who.regular, ...outfit],
      events,
    },
  };
}
