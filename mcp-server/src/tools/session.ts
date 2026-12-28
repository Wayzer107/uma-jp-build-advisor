import { memoize } from "./reuse.js";
import type { AdvisorConfig } from "../config.js";
import { z } from "zod";
import { Career, prepare, requestFor, engine } from "./career.js";
import { ID } from "../types/recommendation.js";

const stat = z.enum(["speed", "stamina", "power", "guts", "wit"]);
const num = (max: number, min = 0) => z.number().int().min(min).max(max);
const teaching = z
  .string()
  .regex(
    /^(none|(?:KIZUNA|TOKUI|HINT|JORYOKU|TAIRYOKU|TOKKA|KENSAN|KYORYOKU|FUKUTSU|RYODO)(?:\+(?:KIZUNA|TOKUI|HINT|JORYOKU|TAIRYOKU|TOKKA|KENSAN|KYORYOKU|FUKUTSU|RYODO))?)$/,
  );
export const Session = Career.omit({
  factors: true,
  runs_per_deck: true,
  decks: true,
  objective: true,
  race_target: true,
}).extend({
  deck: Career.shape.decks.element,
  session: z
    .object({
      facility: stat,
      levels: z
        .array(num(5, 1))
        .length(5)
        .describe("Facility levels, always Speed, Stamina, Power, Guts, Wit."),
      turn: num(78, 3),
      energy: num(120),
      max_energy: num(120, 100).optional(),
      motivation: num(2, -2),
      attending: z.array(ID).max(5).describe("Support IDs present at this facility."),
      bonds: z.array(num(100)).length(6).describe("Bond in deck order."),
      friendship_counts: z.array(num(78)).length(6).optional(),
      passion: z.array(ID).max(6).optional(),
      fans: num(10000000).optional(),
      stats: z.array(num(99999)).length(6).optional().describe("Five raw stats and unspent SP."),
      performance_levels: z.array(num(10, 1)).length(5).optional(),
      gauges: z.array(num(5)).length(5).optional(),
      assignments: z
        .array(z.enum(["speed", "stamina", "power", "guts", "wit", "none"]))
        .length(6)
        .optional()
        .describe("Performance for each deck slot. Omit to use the engine assignment."),
      teachings: z
        .array(teaching)
        .length(5)
        .optional()
        .describe("In stat order. Use none, teaching name or CURRENT+TRANSFORMED_FROM."),
      guests: z.array(stat).max(5).optional().describe("Attending guest performance types."),
      presentation: z
        .array(num(300))
        .length(3)
        .optional()
        .describe("Friendship, specialty and hint rate bonuses. Initial [0,20,0]."),
      assistance: num(50).optional(),
      skill_counts: z
        .array(num(100))
        .length(3)
        .optional()
        .describe("Speed, recovery, acceleration skill counts."),
      draws: num(10000, 500).optional(),
    })
    .strict(),
});
export async function session(config: AdvisorConfig, input: z.infer<typeof Session>) {
  const { deck, session: s, ...base } = input;
  const plan = await prepare(config, { ...base, factors: [], decks: [deck] }, Infinity, true);
  const ids = deck.cards.map((c) => c.support_id);
  for (const list of [s.attending, s.passion ?? []])
    if (new Set(list).size !== list.length || list.some((id) => !ids.includes(id)))
      throw Error("Supply distinct IDs from this deck.");
  if (s.energy > (s.max_energy ?? 100) || s.attending.length + (s.guests?.length ?? 0) > 5)
    throw Error("Check energy and the five-member facility limit.");
  return memoize(
    config,
    plan,
    { weights: requestFor(plan, 1).weights, session: { ...s, draws: s.draws ?? 2000 } },
    async () => {
      const data = await engine({
        ...requestFor(plan, 1),
        session: { ...s, attending: s.attending.map(Number), passion: s.passion?.map(Number) },
      });
      if (data?.error || !data?.success)
        throw Error("Invalid training state. Maximum performance level is six without SSR Azuma.");
      const draws = s.draws ?? 2000;
      return {
        server: "ja",
        scenario_id: "15",
        facility: s.facility,
        draws,
        gain_order: ["speed", "stamina", "power", "guts", "wit", "skill_points", "energy"],
        ...data,
        probability_order: ["speed", "stamina", "power", "guts", "wit"],
        maximum_sampling_se: 0.5 / Math.sqrt(draws),
        assumptions:
          "Gains are raw on success, before caps and energy clipping. Base plus scenario. Friendship histograms use counts 0–6. Placement probabilities use independent reshuffles of this state before action choice, not conditioned on supplied attendees. Simulated guests and any omitted assignments can vary. Omitted bonuses use initial presentation, no teachings, level 1 performances, empty gauges, zero prior counts, stats and skills. No subsequent events.",
        source: "https://github.com/mee1080/umasim/tree/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956",
        adapter: "https://github.com/Wayzer107/uma-jp-build-advisor/tree/main/simulator",
      };
    },
  );
}
