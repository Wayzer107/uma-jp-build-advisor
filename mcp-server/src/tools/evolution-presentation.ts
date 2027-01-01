import type { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import type { BuildInput, BuildRecommendation } from "../types/recommendation.js";
import { TargetFields, distances, styles } from "./activation.js";
import { evolutionFor } from "./evolution-fit.js";

type Target = z.infer<typeof TargetFields>;
type Style = typeof styles[number];

// Cached descriptors carry controls in preferences. Never print these
// controls in the report or use free-form explanations as an opt-out.
export function readStyleInput(row: BuildInput) {
  const prefs = row.constraints?.preferences ?? [];
  const targets = prefs.filter(p => p.startsWith("race_target="));
  const overrides = prefs.filter(p => p.startsWith("user_requested_style="));
  if (!targets.length && !overrides.length) return;
  if (targets.length > 1 || overrides.length > 1 || (targets.length && row.race_target) ||
      (overrides.length && row.user_requested_style)) throw Error("Supply each style setting once.");
  if (targets.length) {
    try { row.race_target = TargetFields.strip().parse(JSON.parse(targets[0].slice("race_target=".length))); }
    catch { throw Error("For presentation use race_target= with distance, surface, style or course_id only."); }
  }
  if (overrides.length)
    row.user_requested_style = TargetFields.shape.style.unwrap().parse(overrides[0].slice("user_requested_style=".length));
  row.constraints = { ...row.constraints, preferences: prefs.filter(p => !targets.includes(p) && !overrides.includes(p)) };
}

export function fromLabel(label: string): Target {
  const single = <T>(a: T[]) => a.length === 1 ? a[0] : undefined;
  const patterns = [
    /\bfront(?:[ -]?runner)?\b|\bnige\b|逃げ/i,
    /\bpace(?:[ -]?chaser)?\b|\bsenko[u]?\b|先行/i,
    /\blate(?:[ -]?surger)?\b|\bsashi\b|差し/i,
    /\bend(?:[ -]?closer)?\b|\boikomi\b|追込/i,
  ];
  return {
    style: single(styles.filter((_, i) => patterns[i].test(label))),
    distance: single(distances.filter(d => new RegExp("\\b" + d + "\\b", "i").test(label))),
    surface: single((["turf", "dirt"] as const).filter(s => new RegExp("\\b" + s + "\\b", "i").test(label))),
  };
}

function targetOf(build: BuildRecommendation) {
  const plans = [build, ...(build.variants ?? [])];
  const explicit = [build.race_target, ...plans.map(p => p.simulation?.race_target)];
  const label = fromLabel(build.target);
  function value<K extends keyof Target>(field: K): Target[K] {
    const values = new Set(explicit.map(r => r?.[field]).filter(x => x != null));
    const selected = [...values][0];
    if (values.size > 1 || (selected && label[field] && selected !== label[field]))
      throw Error("Conflicting " + field + " in the target or simulation. Use matching results for this trainee. Do not relabel an old run.");
    return selected ?? label[field];
  }
  const t = { style: value("style"), distance: value("distance"), surface: value("surface"), course_id: value("course_id") };
  if (build.user_requested_style && t.style && t.style !== build.user_requested_style)
    throw Error("The requested style and proposed style differ.");
  t.style ??= build.user_requested_style;
  return t;
}

const display = (style: Style) => style[0].toUpperCase() + style.slice(1);
export async function reviewStyle(config: AdvisorConfig, build: BuildRecommendation) {
  const target = targetOf(build);
  // Recommendations use the saved copy. A stale historical job must not
  // grant locked upgrades or suppress skills unlocked since it ran.
  const info = await evolutionFor(config, build.server, build.trainee.id, target);
  if (!info) return;
  const { review, options } = info;
  const { dominant_styles, preferred_styles, by_style, ranks, saved } = review;
  const selection = by_style.find(x => x.style === target.style);
  const preferred = preferred_styles.map(display).join(" or ");
  const override = build.user_requested_style;
  if (!selection && preferred && by_style.some(x => x.blocked_ranks.length === ranks.length))
    throw Error("Specify a race style for " + build.trainee.name + ". Check " + preferred +
      " first for its evolved skills. Use race_target.style or name the style in target.");
  const redirect = dominant_styles.map(display).join(" or ");
  if (redirect && !override) {
    throw Error(display(selection!.style) + " blocks every available outfit evolution for " + build.trainee.name +
      ". Check " + redirect + " first. Its aptitude is at least as high and it supports evolved skills. " +
      "Recheck the deck and price the base skills, then use matching " + redirect + " results. Career points omit evolutions.");
  }
  const lines: string[] = [];
  if (selection && ranks.length) {
    const parts = [selection.compatible_ranks.length + "/" + ranks.length + " compatible ranks",
      selection.conditional_ranks.length && selection.conditional_ranks.length + " conditional",
      selection.blocked_ranks.length && selection.blocked_ranks.length + " blocked"].filter(Boolean);
    lines.push((override ? "User-requested style · " : "") + display(selection.style) +
      (selection.aptitude ? " " + selection.aptitude : "") + " · " + parts.join(" · ") +
      (preferred && !preferred_styles.includes(selection.style) ? ". Evolution fit favors " + preferred + "." : "."));
  }
  const progress = (rarity?: number, awakening?: number) => (rarity ?? "?") + "★ / Awakening " + (awakening ?? "?");
  const mismatches = new Set([build, ...(build.variants ?? [])].flatMap(p => {
    const s = p.simulation;
    return s && ((s.rarity && saved.rarity && s.rarity !== saved.rarity) ||
        (s.awakening && saved.awakening && s.awakening !== saved.awakening))
      ? [progress(s.rarity, s.awakening)] : [];
  }));
  if (mismatches.size) lines.push("Setup mismatch. Saved " + progress(saved.rarity, saved.awakening) +
    ". Simulated " + [...mismatches].join(", ") + ". Treat those results as conditional.");
  for (const o of options) {
    const base = o.base_skill_ids.map(id => "#" + id).join("/") || "base unverified";
    const reason = o.rank > 5 || o.availability === "locked" ? o.availability :
      !o.verified || !selection ? "verify race fit" :
        ({ eligible: "compatible", blocked: "blocked", unknown: "conditional" })[o.evolved_fit[selection.style]];
    const reversal = reason === "compatible" && selection && o.verified && o.base_fit[selection.style] === "blocked" &&
      o.evolved_fit[selection.style] === "eligible" ? " · base trigger incompatible, fund the upgrade" : "";
    lines.push("Rank " + o.rank + " · " + base + " → " + (o.name ?? "Unknown") + " #" + o.skill_id + " · " + reason + reversal);
  }
  if (review.evaluated.awakening == null) lines.push("Awakening unknown. Coverage assumes potential access through rank 5.");
  lines.push("Check unlock conditions, purchase costs and dynamic triggers. Choose one branch per rank. Career points exclude evolutions.");
  build.evolution_review = lines;
}
