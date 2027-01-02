import { planSkills, RaceTarget, goldSummary, trialsSummary } from "./event-skills.js";
import { memoize } from "./reuse.js";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { readEvents, planEvents, eventModel } from "./jp-events.js";
import { getRecord, readManifest } from "../repositories/catalog-reader.js";
import { Constraints, ID, Proposal } from "../types/recommendation.js";
import { resolver, asPick } from "./assemble-build.js";
import { stats, metrics } from "../types/finish.js";

const revision = "c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956";
// Multipliers on the upstream policy's stage-specific marginal weights.
export const policies = {
  default: [1, 1, 1, 1, 1, 1, 1],
  sprint: [1.22, 0.42, 1.28, 1.15, 1.05, 1, 1],
  mile: [1.18, 0.65, 1.23, 1.08, 1.1, 1, 1],
  medium: [1.1, 1.05, 1.08, 1, 1, 1, 1],
  long: [1.04, 1.6, 1, 0.93, 0.98, 1, 1],
  team_trials: [1, 0.86, 0.96, 0.92, 1.18, 1.38, 1.55],
  rating: [1.1, 1.06, 1.1, 1.12, 1.1, 1.22, 1.08],
};
export const Career = z
  .object({
    server: z.literal("ja"),
    fresh: z
      .boolean()
      .optional()
      .describe(
        "Default false reuses matching results, including across chats. Set true for independent new samples.",
      ),
    objective: z.enum(["default", "sprint", "mile", "medium", "long", "team_trials", "rating"]).optional(),
    race_target: RaceTarget.optional(),
    scenario_id: z.literal("15"),
    trainee_id: ID,
    rarity: z.number().int().min(1).max(5).describe("Trainee stars for this experiment"),
    awakening: z.number().int().min(1).max(5),
    factors: z
      .array(z.object({ stat: z.enum(stats), stars: z.number().int().min(1).max(3) }).strict())
      .max(6)
      .describe("Blue factors only. Supply [] for no factors."),
    runs_per_deck: z
      .number()
      .int()
      .min(10)
      .max(200)
      .optional()
      .describe("Default 30. Maximum 200 total across decks."),
    constraints: Constraints.optional(),
    decks: z
      .array(
        z.object({ label: z.string().trim().min(1).max(80), cards: z.array(Proposal).length(6) }).strict(),
      )
      .min(1)
      .max(3),
  })
  .strict();

const vector = z.array(z.number().int()).length(6);
const counts = z.array(z.number().int().nonnegative());
const sample = z.object({
  events: z.object({
    fixed: z.number().int(),
    uncertain: z.number().int(),
    gains: z.array(z.number().int()).length(9),
    steps: counts.length(6),
    picked: counts.refine((xs) => xs.length % 2 === 0),
    skipped: counts,
    hints: counts,
    purchase: z
      .object({ spent: z.number().int().nonnegative(), skills: counts, points: z.number().nonnegative() })
      .optional(),
    fast_learner: z.boolean().default(false),
    levels: z.array(z.tuple([z.number().int(), z.number().int().min(0).max(5)])).default([]),
    forced: counts.default([]),
  }),
  final: vector,
  training: vector,
  sessions: z.array(z.number().int()).length(5),
  withCard: vector,
  friend: vector,
  failures: z.number(),
  rainbows: z.number(),
  rests: z.number(),
  outings: z.number(),
  races: z.number(),
  hints: z.number(),
});
export type Sample = z.infer<typeof sample>;
const unavailable = "Local career simulator unavailable. Use build.compare_decks for static evidence only.";
let busy = false;

