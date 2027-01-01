import type { CatalogRecord } from "../repositories/catalog-reader.js";
import type { Sample } from "./career.js";

// JP community marginal points in tenths, from https://umakonga-t.github.io/hyokatenCalc/
// 1197/1200 integer entries agree with https://gamewith.jp/uma-musume/article/show/279308
// (differences at 333, 529 and 740). High bands are community estimates, not official data.
const statTable = new Int32Array(2501);
const low = [
  5, 8, 10, 13, 16, 18, 21, 24, 26, 28, 29, 30, 31, 33, 34, 35, 39, 41, 42, 43, 52, 55, 66, 68, 68,
];
const high = [
  79, 80, 81, 83, 84, 85, 86, 88, 89, 90, 92, 93, 94, 96, 97, 98, 100, 101, 102, 103, 105, 106, 107, 109, 110,
  111, 113, 114, 115, 117, 118, 119, 121, 122, 123, 124, 126, 127, 128, 130, 131, 132, 134, 135, 136, 138,
  139, 140, 141, 143, 144, 145, 147, 148, 149, 151, 152, 153, 155, 156, 157, 159, 160, 161, 162, 164, 165,
  166, 168, 169, 170, 172, 173, 174, 176, 177, 178, 179, 181, 182, 182,
];
for (let n = 1, total = 0; n < statTable.length; n++) {
  total +=
    n <= 1200
      ? low[Math.floor(n / 50)]
      : n <= 2000
        ? high[Math.floor((n - 1200) / 10)]
        : 183 + Math.floor((n - 2001) / 25);
  statTable[n] = Math.round(total / 10);
}
export function statValue(n: number) {
  return statTable[Math.max(0, Math.min(2500, Math.floor(n)))];
}

const tags = (s?: CatalogRecord): number[] =>
  String(s?.raw_game_row?.tag_id ?? "")
    .split("/")
    .map(Number);
const styles = ["nige", "senko", "sashi", "oikomi"];
const distances = ["short", "mile", "middle", "long"];
// https://umax-tools.com/scoring.html. Use category tags, not every secondary
// activation predicate. Alternative styles use the best aptitude within the axis.
export function aptitudeGrade(skill: CatalogRecord, apt?: Record<string, number>) {
  if (!(skill.grade_value_raw > 0)) return null;
  let points = skill.grade_value_raw,
    denominator = 1;
  const ids = tags(skill);
  for (const [prefix, names, base] of [
    ["proper_running_style_", styles, 101],
    ["proper_distance_", distances, 201],
  ] as const) {
    const relevant = names.filter((_, i) => ids.includes(base + i));
    if (!relevant.length) continue;
    const rates = relevant.map((k) => [0, 7, 8, 8, 8, 9, 9, 11, 11][apt?.[prefix + k] ?? 0]);
    if (rates.some((rate) => !rate)) return null;
    points *= Math.max(...rates);
    denominator *= 10;
  }
  return Math.round(points / denominator);
}

export type Evolution = { id: number; value: number; conditions: unknown };
const statNames = ["スピード", "スタミナ", "パワー", "根性", "賢さ"];
const category = new Map([
  ["逃げ", 101],
  ["先行", 102],
  ["差し", 103],
  ["追込", 104],
  ["短距離", 201],
  ["マイル", 202],
  ["中距離", 203],
  ["長距離", 204],
]);
const effects = new Map([
  ["速度が上がる", [27, 22]],
  ["加速力が上がる", [31]],
  ["持久力が回復する", [9]],
]);

// Interpret the indexed JP text conservatively. num groups are AND, sub_num
// rows within a group are OR. Counts use terminal base skills before evolution.
export function evolutionStatus(conditions: unknown, stats: number[], row: Sample, held: CatalogRecord[]) {
  function check(text: string): boolean | undefined {
    const stat = /^基礎能力\[(.+)\]が(\d+)以上になる$/.exec(text);
    if (stat && statNames.includes(stat[1])) return stats[statNames.indexOf(stat[1])] >= Number(stat[2]);
    if (text === "「切れ者」を持つ状態で育成を完了する") return row.events.fast_learner;
    const count = /^＜(.+)＞のスキルを(\d+)個以上所持する$/.exec(text);
    if (count && category.has(count[1]))
      return held.filter((s) => tags(s).includes(category.get(count[1])!)).length >= Number(count[2]);
    const effect = /^(.+)スキルを(\d+)個以上所持する$/.exec(text);
    if (effect && effects.has(effect[1])) {
      const codes = effects.get(effect[1])!;
      return (
        held.filter((s) =>
          Object.entries(s.raw_game_row ?? {}).some(
            ([k, v]) =>
              k.startsWith("ability_type_") &&
              codes.includes(Number(v)) &&
              s.raw_game_row[k.replace("ability_type_", "float_ability_value_")] > 0,
          ),
        ).length >= Number(effect[2])
      );
    }
    return undefined;
  }
  if (!Array.isArray(conditions) || !conditions.length) return "unknown";
  const groups = new Map<number, (boolean | undefined)[]>();
  for (const condition of conditions) {
    if (!Array.isArray(condition) || typeof condition[3] !== "string") return "unknown";
    const [group, , , text] = condition;
    groups.set(group, [...(groups.get(group) ?? []), check(text)]);
  }
  const pending = [...groups.values()].filter((g) => !g.includes(true));
  return pending.some((g) => !g.includes(undefined)) ? "failed" : pending.length ? "unknown" : "met";
}
