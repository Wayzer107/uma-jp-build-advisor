import type { CatalogRecord } from "../repositories/catalog-reader.js";
import { compare } from "./course.js";

export type Fit = "eligible" | "blocked" | "unknown";
type Context = Record<string, number | undefined>;
const any = (a: Fit[]): Fit =>
  a.includes("eligible") ? "eligible" : a.includes("unknown") ? "unknown" : "blocked";
const all = (a: Fit[]): Fit =>
  a.includes("blocked") ? "blocked" : a.includes("unknown") ? "unknown" : "eligible";
export function fit(skill: CatalogRecord, c: Context, useDistanceBand = false): Fit {
  const raw = skill.raw_game_row ?? skill.activation;
  const matches = (expr: string): Fit =>
    any(
      expr.split("@").map((group) =>
        all(
          group.split("&").map((term) => {
            const m = term.trim().match(/^([a-z0-9_]+)(==|!=|>=|<=|>|<)(-?\d+)$/);
            if (!m) return term.trim() ? "unknown" : "eligible";
            const [, key, op, value] = m;
            if (!Object.hasOwn(c, key)) return "eligible"; // Dynamic race conditions are outside this static check.
            const a = c[key],
              b = Number(value);
            if (a == null && useDistanceBand && key === "course_distance" && c.distance_type) {
              // No course was fixed. A metre gate may hold for every course
              // in a band, only some of them, or none. Never assume a mean.
              const [lo, hi] = [[1, 1400], [1401, 1800], [1801, 2400], [2401, Infinity]][c.distance_type - 1];
              if (op === "==" || op === "!=") {
                if (b >= lo && b <= hi) return "unknown";
                return op === "==" ? "blocked" : "eligible";
              }
              const first = compare(lo, op, b), last = compare(hi, op, b);
              return first !== last ? "unknown" : first ? "eligible" : "blocked";
            }
            if (a == null) return "unknown";
            return compare(a, op, b) ? "eligible" : "blocked";
          }),
        ),
      ),
    );
  const paths: Fit[] = [];
  for (const n of [1, 2, 3]) {
    const pre = raw?.["precondition_" + n] ?? "",
      cond = raw?.["condition_" + n] ?? "";
    if (!cond && !pre) continue;
    // A dependent second effect cannot make an ineligible primary activate.
    if (n > 1 && (pre + cond).includes("is_activate_other_skill_detail")) continue;
    paths.push(all([matches(pre), matches(cond)]));
  }
  return paths.length ? any(paths) : "unknown";
}
