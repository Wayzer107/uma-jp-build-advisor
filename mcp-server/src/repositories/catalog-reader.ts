import path from "node:path";
import { assertPathWithin, type AdvisorConfig } from "../config.js";
import { readJsonCached } from "./json-file-cache.js";

export type Server = "ja" | "global";
export type RecordKind = "support_card" | "trainee_outfit" | "skill" | "training_event" | "scenario" | "race" | "race_course" | "race_condition" | "inheritance_factor";

export type CatalogManifest = {
  schema_version: number;
  server: Server;
  generated_at_utc: string | null;
  coverage_status: "complete" | "incomplete" | "source_unavailable";
  counts?: Record<string, number>;
  source?: Record<string, unknown>;
  gametora_reconciliation?: Record<string, unknown>;
  unavailable_fields?: unknown[];
  [key: string]: unknown;
};

const ENTITY_LAYOUT: Record<RecordKind, { entity: string; folder: string }> = {
  support_card: { entity: "support_cards", folder: "support-cards" },
  trainee_outfit: { entity: "trainee_outfits", folder: "trainees" },
  skill: { entity: "skills", folder: "skills" },
  training_event: { entity: "events", folder: "events" },
  scenario: { entity: "scenarios", folder: "scenarios" },
  race: { entity: "races", folder: "races" },
  race_course: { entity: "race_courses", folder: "races/courses" },
  race_condition: { entity: "race_conditions", folder: "races/conditions" },
  inheritance_factor: { entity: "factors", folder: "factors" },
};

export type CatalogRecord = Record<string, any> & {
  id: number | string;
  kind: string;
  server: Server;
  source: Record<string, unknown>;
};

export type RecordSummary = {
  id: string;
  kind: RecordKind;
  server: Server;
  name: string | null;
  name_text?: unknown;
  title_text?: unknown;
  gametora?: unknown;
  support_type?: string;
  rarity_label?: string;
  character_id?: number;
  record_path: string;
  match_type: "id" | "name";
};

export function catalogRoot(config: AdvisorConfig, server: Server): string {
  return assertPathWithin(config.publicRepoRoot, path.join(config.publicRepoRoot, "data", server));
}

export async function readManifest(config: AdvisorConfig, server: Server): Promise<CatalogManifest> {
  const root = catalogRoot(config, server);
  const manifest = await readJsonCached<CatalogManifest>(assertPathWithin(root, path.join(root, "manifest.json")));
  if (manifest.server !== server) throw new Error(`Catalog server mismatch: expected ${server}, found ${manifest.server}`);
  return manifest;
}

export function compactManifest(manifest: CatalogManifest): Omit<CatalogManifest, "generated_files"> {
  const { generated_files, ...summary } = manifest;
  return summary;
}

export type SupportFilter = {
  type: string;
  rarity: string;
  character_id: number;
  released: string | null;
  skills: number[];
};
type CatalogIndex = {
  by_id: Record<string, string>;
  by_name: Record<string, string[]>;
  support_filters?: Record<string, SupportFilter>;
};

export async function readIndex(config: AdvisorConfig, server: Server, kind: RecordKind) {
  const root = catalogRoot(config, server);
  return readJsonCached<CatalogIndex>(assertPathWithin(root, path.join(root, "indexes", `${ENTITY_LAYOUT[kind].entity}.json`)));
}

