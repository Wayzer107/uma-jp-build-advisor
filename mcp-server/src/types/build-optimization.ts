import type { BuildRecommendation } from "./recommendation.js";

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const fmt = (n: number) => number.format(n);
const labels: Record<string, string> = {
  cm: "CM win percentage",
  loh: "LoH points",
  rating_p90: "Rating P90",
  rating_p95: "Rating P95",
  inheritance: "Inheritance proxy",
};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
type Section = { title: string; notes: string[]; columns?: string[]; rows?: string[][] };

// Shared presentation for the widget and both offline formats. Only select
// public-facing fields from the worker example, never serialize its payload.
export function optimizationSections(build: BuildRecommendation) {
  const { ssr_screening: s, optimization: o } = build;
  const sections: Section[] = [];
  if (s)
    sections.push({
      title: "SSR screening",
      notes: [
        `${fmt(s.total_ssrs)} SSRs · ${fmt(s.owned_evaluated)} owned copies evaluated · ${fmt(s.rental_evaluated)} rental copies evaluated · ${fmt(s.excluded)} exclusions.`,
        `${s.objective.replaceAll("_", " ")} · Scenario #${s.scenario_id} · ${s.complete ? "Complete catalog scan" : "Partial catalog scan"}.`,
        ...(!o ? ["This scan ranks individual supports. No optimization study is attached."] : []),
        ...s.gaps,
      ],
    });
  if (!o) return sections;
  const metric =
    labels[o.metric] ??
    (o.metric === "mean" && s?.objective === "competitive"
      ? "Mean percentage of rivals beaten"
      : o.metric.replaceAll("_", " "));
  const finalists = [o.winner, o.runner_up];
  sections.unshift({
    title: "Optimization · " + metric,
    notes: [
      `${o.level === "confirmed" ? "Confirmed among the finalists" : "Simulated comparison"} · ${o.budget} budget · Lead ${fmt(o.delta)} (SE ${fmt(o.se)}).`,
      o.delta > 2.58 * o.se && o.delta > 0
        ? "The lead exceeds 2.58 estimated standard errors. Model error remains."
        : "Sampling uncertainty leaves the ranking unsettled.",
    ],
    columns: ["Finalist", "Estimate", "SE", "Sample"],
    rows: finalists.map((v, i) => [
      i ? "Runner-up" : "Winner",
      fmt(v.estimate),
      fmt(v.se),
      fmt(v.n) + " careers",
    ]),
  });
  sections.push({
    title: "Deck comparison",
    notes: finalists.flatMap((v, i) => {
      const counts = new Map<string, number>();
      for (const type of v.shape.split("/")) counts.set(type, 1 + (counts.get(type) ?? 0));
      const rental = v.cards.find((c) => c.endsWith("R"));
      return [
        `${i ? "Runner-up" : "Winner"} · ${[...counts].map(([k, n]) => n + " " + k).join(" · ")}`,
        `${rental ? "Rental #" + rental.slice(0, -1) : "No rental"} · ${v.cards
          .filter((c) => c.endsWith("O"))
          .map((c) => "#" + c.slice(0, -1))
          .join(", ")}`,
        `${v.reason} · Mean ${fmt(v.mean)} · Mean SP spent ${fmt(v.spent)} of ${fmt(v.gross_sp)}.`,
      ];
    }),
  });
  const metrics = [...new Set(finalists.flatMap((v) => Object.keys(v.details)))].filter(
    (k) => !["spent", "score"].includes(k),
  );
  if (metrics.length)
    sections.push({
      title: "Modeled averages",
      notes: [],
      columns: ["Measure", "Winner", "Runner-up"],
      rows: metrics.map((key) => [
        key.replaceAll("_", " "),
        ...finalists.map((v) => {
          const n = v.details[key];
          return n == null
            ? "—"
            : ["win_chance", "stamina_failure"].includes(key)
              ? fmt(100 * n) + "%"
              : fmt(n);
        }),
      ]),
    });
  const c = o.corpus;
  if (c)
    sections.push({
      title: c.active ? "Training calibration" : "Training calibration unavailable",
      notes: [
        c.scope,
        ...(c.active
          ? [
              fmt(c.careers) +
                " simulated careers across " +
                fmt(c.decks) +
                " distinct decks, " +
                fmt(c.characters) +
                " characters and " +
                fmt(c.cards) +
                " supports.",
              fmt(c.training_decks) +
                " training decks and " +
                fmt(c.validation_decks) +
                " validation decks with separate characters and cards in different combinations.",
              "Root mean square error for mean finish values. The baseline uses support types, limit breaks and training policy. Model " +
                c.revision.slice(0, 12) +
                ".",
            ]
          : []),
      ],
      ...(c.active
        ? {
            columns: ["Measure", "Model error", "Baseline error"],
            rows: c.errors.map((r) => [r.metric.replaceAll("_", " "), fmt(r.rmse), fmt(r.baseline_rmse)]),
          }
        : {}),
    });
  const calibration = o.calibration;
  sections.push({
    title: "Search stages",
    notes: [
      "Analytical candidates by pass · " + o.analytical.map(fmt).join(" → ") + ". Counts can overlap.",
      fmt(o.unsupported) + " candidates lacked simulation support.",
      calibration
        ? `Local objective fit used ${fmt(calibration.training_decks)} observations across ${fmt(calibration.distinct_decks ?? calibration.training_decks)} decks. Held-out RMSE ${fmt(calibration.rmse)} on ${fmt(calibration.held_out)} observations.`
        : "No held-out calibration estimate available.",
    ],
    columns: ["Stage", "Decks", "Careers per deck"],
    rows: o.stages.map((v, i) => [String(i + 1), fmt(v.decks), fmt(v.runs)]),
  });
  const family = o.family;
  if (family) {
    const ids = (items: unknown) =>
      list(items)
        .filter((v) => typeof v === "number" || typeof v === "string")
        .map((v) => "#" + v)
        .join(", ") || "—";
    const blue = list(family.factors)
      .map(record)
      .flatMap((f) =>
        typeof f.stat === "string" && typeof f.stars === "number" ? [f.stat + " " + f.stars + "★"] : [],
      );
    const red = Object.entries(record(family.red_stars)).flatMap(([k, n]) =>
      typeof n === "number" ? ["#" + k + " " + n + "★"] : [],
    );
    sections.push({
      title: "Selected inheritance",
      notes: [
        "Parent outfits · " + ids(family.outfits) + " · Grandparents · " + ids(family.grandparents),
        "Blue factors · " + (blue.join(", ") || "—"),
        "Red factor groups · " + (red.join(", ") || "—"),
        "Starting hints · " +
          ids(family.initial_hints) +
          " · Possible skill factors · " +
          ids(family.skill_ids),
        ...(typeof family.pairs_checked === "number"
          ? [
              fmt(family.pairs_checked) +
                " pairs screened · " +
                String(family.common_wins ?? "—") +
                " shared wins · " +
                String(family.unknown ?? "—") +
                " unresolved factors.",
            ]
          : []),
        ...list(family.limitations).filter((v): v is string => typeof v === "string"),
      ],
    });
  }
  const e = o.example;
  const purchases = list(e?.purchases)
    .map(record)
    .filter((p) => typeof p.id === "number" && typeof p.cost === "number");
  if (purchases.length)
    sections.push({
      title: "Skill pricing",
      notes: ["One winning-deck career. Hints and purchases vary across careers."],
      columns: ["Skill ID", "Paid", "Steps"],
      rows: purchases.map((p) => {
        const steps = list(p.steps)
          .map(record)
          .flatMap((v) => {
            if (typeof v.id !== "number") return [];
            if (v.learned) return ["#" + v.id + " learned"];
            return [
              "#" +
                v.id +
                " · " +
                v.base +
                " base · hint " +
                v.hint +
                " · " +
                v.discount_percent +
                "% off · " +
                v.cost +
                " SP",
            ];
          });
        const evolutions = list(p.evolutions)
          .map(record)
          .flatMap((v) =>
            typeof v.id === "number" && typeof v.status === "string"
              ? ["Evolution #" + v.id + " · " + v.status]
              : [],
          );
        steps.push(...evolutions);
        return [
          "#" + p.id + (typeof p.final_id === "number" && p.id !== p.final_id ? " → #" + p.final_id : ""),
          p.cost + " SP",
          steps.join(", ") || "—",
        ];
      }),
    });
  const unknown = [...list(e?.unknown_skills), ...list(e?.omitted)].filter((v) => typeof v === "number");
  sections.push({
    title: "Limits and provenance",
    notes: [
      ...o.limitations,
      ...list(e?.assumptions).filter((v): v is string => typeof v === "string"),
      ...(unknown.length ? ["Unresolved skills in the example · #" + unknown.join(", #")] : []),
      "Study " +
        o.job_id +
        " · Reuse expires " +
        new Date(o.expires).toLocaleDateString("en-GB", { timeZone: "UTC" }) +
        " UTC.",
    ],
  });
  return sections;
}
