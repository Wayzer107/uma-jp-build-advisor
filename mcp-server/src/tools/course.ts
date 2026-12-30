import { z } from "zod";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import type { AdvisorConfig } from "../config.js";
import { getRecord } from "../repositories/catalog-reader.js";
import { ID } from "../types/recommendation.js";

export const Course = z
  .object({
    server: z.enum(["ja", "global"]),
    course_id: ID,
    skill_ids: z.array(ID).min(1).max(20),
    style: z.enum(["front", "pace", "late", "end"]).optional(),
    ground_condition: z.number().int().min(1).max(4).optional(),
    acceleration_m: z
      .number()
      .int()
      .min(1)
      .max(600)
      .optional()
      .describe("Optional assumed length in metres of acceleration starting at two-thirds distance."),
    speed_mps: z
      .number()
      .min(1)
      .max(40)
      .optional()
      .describe("Optional constant running speed for duration overlap estimates."),
  })
  .strict();
export type Track = {
  raceTrackId: number;
  distance: number;
  distanceType: number;
  surface: number;
  turn: number;
  tightTrack?: number;
  corners: { start: number; length: number }[];
  straights: { start: number; end: number }[];
  slopes: { start: number; length: number; slope: number }[];
};
type Interval = [number, number];
const round = (x: number) => Math.round(x * 10) / 10;
export const compare = (a: number, op: string, b: number) =>
  op === "=="
    ? a === b
    : op === "!="
      ? a !== b
      : op === ">"
        ? a > b
        : op === "<"
          ? a < b
          : op === ">="
            ? a >= b
            : a <= b;