export async function engine(payload: object, background = false): Promise<any> {
  if (busy) throw Error("Career simulator busy. Retry after the current batch finishes.");
  busy = true;
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      const cwd = join(homedir(), ".local", "share", "uma-build-advisor", "career-0.15.0");
      // Keep the JVM for standalone sessions and outing scripts without native parity.
      const native = !("session" in payload) && !("legacy" in payload && payload.legacy);
      const proc = spawn(
        "/usr/bin/flock",
        [
          "-n",
          "-E",
          "75",
          "-F",
          background ? "batch.lock" : "career.lock",
          ...(native
            ? ["./uma-career"]
            : [
                "/usr/bin/java",
                "-XX:ActiveProcessorCount=2",
                "-XX:+UseSerialGC",
                "-XX:TieredStopAtLevel=1",
                "-Xms24m",
                "-Xmx128m",
                "-XX:MaxMetaspaceSize=72m",
                "-XX:ReservedCodeCacheSize=32m",
                "-cp",
                "lib/*",
                "CareerKt",
              ]),
        ],
        {
          cwd,
          env: { LANG: "C.UTF-8" },
          stdio: ["pipe", "pipe", "ignore"],
          timeout: 26000,
          killSignal: "SIGKILL",
        },
      );
      let data = "";
      proc.on("error", () => reject(Error(unavailable)));
      proc.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        data += chunk;
        if (data.length > 2048000) proc.kill("SIGKILL");
      });
      proc.stdin.on("error", () => {}); // Early exit (including lock contention) closes stdin.
      proc.on("close", (code, signal) => {
        if (code === 0) resolve(data);
        else if (code === 75) reject(Error("Career simulator busy. Retry later."));
        else if (signal) reject(Error("Career batch interrupted. Try fewer runs."));
        else reject(Error(unavailable));
      });
      // Strict Kotlin request decoding accepts neither the routing flag nor native metadata.
      const wire =
        native || "session" in payload
          ? payload
          : (() => {
              const { legacy, eventPlan, ...rest } = payload as ReturnType<typeof requestFor>;
              if (!eventPlan) throw Error("Missing JVM event data.");
              return {
                ...rest,
                eventPlan: {
                  supports: eventPlan.supports,
                  fixed: eventPlan.fixed,
                  trainee: eventPlan.trainee,
                  events: eventPlan.events,
                },
              };
            })();
      proc.stdin.end(JSON.stringify(wire) + "\n");
    });
    let decoded;
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw Error(unavailable);
    }
    if (decoded?.error === "unsupported_outing") throw Error("Unsupported native outing script.");
    if (decoded?.error === "outfit")
      throw Error("Unsupported JP outfit, stars or awakening combination in the simulator.");
    if (decoded?.error === "goals") throw Error("Missing career goals in the simulator.");
    if (/^card:\d+$/.test(decoded?.error))
      throw Error("Unsupported JP card or stage in simulator #" + decoded.error.split(":")[1]);
    return decoded;
  } finally {
    busy = false;
  }
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const round = (x: number) => Math.round(x * 10) / 10;
const average = (a: number[]) => round(mean(a));
function distribution(values: number[], base?: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(p * sorted.length) - 1];
  function varianceOfMean(xs: number[]) {
    const m = mean(xs);
    return xs.reduce((sum, n) => sum + (n - m) ** 2, 0) / (xs.length * (xs.length - 1));
  }
  return {
    mean: average(values),
    p10: at(0.1),
    p50: at(0.5),
    p90: at(0.9),
    ...(base
      ? {
          delta: round(mean(values) - mean(base)),
          delta_se: round(Math.sqrt(varianceOfMean(values) + varianceOfMean(base))),
        }
      : {}),
  };
}

function eventSummary(rows: Sample[]) {
  const events = rows.map((r) => r.events);
  const meanOf = (fn: (r: Sample["events"]) => number) => average(events.map(fn));
  const picks = new Map<number, Record<number, number>>();
  const skips = new Map<number, number>();
  const hints = new Map<number, number>();
  for (const r of events) {
    for (let i = 0; i < r.picked.length; i += 2) {
      const id = r.picked[i],
        opt = r.picked[i + 1];
      const counts = picks.get(id) ?? {};
      counts[opt] = (counts[opt] ?? 0) + 1;
      picks.set(id, counts);
    }
    for (const id of r.skipped) skips.set(id, (skips.get(id) ?? 0) + 1);
    for (const id of r.hints) hints.set(id, (hints.get(id) ?? 0) + 1);
  }
  return {
    applied_mean: meanOf((r) => r.picked.length / 2),
    fixed_mean: meanOf((r) => r.fixed),
    conservative_mean: meanOf((r) => r.uncertain),
    skipped_mean: meanOf((r) => r.skipped.length),
    raw_mean_change: Object.fromEntries(
      [...metrics, "energy", "mood", "bond"].map((k, i) => [k, meanOf((r) => r.gains[i])]),
    ),
    option_counts: Object.fromEntries(picks),
    skipped_counts: Object.fromEntries(skips),
    careers_gaining_hint_by_skill_id: Object.fromEntries(hints),
  };
}

