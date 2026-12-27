import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { AdvisorConfig } from "../config.js";
import { getRecord } from "../repositories/catalog-reader.js";
import { Constraints, ID, Proposal } from "../types/recommendation.js";
import { resolver, asPick } from "./assemble-build.js";

const stats = ["speed", "stamina", "power", "guts", "wit"] as const;
const metrics = [...stats, "skill_points"];
const revision = "c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956";
export const Career = z
  .object({
    server: z.literal("ja"),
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
      .array(z.object({ label: z.string().trim().min(1).max(80), cards: z.array(Proposal).length(6) }).strict())
      .min(1)
      .max(3),
  })
  .strict();

const vector = z.array(z.number().int()).length(6);
const sample = z.object({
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
type Sample = z.infer<typeof sample>;
const unavailable = "Local career simulator unavailable. Use build.compare_decks for static evidence only.";
let busy = false;

async function execute(payload: object, count: number, runs: number) {
  if (busy) throw Error("Career simulator busy. Retry after the current batch finishes.");
  busy = true;
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      const cwd = join(homedir(), ".local", "share", "uma-build-advisor", "career-0.7.0");
      // One small, short-lived JVM. The fixed lock covers separate MCP sessions on the Pi.
      const proc = spawn(
        "/usr/bin/flock",
        [
          "-n",
          "-E",
          "75",
          "-F",
          "career.lock",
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
        if (data.length > 512000) proc.kill("SIGKILL");
      });
      proc.stdin.on("error", () => {}); // Early exit (including lock contention) closes stdin.
      proc.on("close", (code, signal) => {
        if (code === 0) resolve(data);
        else if (code === 75) reject(Error("Career simulator busy. Retry later."));
        else if (signal) reject(Error("Career batch interrupted. Try fewer runs."));
        else reject(Error(unavailable));
      });
      proc.stdin.end(JSON.stringify(payload) + "\n");
    });
    let decoded;
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw Error(unavailable);
    }
    if (decoded?.error === "outfit")
      throw Error("Unsupported JP outfit, stars or awakening combination in the simulator.");
    if (decoded?.error === "goals") throw Error("Missing career goals in the simulator.");
    if (/^card:\d+$/.test(decoded?.error))
      throw Error("Unsupported JP card or stage in simulator #" + decoded.error.split(":")[1]);
    const result = z.array(z.array(sample).length(runs)).length(count).safeParse(decoded?.samples);
    if (!result.success) throw Error("Incomplete simulation batch. No estimates available.");
    return result.data;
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

function summarize(rows: Sample[], base: Sample[] | undefined, caps: number[]) {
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

export async function simulateCareer(config: AdvisorConfig, input: z.infer<typeof Career>) {
  const runs = input.runs_per_deck ?? 30;
  if (runs * input.decks.length > 200) throw Error("Maximum 200 careers per batch. Reduce runs_per_deck.");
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
  const decks = input.decks.map((d) => {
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
    if (seen.has(key)) throw Error("Duplicate simulation deck. Change at least one support or unlock stage.");
    seen.add(key);
    return cards;
  });
  const result = await execute(
    {
      outfit: Number(input.trainee_id),
      rarity: input.rarity,
      rank: input.awakening,
      factors: input.factors,
      runs,
      decks,
    },
    decks.length,
    runs,
  );
  return {
    server: input.server,
    scenario_id: input.scenario_id,
    trainee_id: input.trainee_id,
    rarity: input.rarity,
    awakening: input.awakening,
    factors: input.factors,
    runs_per_deck: runs,
    turns: 78,
    model: "umasim ShuntaisaiActionSelector default policy, independent random careers",
    source: "https://github.com/mee1080/umasim/tree/" + revision,
    adapter: "https://github.com/Wayzer107/uma-jp-build-advisor/tree/main/simulator",
    base_caps: Object.fromEntries(stats.map((s, i) => [s, caps[i]])),
    interpretation: [
      "P10/50/90 are nearest-rank percentiles. Delta compares means to the first deck. Delta_se is sampling standard error, excluding model error. Small differences are inconclusive.",
      "Estimated stats halve raw gains above 1200 at finish and use base scenario caps. Per-turn rounding and inherited cap increases excluded. at_base_cap counts runs. Skill points are gross.",
      "Training raw means sum selected training action results only. Attendance counts chosen sessions, including failed attempts. It cannot isolate a card's causal effect.",
      "Pinned community data, automated choices and approximate events. Only supplied blue factors. No skill purchasing, full inheritance, race outcomes or win rates.",
    ],
    decks: result.map((rows, i) => {
      const { attendance, ...summary } = summarize(rows, i ? result[0] : undefined, caps);
      return {
        label: input.decks[i].label,
        ...summary,
        cards: decks[i].map((c, j) => ({
          support_id: String(c.id),
          limit_break: c.lb,
          borrowed: !!input.decks[i].cards[j].borrowed,
          mean_sessions: attendance[j],
        })),
      };
    }),
  };
}