function windows(grid: Record<string, number>[], cond: string) {
  const unknown = new Set<string>();
  const options = cond.split("@").map((group) =>
    group
      .split("&")
      .filter(Boolean)
      .map((term) => {
        const m = term.match(/^([a-z0-9_]+)(==|!=|>=|<=|>|<)(-?\d+)$/);
        if (!m || !Object.hasOwn(grid[0], m[1])) {
          unknown.add(term);
          return () => true;
        }
        return (point: Record<string, number>) => compare(point[m[1]], m[2], Number(m[3]));
      }),
  );
  const ranges: Interval[] = [];
  grid.forEach((point, i) => {
    if (!options.some((o) => o.every((test) => test(point)))) return;
    const prev = ranges.at(-1);
    if (prev?.[1] === i) prev[1]++;
    else ranges.push([i, i + 1]);
  });
  return { ranges, unresolved: [...unknown], random: cond.includes("random") };
}
export function courseGrid(
  c: { track_id?: number; turn_code_raw?: number; ground_code_raw?: number },
  d: number,
  x: { style?: string; ground_condition?: number },
  track?: Track,
) {
  const phases = [0, d / 6, (d * 2) / 3, (d * 5) / 6, d];
  return Array.from({ length: d }, (_, i) => {
    const m = i + 0.5;
    const phase = phases.findIndex((p) => p > m) - 1;
    const fraction = (m - phases[phase]) / (phases[phase + 1] - phases[phase]);
    const rate = Math.floor((m * 100) / d);
    const point: Record<string, number> = {
      always: 1,
      course_distance: d,
      track_id: c.track_id!,
      rotation: c.turn_code_raw!,
      ground_type: c.ground_code_raw!,
      distance_type: track?.distanceType ?? (d <= 1400 ? 1 : d <= 1800 ? 2 : d <= 2400 ? 3 : 4),
      is_basis_distance: +(d % 400 === 0),
      phase,
      phase_random: phase,
      distance_rate: rate,
      remain_distance: d - i,
      phase_firsthalf: fraction < 0.5 ? phase : -1,
      phase_firsthalf_random: fraction < 0.5 ? phase : -1,
      phase_laterhalf: fraction >= 0.5 ? phase : -1,
      phase_laterhalf_random: fraction >= 0.5 ? phase : -1,
      phase_firstquarter: fraction < 0.25 ? phase : -1,
      furlong: Math.floor(m / 200),
      phase_firstquarter_random: fraction < 0.25 ? phase : -1,
    };
    if (x.style) point.running_style = ["front", "pace", "late", "end"].indexOf(x.style) + 1;
    if (x.ground_condition) point.ground_condition = x.ground_condition;
    if (track) {
      const ci = track.corners.findIndex((k) => m >= k.start && m < k.start + k.length);
      const last = track.corners.at(-1);
      const si = track.straights.findIndex((s) => s.start <= m && s.end > m);
      const straight = si >= 0;
      const corner = ci < 0 ? 0 : 1 + ((16 + ci - track.corners.length) % 4);
      const slope = track.slopes.find((k) => m >= k.start && m < k.start + k.length)?.slope ?? 0;
      const local: Record<string, number> = {
        corner,
        corner_count: track.corners.length,
        is_abroad: +(track.raceTrackId >= 10200),
        is_dirtgrade: +(track.raceTrackId >= 10101 && track.raceTrackId < 10200 && track.surface === 2),
        straight_front_type: straight ? 1 + ((track.straights.length - 1 - si) % 2) : 0,
        last_straight_random: +(straight && si === track.straights.length - 1),
        phase_first_half_straight_random: straight && fraction < 0.5 ? phase : -1,
        phase_latter_half_straight_random: straight && fraction >= 0.5 ? phase : -1,
        up_slope_random_later_half: +(slope > 0 && m >= d / 2),
        corner_random: corner,
        all_corner_random: +(ci >= 0),
        straight_random: +straight,
        phase_corner_random: ci >= 0 ? phase : -1,
        phase_straight_random: straight ? phase : -1,
        is_finalcorner: +!!(last && m >= last.start),
        is_finalcorner_random: +!!(last && ci === track.corners.length - 1),
        is_finalcorner_laterhalf: +!!(last && m >= last.start + last.length / 2),
        is_last_straight_onetime: +(i === Math.floor(track.straights.at(-1)?.start ?? -1)),
        is_last_straight: +(m >= (track.straights.at(-1)?.start ?? Infinity)),
        slope: slope > 0 ? 1 : slope < 0 ? 2 : 0,
        up_slope_random: +(slope > 0),
        down_slope_random: +(slope < 0),
      };
      if (track.tightTrack != null) local.is_tight_track = track.tightTrack;
      return Object.assign(local, point);
    }
    return point;
  });
}
export async function course(config: AdvisorConfig, x: z.infer<typeof Course>) {
  const c = await getRecord(config, x.server, "race_course", x.course_id);
  if (!c || !Number.isInteger(c.distance_m) || c.distance_m < 1 || c.distance_m > 5000)
    throw Error("Unknown course. Use race_course ID, not race ID.");
  const d: number = c.distance_m;
  let track: Track | undefined;
  if (x.server === "ja") {
    try {
      const t: Track = JSON.parse(
        await readFile(
          join(homedir(), ".local/share/uma-build-advisor/career-0.15.0/data/geometry.json"),
          "utf8",
        ),
      )[c.track_id]?.courses?.[x.course_id];
      if (
        t &&
        t.raceTrackId === c.track_id &&
        t.distance === d &&
        t.surface === c.ground_code_raw &&
        t.turn === c.turn_code_raw
      )
        track = t;
    } catch {
      /* Phase and distance checks remain available without a geometry match. */
    }
  }
  const phases = [0, d / 6, (d * 2) / 3, (d * 5) / 6, d];
  const grid = courseGrid(
    { track_id: c.track_id, turn_code_raw: c.turn_code_raw, ground_code_raw: c.ground_code_raw },
    d,
    x,
    track,
  );
  const skills = await Promise.all(
    x.skill_ids.map(async (id) => {
      const skill = await getRecord(config, x.server, "skill", id);
      if (!skill) throw Error("Unknown skill #" + id + " on " + x.server);
      const raw = skill.raw_game_row;
      const branches = [1, 2, 3].flatMap((n) => {
        const gate = (raw ?? skill.activation)?.["precondition_" + n] ?? "";
        const expression = (raw ?? skill.activation)?.["condition_" + n] ?? "";
        if (!gate && !expression) return [];
        const pre = windows(grid, gate);
        const possible = windows(
          grid,
          expression.replace(/\bdistance_rate_after_random==(\d+)/g, "distance_rate>=$1"),
        );
        const ranges = possible.ranges
          .map(([a, b]) => [Math.max(a, pre.ranges[0]?.[0] ?? d), b] as Interval)
          .filter(([a, b]) => a < b);
        const time = raw?.["float_ability_time_" + n];
        const seconds = time > 0 ? ((time / 10000) * d) / 1000 : undefined;
        const reach = seconds && x.speed_mps ? seconds * x.speed_mps : 0;
        const overlap = x.acceleration_m
          ? ranges.reduce(
              (total, [a, b]) =>
                total +
                Math.max(0, Math.min(b, phases[2] + x.acceleration_m!) - Math.max(a, phases[2] - reach)),
              0,
            )
          : undefined;
        return [
          {
            branch: n,
            precondition: gate,
            condition: expression,
            unresolved: [...pre.unresolved, ...possible.unresolved],
            window_m: ranges,
            eligible_m: ranges.reduce((v, [a, b]) => v + b - a, 0),
            random: pre.random || expression.includes("random"),
            duration_s: seconds,
            possible_start_m_overlapping_acceleration: overlap == null ? undefined : round(overlap),
            effect_types: [1, 2, 3].map((i) => raw?.["ability_type_" + n + "_" + i]).filter((v) => v > 0),
          },
        ];
      });
      return {
        id,
        name: skill.name,
        branches,
        status: !branches.length
          ? "no decoded trigger"
          : branches.some((b) => b.eligible_m)
            ? "possible under modeled gates"
            : "excluded by modeled gates",
      };
    }),
  );
  return {
    server: x.server,
    course_id: x.course_id,
    distance_m: d,
    phase_boundaries_m: phases.map(round),
    style: x.style,
    acceleration_m: x.acceleration_m,
    speed_mps: x.speed_mps,
    geometry: track
      ? "Matched pinned JP course"
      : "No geometry. Corner, slope and straight checks unresolved.",
    assumptions:
      "One-metre bins at midpoints. Candidate windows, not activation probabilities. Random gates show possible regions only. Unresolved here means outside the geometry check. For JP Team Trials, build.team_trials_score evaluates race conditions and reports assumptions. Preconditions use the earliest possible prior position. No field, cooldown, skill chaining or race physics. Overlap counts eligible starting metres under the specified acceleration assumption, using duration only with supplied speed.",
    source: "https://github.com/mee1080/umasim/tree/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race",
    skills,
  };
}