export function summarize(rows: Sample[], base: Sample[] | undefined, caps: number[]) {
  const avg = (select: (r: Sample) => number) => average(rows.map(select));
  const display = (x: number, i: number) =>
    i === 5 ? x : Math.min(caps[i], x <= 1200 ? x : 1200 + Math.floor((x - 1200) / 2));
  return {
    estimated_finish: Object.fromEntries(
      metrics.map((name, i) => {
        const project = (row: Sample) => display(row.final[i], i);
        return [
          name,
          {
            ...distribution(rows.map(project), base?.map(project)),
            raw_mean: avg((r) => r.final[i]),
            training_raw_mean: avg((r) => r.training[i]),
            ...(i === 5 ? {} : { at_base_cap: rows.filter((r) => project(r) === caps[i]).length }),
          },
        ];
      }),
    ),
    events: eventSummary(rows),
    mean_actions: {
      training: Object.fromEntries(stats.map((key, i) => [key, avg((r) => r.sessions[i])])),
      failures: avg((r) => r.failures),
      friendship_sessions: avg((r) => r.rainbows),
      hint_sessions: avg((r) => r.hints),
      rests: avg((r) => r.rests),
      outings: avg((r) => r.outings),
      race_turns: avg((r) => r.races),
    },
    attendance: Array.from({ length: 6 }, (_, i) => ({
      training: avg((r) => r.withCard[i]),
      friendship: avg((r) => r.friend[i]),
    })),
  };
}

export type CareerInput = z.infer<typeof Career>;
// A client may still advertise the previous MCP schema. Keep the compatibility
// encoding explicit, strictly validated and identical in cache identity.
export function readRaceTarget<T extends Pick<CareerInput, "constraints" | "race_target">>(input: T): T {
  const prefix = "race_target=";
  const prefs = input.constraints?.preferences ?? [];
  const encoded = prefs.filter((v) => v.startsWith(prefix));
  if (!encoded.length) return input;
  if (encoded.length !== 1 || input.race_target)
    throw Error("Provide exactly one race target, either in race_target or in preferences.");
  const text = encoded[0].slice(prefix.length);
  if (text.length > 16384) throw Error("Encoded race target too long.");
  let target: unknown;
  try {
    target = JSON.parse(text);
  } catch {
    throw Error("Expected a JSON object after race_target=.");
  }
  return {
    ...input,
    race_target: RaceTarget.parse(target),
    constraints: { ...input.constraints, preferences: prefs.filter((v) => !v.startsWith(prefix)) },
  };
}

