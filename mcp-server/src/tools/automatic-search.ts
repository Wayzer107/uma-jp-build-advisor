import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { Queue, online } from "./career-jobs.js";
import { Optimize, startOptimization } from "./optimization.js";
import { Screen } from "./screen.js";
import { optimize } from "./search.js";

// Older connectors require one six-card proposal even when every slot is open.
// Zero is a reserved empty slot, never a support ID sent to the simulator.
export const automaticSearch = {
  queue_tool: "build.queue_careers",
  instructions:
    "If build.screen_ssrs or build.optimize_deck is missing, use this queue tool with the same trainee_id, server, scenario_id, rarity, awakening, factors and constraints. Omit outer objective and race_target. Add one constraints.preferences string per call. First screen_ssrs= followed by JSON with objective and race_target, then optimize_deck= followed by that JSON plus budget and metric. Include course_id inside race_target for competitive. Use runs_per_deck 15 for standard, 10 for pilot or 20 for deep. Poll build.career_status. Missing tool names do not indicate an offline optimizer.",
  decks: [{ label: "AUTO", cards: Array.from({ length: 6 }, () => ({ support_id: "0" })) }],
};

const common = {
  server: true,
  scenario_id: true,
  trainee_id: true,
  rarity: true,
  awakening: true,
  factors: true,
  constraints: true,
} as const;
const scanOptions = Screen.omit({ ...common, simulation_budget: true, runs_per_deck: true });
const jobOptions = Optimize.omit({ ...common, fresh: true });

export function automaticRequest(config: AdvisorConfig, input: z.infer<typeof Queue>) {
  const { decks, runs_per_deck, constraints, objective, race_target, fresh, ...setup } = input;
  const preferences = constraints?.preferences ?? [];
  const commands = preferences.filter((p) => /^(screen_ssrs|optimize_deck)=/.test(p));
  if (!commands.length) return;
  if (commands.length !== 1) throw Error("Supply exactly one automatic search preference.");
  const [deck] = decks;
  if (
    decks.length !== 1 ||
    deck.label !== "AUTO" ||
    !deck.cards.every((c) => c.support_id === "0" && Object.keys(c).length === 1)
  )
    throw Error("Automatic search requires a single AUTO deck with six empty slots (support_id 0).");
  if (objective || race_target || preferences.some((p) => p.startsWith("race_target=")))
    throw Error("Put objective and race_target only inside the automatic search preference.");
  const { preferences: _, ...rules } = constraints!;
  const rest = preferences.filter((p) => p !== commands[0]);
  const binding = rest.length ? { ...rules, preferences: rest } : rules;
  const base = Object.keys(binding).length ? { ...setup, constraints: binding } : setup;
  const command = commands[0];
  const options = JSON.parse(command.slice(command.indexOf("=") + 1));
  if (command.startsWith("screen_ssrs=")) {
    return optimize(config, Screen.parse({ ...base, ...scanOptions.parse(options), simulation_budget: 0 }));
  }
  const request = Optimize.parse({ ...base, ...jobOptions.parse(options), fresh });
  if (runs_per_deck !== { pilot: 10, standard: 15, deep: 20 }[request.budget])
    throw Error("Match runs_per_deck to the first stage of the budget (pilot 10, standard 15, deep 20).");
  return startOptimization(config, request, online());
}
