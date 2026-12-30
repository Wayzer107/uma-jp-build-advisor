import type { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readManifest, type CatalogRecord, type Server } from "../repositories/catalog-reader.js";
import { readProfile } from "../repositories/profile-reader.js";
import { traineeProgress } from "../repositories/trainee-progress.js";
import { readEvidence, label } from "./evidence.js";
import { styles, type TargetFields, resolveTarget } from "./activation.js";
import { type Fit, fit } from "./skill-fit.js";

type Target = z.infer<typeof TargetFields>;
type Style = typeof styles[number];
type Copy = ReturnType<typeof traineeProgress>;
type Index = Awaited<ReturnType<typeof readEvidence>>;
const aptitudeKeys = ["nige", "senko", "sashi", "oikomi"];
const grade = (n: number | undefined) => n ? "GFEDCBAS"[n - 1] : undefined;

export const EVOLUTION_POLICY =
  "Choose style before comparing career points. Among viable styles prioritize distinct usable outfit evolution ranks, then compare triggers, cost, unique fit, reliability and upside. " +
  "Career scores omit evolutions and can favor the opposite base style. Check unlock conditions and fund the base chain. Credit one final branch per rank, never add a replacement on top of its base.";

// The indexed replacement is a different skill. Its base's race predicate
// is not a prerequisite for its activation. Awakening, training requirements,
// position and other dynamic triggers are separate from static race fit.
export async function inspectEvolutions(config: AdvisorConfig, server: Server, outfit: CatalogRecord,
  index: Index, target: Target, saved: Copy, assumed?: Copy) {
  const links = index?.outfit_upgrades[String(outfit.id)] ?? [];
  if (!links.length) return;
  const awakening = assumed?.awakening ?? saved.awakening;
  const rarity = assumed?.rarity ?? saved.rarity ?? outfit.rarity;
  const tier = outfit.rarity_data?.find((x: any) => x.rarity === rarity);
  const gates = await resolveTarget(config, target, undefined, server);
  const load = (id: number) => getRecord(config, server, "skill", String(id));
  function perStyle(skill: CatalogRecord | null) {
    return Object.fromEntries(styles.map((style, i) => [style,
      skill ? fit(skill, { ...gates, running_style: i + 1 }, true) : "unknown",
    ])) as Record<Style, Fit>;
  }
  const options = await Promise.all(links.map(async link => {
    const bases: number[] = (outfit.available_skills ?? [])
      .filter((s: any) => s.need_rank === link.rank).map((s: any) => s.skill_id);
    const skill = await load(link.skill_id);
    const base = bases.length === 1 ? await load(bases[0]) : null;
    const verified = !!skill && !!base;
    return {
      ...link, name: skill?.name, description: label(skill?.description_text), activation: skill?.activation,
      base_skill_ids: bases, base_name: base?.name, base_fit: perStyle(base),
      evolved_fit: perStyle(skill), verified,
      availability: link.rank > 5 ? "special unlock" : awakening == null ? "awakening unknown" :
        link.rank > awakening ? "locked" : "check training requirements",
    };
  }));
  const unlocked = [...new Set(options.filter(o => o.rank <= (awakening ?? 5)).map(o => o.rank))];
  const intrinsic = tier?.skills?.find((s: any) => s.slot === 1)?.skill_id;
  const unique = perStyle(intrinsic ? await load(intrinsic) : null);
  const byStyle = styles.map((style, i) => {
    const apt: number | undefined = tier?.aptitudes_raw?.["proper_running_style_" + aptitudeKeys[i]];
    const certain: number[] = [], conditional: number[] = [], blocked: number[] = [];
    for (const rank of unlocked) {
      const paths = options.filter(o => o.rank === rank);
      if (paths.some(o => o.verified && o.evolved_fit[style] === "eligible")) certain.push(rank);
      else if (paths.some(o => !o.verified || o.evolved_fit[style] === "unknown")) conditional.push(rank);
      else blocked.push(rank);
    }
    return { style, aptitude: grade(apt), grade_raw: apt, unique_fit: unique[style],
      compatible_ranks: certain, conditional_ranks: conditional, blocked_ranks: blocked };
  });
  // Prefer confirmed ranks, then possible additional ranks. A conditional
  // route alone cannot rule out a competing style.
  const viable = byStyle.filter(x => (x.grade_raw ?? 0) >= 6 && x.unique_fit !== "blocked");
  const confirmed = Math.max(0, ...viable.map(x => x.compatible_ranks.length));
  const contenders = viable.filter(x => x.compatible_ranks.length === confirmed);
  const conditional = Math.max(0, ...contenders.map(x => x.conditional_ranks.length));
  const preferred = confirmed + conditional > 0
    ? contenders.filter(x => x.conditional_ranks.length === conditional).map(x => x.style) : [];
  const selected = byStyle.find(x => x.style === target.style);
  const stronger = selected && selected.grade_raw && unlocked.length && selected.blocked_ranks.length === unlocked.length
    ? viable.filter(x => x.grade_raw! >= selected.grade_raw! && x.compatible_ranks.length > 0 && !x.blocked_ranks.length)
      .map(x => x.style) : [];
  return {
    options,
    review: {
      saved, evaluated: { rarity, awakening }, target, by_style: byStyle, preferred_styles: preferred,
      dominant_styles: stronger, ranks: unlocked,
      basis: "Compare native B or better with no known unique conflict. Prioritize compatible ranks, then conditional ones. One replacement per awakening rank. Compatible means static race gates only. Unlock conditions, SP, Wit and dynamic triggers still apply. Unknown awakening shows potential through rank 5.",
      selection: EVOLUTION_POLICY,
    },
  };
}

export async function evolutionFor(config: AdvisorConfig, server: Server, id: string, target: Target, assumed?: Copy) {
  const [outfit, index, profile] = await Promise.all([
    getRecord(config, server, "trainee_outfit", id),
    readManifest(config, server).then(m => readEvidence(config, m)),
    readProfile(config, server),
  ]);
  if (!outfit) return;
  const entry = profile.status === "available" ?
    profile.profile.trainees?.find((x: any) => String(x.trainee_outfit_id) === id) : undefined;
  return inspectEvolutions(config, server, outfit, index, target, traineeProgress(entry), assumed);
}