export async function prepare(
  config: AdvisorConfig,
  input: CareerInput,
  optionalFrom = Infinity,
  trainingOnly = false,
) {
  if (!trainingOnly) input = readRaceTarget(input);
  const scenario = await getRecord(config, input.server, "scenario", input.scenario_id);
  const caps = ["speed", "stamina", "pow", "guts", "wiz"].map(
    (k) => 1200 + scenario?.raw_parameters?.["max_" + k],
  );
  if (!caps.every((c) => Number.isInteger(c) && c >= 1200)) throw Error("Missing JP scenario caps.");
  const api = await resolver(
    config,
    { server: input.server, trainee: { id: input.trainee_id }, constraints: input.constraints },
    input.decks.flatMap((d) => d.cards.map((c) => c.support_id)),
  );
  const seen = new Set<string>();
  const kept: CareerInput["decks"] = [];
  const decks = input.decks.flatMap((d, i) => {
    try {
      const slots = d.cards.map((c) => api.resolve(asPick(c, "simulation")));
      api.validate(slots, d.label);
      const cards = slots.map((s) => {
        if (s.owned === null || s.limit_break == null || s.evaluation.basis !== "JP unlock stage")
          throw Error(
            "Need confirmed ownership and JP unlock stage for #" + s.support_id + " or an explicit rental.",
          );
        return { id: Number(s.support_id), lb: s.limit_break };
      });
      const key = cards
        .map((c) => c.id + "/" + c.lb)
        .sort()
        .join(",");
      if (seen.has(key))
        throw Error("Duplicate simulation deck. Change at least one support or unlock stage.");
      seen.add(key);
      kept.push(d);
      return [cards];
    } catch (e) {
      if (i < optionalFrom) throw e;
      return [];
    }
  });
  const library = trainingOnly ? null : await readEvents(config, await readManifest(config, input.server));
  if (!trainingOnly && !library)
    throw Error(
      "JP event supplement missing or outdated. Rebuild it for the current master before simulating.",
    );
  const basePlan = library
    ? planEvents(
        library,
        input.trainee_id,
        decks.flatMap((d) => d.map((c) => c.id)),
        input.rarity,
      )
    : undefined;
  const eventPlan = basePlan ? await planSkills(config, input, basePlan, caps) : undefined;
  if (eventPlan?.legacy && input.race_target)
    throw Error(
      "One or more Pal/Group cards lack a native JP outing script. These decks require the original JVM without race_target.",
    );
  return { input: { ...input, decks: kept }, decks, caps, eventPlan };
}
export type Prepared = Awaited<ReturnType<typeof prepare>>;
export function requestFor({ input, decks, eventPlan }: Prepared, runs: number) {
  return {
    legacy: eventPlan?.legacy || undefined,
    eventPlan: eventPlan?.payload,
    outfit: Number(input.trainee_id),
    rarity: input.rarity,
    rank: input.awakening,
    factors: input.factors,
    runs,
    decks,
    weights: policies[input.objective ?? "default"],
  };
}
export async function runChunk(plan: Prepared, runs: number, background = false) {
  const decoded = await engine(requestFor(plan, runs), background);
  if (!plan.eventPlan?.legacy && decoded?.model !== eventModel)
    throw Error("Native career engine version mismatch. Install the matching simulator before running careers.");
  const result = z.array(z.array(sample).length(runs)).length(plan.decks.length).safeParse(decoded?.samples);
  if (!result.success) throw Error("Incomplete simulation batch. No estimates available.");
  return result.data;
}
export async function simulateCareer(config: AdvisorConfig, input: CareerInput) {
  const runs = input.runs_per_deck ?? 30;
  if (runs * input.decks.length > 200)
    throw Error("Maximum 200 synchronous careers. Use build.queue_careers for larger batches.");
  const plan = await prepare(config, input);
  return memoize(config, plan, { weights: policies[input.objective ?? "default"] }, async () =>
    report(plan, await runChunk(plan, runs)),
  );
}
export function report({ input, decks, caps, eventPlan }: Prepared, result: Sample[][]) {
  if (!eventPlan) throw Error("Missing career events.");
  const runs = result[0].length;
  const scores = result.map((rows) => trialsSummary(rows, eventPlan));
  const golds = result.map((rows) => goldSummary(rows, eventPlan, input));
  return {
    server: input.server,
    scenario_id: input.scenario_id,
    trainee_id: input.trainee_id,
    rarity: input.rarity,
    awakening: input.awakening,
    factors: input.factors,
    runs_per_deck: runs,
    turns: 78,
    activation_model: eventPlan.activationReport,
    team_trials_model:
      input.objective !== "team_trials"
        ? undefined
        : eventPlan.fixed
          ? "Per runner per race, with automatic estimated activation unless overridden. Finish/bonuses only if supplied. Optimize one final tier per group from available native skills and earned hints, after reserve and discounts. Personal bonus applied once. Team win is separate. Percentiles vary across careers, not individual race results. No race prediction, placement combos, time, margins, streaks, evolutions or penalties. Omitted components score zero."
          : "For expected points supply race_target with distance, surface, and style or a course ID and style. Missing estimates are unknown.",
    event_model: {
      version: eventPlan.legacy ? "jp-gametora-v1-jvm" : eventModel,
      engine: eventPlan.legacy ? "JVM legacy outings" : "Rust",
      outing_scripts: eventPlan.legacy ? undefined : Object.keys(eventPlan.payload.outings ?? {}),
      outing_limits: eventPlan.legacy ? undefined : [
        "First shared training starts the script. Unlock checks assume 5% below 60 bond and 50% thereafter. Repeat training events assume 40%. Group passion and visit order are approximate.",
        ...(eventPlan.payload.outings?.["30257"] ? ["#30257 unlock #16754 has no reviewed reward. Timing only."] : []),
        ...(eventPlan.payload.outings?.["30323"] ? ["#30323 unlock uses the upstream estimate. Partial ending omitted."] : []),
      ],
      race_target: input.race_target,
      static_checks: eventPlan.legacy ? undefined : eventPlan.context,
      source: eventPlan.source,
      revision: eventPlan.revision,
      schedule:
        "Fixed trainee turns 25, 40, 49. Approximate shuffled slots on eligible even turns before 72 outside scenario camps, 85% opportunity assumed. Uncalibrated. Up to six trainee and three common events. No off-deck events.",
      policy: eventPlan.legacy
        ? "Legacy JVM outing scripts and event policy. No target-aware gold estimates."
        : "Prefer clean compatible gold choices and continuing chains. Value usable hints and energy headroom, especially at low energy. Unknown odds use the lowest-scoring listed outcome and lower bounds. Partial options and chance-only effects, cures and negative skill acquisitions excluded.",
      counts:
        "Option counts follow source order. Hint counts are careers with a level gain. Chain completion requires every reward. Event timing, energy tradeoffs, Group passion, outing order and unlock rates are estimates. Scenario-specific side effects outside Shuntaisai, some post-training or ending events, and exact skill-count gates are omitted or approximated.",
    },
    model:
      "umasim ShuntaisaiActionSelector, independent random careers. Objective presets are experimental decision weights, not trained or calibrated scores.",
    objective: input.objective ?? "default",
    policy_multipliers: Object.fromEntries(
      [...metrics, "hint"].map((k, i) => [k, policies[input.objective ?? "default"][i]]),
    ),
    source: "https://github.com/mee1080/umasim/tree/" + revision,
    adapter: "https://github.com/Wayzer107/uma-jp-build-advisor/tree/main/simulator",
    base_caps: Object.fromEntries(stats.map((s, i) => [s, caps[i]])),
    interpretation: [
      "P10/50/90 are nearest-rank percentiles. Delta compares means to the first deck. Delta_se is sampling standard error, excluding model error. Small differences are inconclusive.",
      "Estimated stats halve raw gains above 1200 at finish and use base scenario caps. Per-turn rounding and inherited cap increases excluded. at_base_cap counts runs. Skill points are gross.",
      "Training raw means sum selected training action results only. Attendance counts chosen sessions, including failed attempts. It cannot isolate a card's causal effect.",
      "Event golds count distinct statically eligible hinted groups affordable from gross SP after reserve, cheapest first with prerequisite costs and observed discounts. The Team Trials buyer estimates uncertain conditions and skips ambiguous prices. Dynamic triggers, prior purchases and competition from other skills are excluded.",
      "Pinned community data, automated choices and approximate events. Only supplied blue factors. Purchases modeled only for explicit Team Trials estimates. No full inheritance, race outcomes or win rates.",
    ],
    decks: result.map((rows, i) => {
      const { attendance, ...summary } = summarize(rows, i ? result[0] : undefined, caps);
      return {
        label: input.decks[i].label,
        ...summary,
        team_trials_points: scores[i]
          ? { ...distribution(scores[i]!.values, i ? scores[0]?.values : undefined), ...scores[i]!.detail }
          : undefined,
        event_golds: eventPlan.legacy
          ? undefined
          : { ...golds[i].detail, ...distribution(golds[i].counts, i ? golds[0].counts : undefined) },
        cards: decks[i].map((c, j) => ({
          support_id: String(c.id),
          limit_break: c.lb,
          borrowed: !!input.decks[i].cards[j].borrowed,
          mean_sessions: attendance[j],
          chain: (() => {
            const ids = eventPlan.payload.supports[c.id].chain;
            if (!ids.length) return null;
            return {
              event_ids: ids,
              modeled_steps: ids.filter((id) => eventPlan.payload.events[id]?.length).length,
              mean_applied: average(rows.map((r) => r.events.steps[j])),
              complete_careers: rows.filter((r) => r.events.steps[j] === ids.length).length,
            };
          })(),
        })),
      };
    }),
  };
}
