import { readProfile } from "../repositories/profile-reader.js";
import { getRecord, type CatalogRecord } from "../repositories/catalog-reader.js";
import type { AdvisorConfig } from "../config.js";
import type { Screening, Setting } from "./screen.js";
import { stats } from "../types/finish.js";
type Factors = Setting["factors"];
// Starting blue inheritance only. Later activations are uncertain.
// https://gamewith.jp/uma-musume/article/show/360428
export const capGains = (f: Factors) =>
  stats.map((stat) => f.filter((x) => x.stat === stat).reduce((a, x) => a + [0, 4, 9, 16][x.stars], 0));
const ancestors = (v: any) =>
  (v.lineage?.succession_chara_array ?? []).filter((a: any) => [10, 20].includes(a.position_id));
const groups = (v: any) => [v.factors, ...ancestors(v)].map((a) => a?.factor_info_array ?? []);
export type Family = {
  parents: string[];
  outfits: string[];
  grandparents: number[];
  factors: Factors;
  red_stars: Record<number, number>;
  skill_ids: number[];
  initial_hints: number[];
  common_wins: number;
  score: number;
  unknown: number;
  pairs_checked: number;
  limitations: string[];
};
export function rankFamilies(veterans: any[], records: Map<number, CatalogRecord>, s: Screening) {
  const target = s.setup.race_target;
  const red = [
    target.surface === "turf" ? 11 : 12,
    21 + ["sprint", "mile", "medium", "long"].indexOf(target.distance),
    31 + ["front", "pace", "late", "end"].indexOf(target.style),
  ];
  const parents = veterans.flatMap((v) => {
    const id = String(v.veteran_id),
      outfit = String(v.trainee_outfit_id),
      ch = Math.floor(Number(outfit) / 100);
    if (!v.veteran_id || !ch || ch === Math.floor(Number(s.setup.trainee_id) / 100)) return [];
    const factors: Factors = [],
      stars: Record<number, number> = {},
      skills = new Set<number>(),
      initial: number[] = [];
    let unknown = 0;
    const family = ancestors(v);
    if (family.length !== 2 || new Set(family.map((a: any) => a.position_id)).size !== 2) return [];
    for (const [i, group] of groups(v).entries()) {
      const before = factors.length;
      for (const f of group) {
        const r = records.get(Number(f.factor_id));
        if (!r) {
          unknown++;
          continue;
        }
        if (r.factor_type_raw === 1 && stats[r.factor_group_id - 1] && [1, 2, 3].includes(r.rarity))
          factors.push({ stat: stats[r.factor_group_id - 1], stars: r.rarity });
        if (r.factor_type_raw === 2) stars[r.factor_group_id] = (stars[r.factor_group_id] ?? 0) + r.rarity;
        for (const effect of r.effects_raw ?? [])
          if (effect.target_type === 41 && effect.value_1 > 0) {
            skills.add(effect.value_1);
            if (i === 0 && r.factor_type_raw === 3) initial.push(effect.value_1);
          }
      }
      if (factors.length !== before + 1) return [];
    }
    const wins = new Set<number>(v.raw_value?.win_saddle_id_array ?? []);
    return [
      {
        id,
        outfit,
        ch,
        factors,
        stars,
        skills,
        initial,
        wins,
        unknown,
        grand: ancestors(v).map((a: any) => a.card_id),
      },
    ];
  });
  const best: Family[] = [];
  let checked = 0;
  for (let i = 0; i < parents.length; i++)
    for (let j = 0; j < i; j++) {
      const a = parents[i],
        b = parents[j];
      if (a.ch === b.ch || a.id === b.id) continue;
      const factors = [...a.factors, ...b.factors];
      if (factors.length !== 6) continue;
      checked++;
      const common_wins = [...a.wins].filter((k) => b.wins.has(k)).length;
      const red_stars = { ...a.stars };
      for (const [k, v] of Object.entries(b.stars)) red_stars[+k] = (red_stars[+k] ?? 0) + v;
      const skill_ids = [...new Set([...a.skills, ...b.skills])];
      const score =
        factors.reduce((n, f) => n + s.weights[stats.indexOf(f.stat)] * [0, 5, 12, 21][f.stars], 0) +
        red.reduce((n, k) => n + Math.min(10, red_stars[k] ?? 0) * 2, 0) +
        common_wins +
        skill_ids.filter((k) => s.offers.get(k)?.compatible === "eligible").length;
      if (best.length >= 20 && best[19].score >= score) continue;
      best.push({
        parents: [a.id, b.id],
        outfits: [a.outfit, b.outfit],
        grandparents: [...a.grand, ...b.grand],
        factors,
        red_stars,
        skill_ids,
        initial_hints: [...new Set([...a.initial, ...b.initial])],
        common_wins,
        score,
        unknown: a.unknown + b.unknown,
        pairs_checked: 0,
        limitations: [
          "Shared wins and matching red stars are screening proxies for compatibility and aptitude. Exact relation points and random later inheritances unknown.",
          "Direct green hints estimated at level one where priced. White skill factors show opportunities only.",
        ],
      });
      best.sort((a, b) => b.score - a.score);
      best.length = Math.min(20, best.length);
    }
  const unique = new Set<string>();
  return best
    .filter((f) => {
      f.pairs_checked = checked;
      const k = JSON.stringify([capGains(f.factors), f.initial_hints, f.red_stars]);
      return !unique.has(k) && unique.add(k);
    })
    .slice(0, 4);
}
export async function lineages(config: AdvisorConfig, s: Screening) {
  const p = await readProfile(config, s.setup.server);
  if (p.status !== "available" || !p.profile.veterans || p.profile.partial_sections.includes("veterans"))
    throw Error("Complete saved veterans required.");
  const rows = p.profile.veterans;
  const ids = [
    ...new Set(
      rows.flatMap((v) =>
        groups(v)
          .flat()
          .map((f: any) => Number(f.factor_id)),
      ),
    ),
  ];
  const records = new Map<number, CatalogRecord>();
  for (let i = 0; i < ids.length; i += 32)
    await Promise.all(
      ids.slice(i, i + 32).map(async (id) => {
        const f = await getRecord(config, s.setup.server, "inheritance_factor", String(id));
        if (f) records.set(id, f);
      }),
    );
  const choices = rankFamilies(rows, records, s);
  if (!choices.length) throw Error("No eligible saved pair with six blue factors.");
  return choices;
}
