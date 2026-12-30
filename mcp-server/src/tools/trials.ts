import {
  activationModel,
  activationRate,
  RaceConditions,
  resolveTarget,
  TargetFields,
  witRoll,
} from "./activation.js";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readManifest } from "../repositories/catalog-reader.js";
import { readEvidence } from "./evidence.js";
import { ID } from "../types/recommendation.js";

const displayed = z.number().int().min(1).max(9999).optional().describe("Displayed stat before mood. Omit for an estimate.");
const p = z.number().min(0).max(1);
export const Trials = z
  .object({
    server: z.enum(["ja", "global"]),
    activation_target: TargetFields.required({ style: true })
      .extend({
        speed: displayed,
        stamina: displayed,
        power: displayed,
        guts: displayed,
        wit: z.number().int().min(1).max(9999).describe("Final displayed Wit before mood"),
        conditions: RaceConditions.optional(),
      })
      .optional()
      .describe(
        "JP only. Supply Wit, style and course ID or distance plus surface. Include displayed Speed, Stamina, Power and Guts for stat and endurance checks.",
      ),
    skills: z
      .array(
        z.object({
          id: ID,
          probabilities: z
            .array(p)
            .min(1)
            .max(8)
            .optional()
            .describe(
              "Marginal probabilities of each credited activation, e.g. [0.8,0.2] for first and second. Use only one unless repeats score on this server.",
            ),
          unique_level: z.number().int().min(1).max(10).optional(),
          spent: z.number().int().positive().optional(),
        }),
      )
      .max(80),
    place_probabilities: z
      .array(p)
      .min(1)
      .max(12)
      .optional()
      .describe("Probability for first, second, etc. Must sum to 1."),
    start_dash: p.optional(),
    mid_position: p.optional(),
    late_position: p.optional(),
    ace: z.boolean().optional(),
    other_personal_bonus_percent: z
      .number()
      .min(0)
      .max(500)
      .optional()
      .describe("Assumed additive percent for this runner excluding ace."),
    team_win: p.optional().describe("Optional probability of this race's team win. Add once per team."),
  })
  .strict();
export async function trials(config: AdvisorConfig, x: z.infer<typeof Trials>) {
  const target = x.activation_target;
  if (target && x.server !== "ja")
    throw Error("Automatic activation estimates are JP only. Supply probabilities for Global.");
  const idx = await readEvidence(config, await readManifest(config, x.server));
  if (!idx?.trials?.length) throw Error("No matching Team Trials table.");
  function score(type: number, a: number, b = 0) {
    const row = idx?.trials?.find((r) => r[0] === type && r[1] === a && r[2] === b);
    if (!row) throw Error("No matching server scoring rule for " + [type, a, b]);
    return row[3];
  }
  if (new Set(x.skills.map((s) => s.id)).size !== x.skills.length)
    throw Error("Group repeat activations under one skill ID.");
  const groups = new Set<number>();
  const context = target ? await resolveTarget(config, target) : undefined;
  if (target && (!context?.distance_type || !context?.ground_type))
    throw Error("Supply a JP course or both distance and surface.");
  const model = target
    ? await activationModel(context!, target.course_id, {
        ...target.conditions,
        runner: [target.speed, target.stamina, target.power, target.guts, target.wit],
        place_probabilities: x.place_probabilities,
      })
    : undefined;
  const roll = model ? witRoll(target!.wit, model.mood) : 1;
  const ledger = await Promise.all(
    x.skills.map(async (s) => {
      const r = await getRecord(config, x.server, "skill", s.id);
      if (!r || ![1, 2, 3, 4, 5, 6].includes(r.rarity))
        throw Error("Missing skill or scoring tier for #" + s.id);
      if (r.group_id && groups.has(r.group_id))
        throw Error("Supply only the final credited skill per skill group. Check #" + s.id);
      if (r.group_id) groups.add(r.group_id);
      const unique = [3, 4, 5].includes(r.rarity);
      if (unique !== (s.unique_level != null))
        throw Error("Specify unique_level only for intrinsic uniques. Check #" + s.id);
      if (!model && !s.probabilities) throw Error("Supply probabilities or a JP activation_target.");
      if (s.probabilities?.some((v, i, a) => i > 0 && v > a[i - 1]))
        throw Error("Successive activation probabilities must not increase.");
      const points = score(8, r.rarity, s.unique_level);
      const estimate = model?.estimate(r, s.probabilities?.[0]);
      if (estimate?.source === "impossible" && s.probabilities?.[0])
        throw Error("Incompatible skill #" + s.id + " for this target.");
      return { s, r, points, estimate, group: r.group_id || Number(s.id) };
    }),
  );
  const others = ledger.flatMap(({ estimate, group }) => (estimate ? [{ ...estimate, group }] : []));
  const skills = ledger.map(({ s, r, points, estimate, group }) => {
    const triggers =
      s.probabilities?.reduce((n, a) => n + a, 0) ?? activationRate(estimate!, roll, others, group);
    return {
      id: s.id,
      name: r.name,
      per_activation: points,
      expected_triggers: triggers,
      basis: estimate?.source ?? "skill override",
      wit_check: estimate?.lot,
      dynamic_conditions: estimate?.dynamic,
      assumptions: estimate?.assumptions,
      fallback_conditions: estimate?.fallback,
      expected: points * triggers,
      points_per_sp: s.spent ? (points * triggers) / s.spent : undefined,
    };
  });
  const place = x.place_probabilities;
  if (place && Math.abs(place.reduce((a, b) => a + b, 0) - 1) > 0.00001)
    throw Error("Place probabilities must sum to 1.");
  const parts = {
    skills: skills.reduce((n, s) => n + s.expected, 0),
    finish: place?.reduce((n, v, i) => n + v * score(3, i + 1), 0) ?? 0,
    start_dash: score(7, 1) * (x.start_dash ?? 0),
    mid_position: score(9, 1) * (x.mid_position ?? 0),
    late_position: score(9, 2) * (x.late_position ?? 0),
  };
  const ace = idx.trials_bonus?.find((r) => r[0] === 1 && r[1] === 1)?.[3];
  if (x.ace && ace == null) throw Error("Missing ace bonus.");
  const bonus = (x.ace ? ace! / 100 : 0) + (x.other_personal_bonus_percent ?? 0);
  const personal = Number((Object.values(parts).reduce((a, b) => a + b, 0) * (1 + bonus / 100)).toFixed(5));
  const team = score(10, 1, 1) * (x.team_win ?? 0);
  return {
    server: x.server,
    activation_model: model ? { ...model.report, wit_roll: roll } : undefined,
    skills,
    components: parts,
    personal_bonus_percent: bonus,
    expected_personal: personal,
    expected_team_win_component: team,
    modeled_subtotal: personal + team,
    assumptions:
      "One runner in one race. Uses explicit marginal probabilities or JP activation estimates. Trigger-count gates approximate independent skill rolls. No race prediction. Missing components count as zero. Personal bonuses modeled additively before rounding. Team win is separate. Excludes team placement combos, margins, time adjustments, penalties, streaks and unprovided bonuses. Confirm repeat scoring rules on your server.",
  };
}
