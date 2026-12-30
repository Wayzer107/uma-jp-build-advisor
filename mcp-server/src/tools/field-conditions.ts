import { compare } from "./course.js";

type FieldWindow = { start: Record<string, number>; length: number; end: number; midpoint: number };

// JP Team Trials has 11 opponents. Sum the matching outcomes directly so a
// rare gate (e.g. five holders of the same skill) retains its small tail.
function countChance(n: number, p: number, matches: (k: number) => boolean) {
  let sum = 0,
    combinations = 1;
  for (let k = 0; k <= n; k++) {
    if (matches(k)) sum += combinations * p ** k * (1 - p) ** (n - k);
    combinations *= (n - k) / (k + 1);
  }
  return Math.min(1, sum);
}

// Model successive runner gaps as exponential. The sum of n such gaps
// follows an Erlang distribution. This is a spacing prior, not telemetry.
function withinDistance(n: number, scaledMetres: number) {
  let term = Math.exp(-scaledMetres),
    tail = term;
  for (let i = 1; i < n; i++) {
    term *= scaledMetres / i;
    tail += term;
  }
  return Math.max(0, 1 - tail);
}

export function fieldChance(
  [key, op, b]: [string, string, number],
  win: FieldWindow,
  style: number,
  random: boolean,
  rank: number,
): number | undefined {
  const ahead = rank - 1,
    behind = 12 - rank;
  const matches = (x: number) => compare(x, op, b);
  const seconds = random ? 1 : Math.max(1, Math.round(win.length / 20));
  const opportunity = (p: number) => 1 - (1 - p) ** seconds;
  const progress = (random ? win.midpoint : win.start.metres) / win.start.course_distance;
  const upper = op === "<=" || op === "<";

  if (key === "distance_diff_rate" && (upper || op === ">" || op === ">=")) {
    if (!ahead || !behind) return +matches(ahead ? 100 : 0);
    // Fraction of the actual leader-to-tail span. Conditional on the span,
    // the ten interior runners are ordered uniform positions in this model.
    return countChance(10, b / 100, (k) => (upper ? k >= ahead : k < ahead));
  }
  const leader = key === "distance_diff_top" || key === "distance_diff_top_float";
  if (
    (leader || key === "bashin_diff_infront" || key === "bashin_diff_behind") &&
    (upper || op === ">" || op === ">=")
  ) {
    if (leader && !ahead) return +matches(0);
    if ((key === "bashin_diff_infront" && !ahead) || (key === "bashin_diff_behind" && !behind)) return 0;
    // Use umasim's position-keeping bands to anchor each style's mean
    // leader gap, then blend toward a common 1.5 m spacing in the finish.
    const f = 1 + 0.0008 * (win.start.course_distance - 1000);
    const styleGap = [0, 1.5, (3 + 5 * f) / 2, 6.75 * f, 7.75 * f][style];
    const earlySpacing = styleGap / ((11 * (style - 0.5)) / 4);
    const blend = Math.max(0, (progress - 0.35) / 0.65);
    const spacing = earlySpacing * (1 - blend) + 1.5 * blend;
    // JP #202482 uses metres, #203132 uses tenths of a metre and
    // #100031 uses horse lengths (2.5 m).
    const metres = leader ? (key === "distance_diff_top_float" ? b / 10 : b) : 2.5 * b;
    const p = withinDistance(leader ? ahead : 1, metres / spacing);
    return upper ? p : 1 - p;
  }
  if (key === "lane_type" && op === "==" && b === 0) {
    // The inside rail band is the inner 20% of the course width. Assume
    // stronger rail preference near the front, with one correlated lane
    // observation per window rather than a fresh draw every second.
    return 1 - 0.8 ** (2 + (3 * behind) / 11);
  }
  // An outside pass requires the passed runner to be inside us. The
  // separate change_order_onetime term already models making the pass.
  if (key === "is_behind_in" && op === "==" && b === 1) return 0.5;
  if (key === "visiblehorse") return countChance(ahead, 0.75, matches);

  const held = /^order_rate_(in|out)(\d+)_continue$/.exec(key);
  if (held && op === "==" && b === 1) {
    const cutoff = Math.round(12 * Number(held[2]) / 100);
    const inRange = (k: number) => (held[1] === "in" ? k + 1 <= cutoff : k + 1 > cutoff);
    // The trigger rank can differ from a previously held position. Take
    // one earlier style-based observation and one partly correlated with
    // the rank at the trigger, interpolating for short prefixes.
    const prior = countChance(11, (style - 0.5) / 4, inRange);
    return ((prior + Number(inRange(ahead))) / 2) * prior ** Math.min(1, 2 * progress);
  }
  if (key === "running_style_count_same" || key === "running_style_count_same_rate")
    return countChance(11, 0.25, (k) => matches(key.endsWith("_rate") ? (100 * (k + 1)) / 12 : k + 1));
  // Both the style and the identical-skill counts include this runner.
  // Opponent builds are unknown. Assume 10% adoption independently.
  if (key === "same_skill_horse_count") return countChance(11, 0.1, (k) => matches(k + 1));

  // Assume roughly 10% rushed per opponent per race (around 1,200 Wit).
  // Count each rival once, even when the window covers an entire phase.
  if (/^running_style_temptation_opponent_count_(nige|senko|sashi|oikomi)$/.test(key))
    return countChance(11, 0.25 * 0.1, matches);
  if (key === "temptation_opponent_count_infront" || key === "temptation_opponent_count_behind")
    return countChance(key.endsWith("_behind") ? behind : ahead, 0.1, matches);

  // Use umasim's near-front, lane movement and rival skill opportunity
  // rates. Treat #27 like #22 (speed) and assume 3%/s for #9 (healing).
  if (key === "near_infront_count" && op === "==" && b === 0) return ahead ? opportunity(0.95) : 1;
  if (key === "is_move_lane" && op === "==" && b === 2) return opportunity(0.1);
  if (key === "is_other_character_activate_advantage_skill" && op === "==") {
    if (b === 27) return opportunity([0.1, 0.15, 0.2][Math.min(2, win.start.phase)]);
    if (b === 9) return opportunity(0.03);
  }
  if (key === "is_popularity_top_character_activate_advantage_skill" && op === "==" && b === -1)
    return opportunity(0.9);
  return undefined;
}