function normalizeName(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export async function getRecord(config: AdvisorConfig, server: Server, kind: RecordKind, id: string): Promise<CatalogRecord | null> {
  if (!/^\d+$/.test(id)) return null;
  const root = catalogRoot(config, server);
  const layout = ENTITY_LAYOUT[kind];
  const recordPath = assertPathWithin(root, path.join(root, layout.folder, `${id}.json`));
  try {
    const record = await readJsonCached<CatalogRecord>(recordPath);
    if (record.kind !== kind || String(record.id) !== id) return null;
    // The original skill exporter omitted server. Accept only the known legacy
    // format, with the selected catalog's own path, source row and locale.
    if (kind === "skill" && record.server === undefined && record.source?.table === "skill_data"
        && String(record.source.row_id) === id && record.kind_path === "skills") {
      const localeMatches = server === "ja" ? !!record.name_text?.ja
        : record.name_text?.ja === null && record.name_text?.en_source?.kind === "installed_master_text_data";
      if (!localeMatches) return null;
      const [manifest, index] = await Promise.all([readManifest(config, server), readIndex(config, server, kind)]);
      if (manifest.coverage_status === "source_unavailable" || index.by_id[id] !== `skills/${id}.json`) return null;
      return { ...record, server };
    }
    return record.server === server ? record : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const roles = new Map(Object.entries({
  speed: "Speed", stamina: "Stamina", power: "Power", guts: "Guts", wit: "Wit",
  wisdom: "Wit", intelligence: "Wit", pal: "Pal", friend: "Pal", group: "Group",
  スピード: "Speed", スタミナ: "Stamina", パワー: "Power", 根性: "Guts", 賢さ: "Wit", 友人: "Pal", グループ: "Group",
}));

function nameScores(index: CatalogIndex, text: string, scores: Map<string, number>, penalty: number) {
  const exact = Object.hasOwn(index.by_name, text) ? index.by_name[text] : [];
  const add = (id: string, score: number) => scores.set(id, Math.min(scores.get(id) ?? Infinity, score + penalty));
  for (const id of exact) add(id, 0);
  if (exact.length || text.length < 2) return;
  const compact = text.replaceAll(" ", "");
  const tokens = text.split(" ");
  for (const [name, ids] of Object.entries(index.by_name)) {
    const joined = name.replaceAll(" ", "");
    const score = joined === compact ? 1 : name.startsWith(text) ? 2 : name.includes(text) ? 3
      : joined.includes(compact) ? 4 : tokens.length > 1 && tokens.every(token => name.includes(token)) ? 5 : null;
    if (score !== null) for (const id of ids) add(id, score);
  }
}

/** Rank first, then filter and page. Alias matches never introduce a new ID. */
export async function matchingIds(config: AdvisorConfig, server: Server, kind: RecordKind, query: string) {
  const index = await readIndex(config, server, kind);
  const normalized = normalizeName(query);
  const scores = new Map<string, number>();
  let role: string | undefined, rarity: string | undefined;
  let text = normalized;
  if (kind === "support_card" && index.support_filters && !Object.hasOwn(index.by_name, normalized)) {
    text = normalized.split(" ").filter(word => {
      if (!rarity && /^(ssr|sr|r)$/.test(word)) { rarity = word.toUpperCase(); return false; }
      if (!role && roles.has(word)) { role = roles.get(word); return false; }
      return true;
    }).join(" ");
  }
  const numeric = /^\d+$/.test(text);
  if (numeric) {
    if (index.by_id[text]) scores.set(text, 0);
  } else if (text) {
    nameScores(index, text, scores, 0);
    if (server === "global" && ["support_card", "trainee_outfit", "skill"].includes(kind) && !Object.hasOwn(index.by_name, text)) {
      // Only use JP names as aliases. The selected ID and result come from Global.
      const aliases = await readIndex(config, "ja", kind).catch(() => null);
      if (aliases) nameScores(aliases, text, scores, 0.5);
    }
  } else if (role || rarity) {
    for (const id of Object.keys(index.by_id)) scores.set(id, 0);
  }
  const ids = [...scores.keys()].filter(id => {
    const card = index.support_filters?.[id];
    return Object.hasOwn(index.by_id, id) && (!role || card?.type === role) && (!rarity || card?.rarity === rarity);
  }).sort((a, b) => scores.get(a)! - scores.get(b)! || (index.support_filters?.[a]?.character_id ?? 0) - (index.support_filters?.[b]?.character_id ?? 0) || a.localeCompare(b));
  return { ids, numeric, mark: kind === "skill" ? query.match(/[◎○◯×]/u)?.[0]?.replace("◯", "○") : undefined };
}

function matchesSkillMark(record: CatalogRecord, mark?: string) {
  return !mark || [record.name, record.name_text?.ja, record.name_text?.en]
    .some(name => typeof name === "string" && name.replaceAll("◯", "○").includes(mark));
}

export async function searchRecords(
  config: AdvisorConfig,
  server: Server,
  kind: RecordKind,
  query: string,
  limit = 20,
  selectedManifest?: CatalogManifest,
): Promise<RecordSummary[]> {
  const manifest = selectedManifest ?? await readManifest(config, server);
  if (manifest.server !== server) throw new Error("Catalog manifest does not match the selected server.");
  if (manifest.coverage_status === "source_unavailable") return [];
  const { ids, numeric, mark } = await matchingIds(config, server, kind, query);
  const summaries: RecordSummary[] = [];
  const cap = Math.max(1, Math.min(limit, 50));
  for (let start = 0; start < ids.length && summaries.length < cap; start += 8) {
    const group = ids.slice(start, start + 8);
    const records = await Promise.all(group.map(id => getRecord(config, server, kind, id)));
    for (const record of records) {
      if (!record || !matchesSkillMark(record, mark)) continue;
      const id = String(record.id);
      summaries.push({
        id, kind, server,
        name: typeof record.name === "string" ? record.name : null,
        name_text: record.name_text,
        title_text: record.title_text,
        gametora: record.gametora,
        support_type: record.support_type,
        rarity_label: record.rarity_label,
        character_id: record.character_id ?? record.chara_id,
        record_path: `${ENTITY_LAYOUT[kind].folder}/${id}.json`,
        match_type: numeric ? "id" : "name",
      });
      if (summaries.length === cap) break;
    }
  }
  return summaries;
}

export function recordKinds(): RecordKind[] {
  return Object.keys(ENTITY_LAYOUT) as RecordKind[];
}
