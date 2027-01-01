import { optimizationSections } from "./build-optimization.js";
import type { BuildRecommendation, DeckSlot, Plan } from "./recommendation.js";
import type { CardDetails } from "./card-details.js";
import { activationSources, labels, metrics, scoreNotes, type Outcome } from "./finish.js";

type Card = Omit<DeckSlot, "comparisons">;
type Details = Record<string, CardDetails>;
type Rows = (string | number)[][];
const serverName = (b: BuildRecommendation) => b.server === "ja" ? "JP" : "Global";
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const fmt = (n?: number | null) => n == null ? "—" : number.format(n);
const delta = (n: number) => (n > 0 ? "+" : "") + fmt(n);
const ownership = (v: boolean | null) => v == null ? "Ownership unknown" : v ? "Owned" : "Not owned";

// Catalog labels, user preferences and model-authored prose are data. Keep
// them inside their cell or paragraph, even in renderers that enable HTML.
function literal(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]|~]/g, "\\$&").replace(/^([#+=-]+|\d+\.)(?=\s|$)/, "\\$1");
}

function link(name: string, url?: string | null) {
  const title = literal(name);
  if (!url) return title;
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return title;
    return "[" + title + "](<" + u.href.replaceAll("|", "%7C") + ">)";
  } catch { return title; }
}

function table(columns: string[], rows: Rows) {
  const row = (cells: (string | number)[]) => "| " + cells.join(" | ") + " |";
  return [row(columns), row(columns.map(() => "---")), ...rows.map(row)].join("\n");
}

function copy(card: Card, global: boolean) {
  const e = card.evaluation;
  return [
    card.owned === false ? "Rental" + (card.borrowed_from ? " from " + literal(card.borrowed_from) : "")
      : ownership(card.owned ?? (e.own_copy === false ? false : null)),
    "LB" + (card.limit_break ?? "?"),
    global && "Lv " + (e.level ?? "?") + " (" + literal(e.basis) + ")",
    card.owned === false && (e.own_copy ? "saved LB" + (e.saved_lb ?? "?")
      : e.own_copy == null ? "saved copy unknown" : "no owned copy"),
  ].filter(Boolean).join(" · ");
}

function short(card: Card) {
  return "[" + literal(card.name.replace(/^\[[^\]]+\]\s*/u, "") || card.name) +
    " #" + card.support_id + "](#card-" + card.support_id + ")";
}

const sameCopy = (a: Card, b: Card) => a.support_id === b.support_id && a.owned === b.owned &&
  a.limit_break === b.limit_break && a.effective_level === b.effective_level && a.borrowed_from === b.borrowed_from;

function conditionsMatch(a: Outcome, b: Outcome) {
  if (a.setup_id && b.setup_id) return a.setup_id === b.setup_id;
  if (a.setup_id || b.setup_id) return false;
  return a.objective === b.objective && a.engine === b.engine &&
    a.rarity === b.rarity && a.awakening === b.awakening &&
    JSON.stringify(a.factors) === JSON.stringify(b.factors) &&
    JSON.stringify(a.race_target) === JSON.stringify(b.race_target) &&
    a.activation_model?.version === b.activation_model?.version &&
    a.activation_model?.course_basis === b.activation_model?.course_basis;
}

function vsRecommended(s: Outcome, primary?: Outcome) {
  if (!primary) return "";
  if (!conditionsMatch(s, primary)) return "The recorded setups differ. Compare the absolute results separately.";
  const a = s.team_trials_points, b = primary.team_trials_points;
  const sp = s.estimated_finish.skill_points, ref = primary.estimated_finish.skill_points;
  const parts = [a && b && "personal points " + delta(a.mean - b.mean) + " on average and " +
    delta(a.p10 - b.p10) + " at P10", "gross SP " + delta(sp.mean - ref.mean) + " on average and " +
    delta(sp.p10 - ref.p10) + " at P10"].filter(Boolean);
  return "**Compared with Recommended** · " + parts.join(" · ") +
    (s.job_id && primary.job_id && s.job_id !== primary.job_id
      ? ". These are different batches. Their individual baseline errors do not measure this difference." : ".");
}

function outcomes(plan: Plan, primary?: Plan) {
  const s = plan.simulation;
  if (!s) return ["**No simulation** · " + literal(plan.unsimulated_reason ?? "No finish distribution supplied.")];
  const sp = s.estimated_finish.skill_points;
  const baseline = primary?.simulation;
  const ref = baseline && conditionsMatch(s, baseline) ? baseline : undefined;
  const pts = s.team_trials_points;
  const source = [fmt(s.runs_per_deck) + " careers", s.objective?.replaceAll("_", " "), s.engine,
    s.stage, s.deck_label, s.job_id ? "Job " + s.job_id : "Supplied summary"].filter(Boolean).join(" · ");
  const summary: Rows = [];
  if (pts) summary.push(["Personal points / race", fmt(pts.mean), fmt(pts.p10), fmt(pts.p50), fmt(pts.p90)]);
  for (const key of metrics) {
    const d = s.estimated_finish[key];
    summary.push([labels[key], fmt(d.mean), fmt(d.p10), fmt(d.p50), fmt(d.p90)]);
  }
  const lines = [literal(source)];
  const columns = ["Metric", "Mean", "P10", "P50", "P90"];
  if (ref) {
    columns.push("Δ mean vs pick");
    const changes = metrics.map(key => delta(s.estimated_finish[key].mean - ref.estimated_finish[key].mean));
    if (pts) changes.unshift(ref.team_trials_points ? delta(pts.mean - ref.team_trials_points.mean) : "—");
    summary.forEach((row, i) => row.push(changes[i]));
  }
  lines.push(table(columns, summary));
  if (pts) {
    lines.push("The middle 80% of modeled careers scored about **" + fmt(pts.p10) + "–" + fmt(pts.p90) +
      "** personal points per race. A lower-tail career at P10 gives " + fmt(pts.p50 - pts.p10) +
      " fewer points than the median. The P90 upside over the median is " + fmt(pts.p90 - pts.p50) + ".");
  } else if (s.objective === "team_trials") {
    lines.push("No Team Trials point distribution was supplied. Gross SP measures the purchase budget only.");
  }
  lines.push("Plan essential purchases around **" + fmt(sp.p10) + " SP**. The median gives another " +
    fmt(sp.p50 - sp.p10) + " SP. Reprice the remaining skills after checking actual hints and prerequisites.");
  const compare = vsRecommended(s, primary?.simulation);
  if (compare) lines.push(compare);
  lines.push(...scoreNotes(s).map(literal));
  const precision = [pts, sp].flatMap((d, i) => {
    if (d?.delta_se == null || d.delta == null) return [];
    const what = i ? "SP" : "points";
    return [what + (d.delta === 0 || Math.abs(d.delta) <= 2 * d.delta_se
      ? " remain within two SE of the batch reference" : " differ by more than two SE from the batch reference")];
  });
  if (precision.length) lines.push("**Sampling check** · " + precision.join(". ") + ".");
  return lines;
}

function guidance(p: Plan, primary?: Plan) {
  const lines: string[] = [];
  const changed = (key: keyof Plan) => !primary || JSON.stringify(p[key]) !== JSON.stringify(primary[key]);
  function section(key: keyof Plan, title: string, body: string) {
    if (!changed(key)) return;
    if (body || (primary && (primary[key] as unknown[])?.length))
      lines.push("#### " + title, body || "None for this deck.");
  }
  for (const key of ["stat_priorities", "skill_priorities"] as const) {
    section(key, key === "stat_priorities" ? "Training targets" : "Skill priorities",
      p[key].length ? table([key === "stat_priorities" ? "Stat" : "Skill", "Target", "Why"],
        p[key].map(x => [literal(x.name), literal(x.target ?? "—"), literal(x.reason)])) : "");
  }
  for (const [key, title] of [["training", "Training plan"], ["event_choices", "Event choices"],
    ["evolutions", "Evolutions"]] as const)
    section(key, title, (p[key] ?? []).map(x => "- " + literal(x)).join("\n"));
  section("legacy_candidates", "Inheritance", p.legacy_candidates.map(parent => [
    "- **" + link(parent.name, parent.gametora_url) + "**" + (parent.id ? " #" + literal(parent.id) : ""),
    ownership(parent.owned), literal(parent.reason),
    parent.factors.length && "Factors · " + parent.factors.map(literal).join(", "),
    parent.skills.length && "Skills · " + parent.skills.map(literal).join(", "),
  ].filter(Boolean).join(" · ")).join("\n"));
  section("alternatives", "Other options", p.alternatives.map(a =>
    "- **" + literal(a.label) + "** · " + literal(a.changes) + " · " + literal(a.tradeoff)).join("\n"));
  if (changed("confidence")) lines.push("**Confidence · " + p.confidence.level + "** — " + literal(p.confidence.explanation));
  section("assumptions", "Assumptions", p.assumptions.map(a => "- " + literal(a)).join("\n"));
  section("sources", "Sources", p.sources.map(s =>
    "- " + [link(s.title, s.url), s.source_type.replaceAll("_", " "), literal(s.retrieved_at),
      literal(s.context), literal(s.confidence_note)].join(" · ")).join("\n"));
  return lines;
}

function appendix(cards: Map<string, Card[]>, details: Details, global: boolean) {
  const lines = ["## Support reference",
    "Each card is listed once with its evaluated copies. ~ marks an interpolated value. Event leads can be conditional or mutually exclusive. A hint does not guarantee a purchase or activation."];
  for (const [id, copies] of cards) {
    const c = copies[0], e = c.evaluation;
    lines.push("### Card " + id, "**" + link(c.name, c.gametora_url) + "** · " + literal(e.rarity + " " + c.role));
    for (const card of copies) {
      lines.push("**" + copy(card, global) + "** · " +
        (card.effects.map(literal).join(", ") || "No verified regular bonuses."));
    }
    const items = [["Unique effects", e.unique], ["Hints", e.hints], ["Event leads", e.event_leads]] as const;
    for (const [title, list] of items) if (list.length) lines.push("**" + title + "** · " + list.map(literal).join(" · "));
    const stats = details[id]?.stats;
    if (stats?.length) {
      const points = [...new Set(stats.flatMap(x => Object.keys(x.values)))].sort((a, b) => Number(a) - Number(b));
      const rows = stats.map(x => [literal(x.name), ...points.map(k => literal(String(x.values[k] ?? "—")))]);
      lines.push(table(["Regular bonus", ...points.map(k => (global ? "Lv " : "LB") + literal(k))], rows));
    }
  }
  return lines;
}

export function reportFilename(builds: BuildRecommendation[]) {
  const first = builds[0];
  return "umamusume-" + serverName(first).toLowerCase() + "-" + builds.map(b => b.trainee.id).join("-") +
    "-" + first.generated_at.slice(0, 10) + ".md";
}

/** Shared by the server, downloaded file and replayed view. Only pass
 * canonical rows, before adding any compatibility mirrors for old clients. */
export function buildMarkdown(builds: BuildRecommendation[], details: Details = {}) {
  const global = builds[0].server === "global";
  const cards = new Map<string, Card[]>(), sources = new Set<string>();
  const register = (c: Card) => {
    const copies = cards.get(c.support_id) ?? [];
    if (!copies.some(x => sameCopy(x, c))) copies.push(c);
    cards.set(c.support_id, copies);
  };
  const plans = builds.flatMap(b => [b, ...(b.variants ?? [])]);
  const measured = plans.filter(p => p.simulation);
  const scored = measured.some(p => p.simulation?.team_trials_points);
  const lines = ["# Umamusume Build Advisor · " + serverName(builds[0]),
    builds.length + (builds.length === 1 ? " trainee" : " trainees") + " · " +
    plans.length + (plans.length === 1 ? " deck" : " decks") + " · " + measured.length + " simulated",
    table(["Outfit", "Target", "Rental", ...(scored ? ["Mean points", "P10 points"] : []), "Mean SP", "P10 SP"],
      builds.map(b => {
        const c = b.deck.find(c => c.owned === false), s = b.simulation;
        return [literal(b.trainee.name) + " #" + b.trainee.id, literal(b.target), c ? short(c) : "None",
          ...(scored ? [fmt(s?.team_trials_points?.mean), fmt(s?.team_trials_points?.p10)] : []),
          fmt(s?.estimated_finish.skill_points.mean), fmt(s?.estimated_finish.skill_points.p10)];
      }))];
  if (measured.length) lines.push("**Reading the results** · P10 is the lower tenth, P50 the median and P90 the upper tenth. " +
    "These describe variation across trained careers. The standard error (SE) measures sampling uncertainty in a comparison. " +
    "Each stat has its own distribution. The percentiles need not come from the same career. Gross SP is before purchases. Two SE is a rough sampling check and leaves model error out. Regular bonus totals exclude unique effects. A dash means unavailable.");
  if (scored) lines.push("Team Trials points are personal estimates per race. A successful Wit roll still requires the skill’s trigger conditions. " +
    "Keep team win separate and count it at most once for the team. Never add alternative decks together.");
  function extras(b: BuildRecommendation, overview: boolean) {
    for (const t of b.report_tables ?? []) {
      if ((t.placement === "overview") !== overview) continue;
      lines.push("#### " + literal(t.title));
      if (t.note) lines.push(literal(t.note));
      lines.push(table(t.columns.map(literal), t.rows.map(row => row.map(literal))));
    }
  }
  for (const b of builds) extras(b, true);
  for (const [index, build] of builds.entries()) {
    const { trainee, constraints: rules } = build;
    lines.push("## " + (index + 1) + ". " + literal(trainee.name) + " · #" + trainee.id,
      "**" + literal(build.scenario) + "** · " + literal(build.target) +
      (trainee.gametora_url ? " · " + link("Outfit details", trainee.gametora_url) : ""),
      literal(trainee.reason), "Evidence checked " + build.evidence_checked_at + " · Generated " + build.generated_at);
    if (rules) {
      const restrictions = [rules.fixed_ids?.length && "Keep #" + rules.fixed_ids.join(", #"),
        rules.excluded_ids?.length && "Exclude #" + rules.excluded_ids.join(", #"),
        rules.rental_id && "Required rental #" + rules.rental_id,
        rules.rental_count === 0 && "No rental", rules.exception_reason, ...(rules.preferences ?? []).filter(x => !/^(?:simulations|lineup|additional_builds|append_to|report_jobs|report_tables|race_target|user_requested_style)=/.test(x))].filter(Boolean);
      if (restrictions.length) lines.push("**Constraints** · " + literal(restrictions.join(" · ")));
    }
    if (build.evolution_review?.length)
      lines.push("#### Style and outfit evolutions", build.evolution_review.map(s => "- " + literal(s)).join("\n"));
    for (const {title, notes, columns, rows} of optimizationSections(build)) {
      lines.push("#### " + literal(title), ...notes.map(literal));
      if (columns && rows) lines.push(table(columns.map(literal), rows.map(row => row.map(literal))));
    }
    const variants = build.variants ?? [];
    if (variants.length) lines.push("The alternatives below use the recommended plan’s guidance unless a section changes. Each deck has its own results and card comparisons.");
    if (variants.length && build.simulation) {
      const options = [build, ...variants];
      const hasScores = options.some(p => p.simulation?.team_trials_points);
      lines.push(table(["Deck", ...(hasScores ? ["Mean points", "P10", "P50", "P90"] : []), "Mean SP", "P10 SP"],
        options.map(p => {
          const s = p.simulation, pts = s?.team_trials_points, sp = s?.estimated_finish.skill_points;
          const name = "label" in p ? p.label : "Recommended";
          return [literal(name) + (s ? "" : " (untested)"),
            ...(hasScores ? [fmt(pts?.mean), fmt(pts?.p10), fmt(pts?.p50), fmt(pts?.p90)] : []),
            fmt(sp?.mean), fmt(sp?.p10)];
        })));
      const comparable = options.filter(p => p.simulation?.team_trials_points && conditionsMatch(build.simulation!, p.simulation));
      if (build.simulation.team_trials_points && comparable.length > 1) {
        const best = (key: "mean" | "p10") => {
          const value = (p: Plan) => p.simulation!.team_trials_points![key];
          const max = Math.max(...comparable.map(value));
          return comparable.filter(p => value(p) === max).map(p => literal("label" in p ? p.label : "Recommended")).join(" / ");
        };
        lines.push("**Point leaders for this setup** · Highest mean — " + best("mean") +
          ". Highest P10 — " + best("p10") + ". Check sampling error and skill access before switching.");
      }
    }
    for (const p of [build, ...variants]) {
      const primary = "label" in p ? build : undefined;
      if ("label" in p) {
        lines.push("### " + literal(p.label), literal(p.tradeoff));
        const changes = p.deck.flatMap((c, i) => {
          const old = build.deck[i];
          return sameCopy(old, c) ? [] : ["- Slot " + (i + 1) + " · " + short(old) + " (" + copy(old, global) +
            ") → " + short(c) + " (" + copy(c, global) + ")"];
        });
        if (changes.length) lines.push(changes.join("\n"));
      } else lines.push("### Recommended");
      lines.push(...outcomes(p, primary), "#### Support deck",
        table(["Slot", "Card", "Type", "Copy", "Why this slot"], p.deck.map((c, i) =>
          [i + 1, short(c), literal(c.evaluation.rarity + " " + c.role), copy(c, global), literal(c.reason)])));
      const comparisons: string[] = [];
      for (const [i, c] of p.deck.entries()) {
        register(c);
        for (const other of c.comparisons ?? []) {
          register(other.card);
          comparisons.push(["- Slot " + (i + 1) + " · **" + other.verdict + "**", short(other.card),
            copy(other.card, global), literal(other.reason), other.when && literal(other.when),
            ...(other.evidence ?? []).map(literal),
            other.confidence && other.confidence.level + " confidence · " + literal(other.confidence.explanation),
          ].filter(Boolean).join(" · "));
        }
      }
      if (comparisons.length) lines.push("#### Slot comparisons", comparisons.join("\n"));
      const sums = Object.entries(p.metrics.regular_sums).map(([k, v]) => literal(k) + " " + fmt(v));
      if (sums.length) lines.push("**Regular bonuses** · " + sums.join(" · "));
      if (p.metrics.repeated_hints.length) lines.push("**Repeated hints** · " + p.metrics.repeated_hints.map(literal).join(", "));
      lines.push(...guidance(p, primary));
      if (!primary) extras(build, false);
      for (const url of activationSources(p.simulation)) sources.add(url);
    }
  }
  if (sources.size) lines.push("## Activation model sources", [...sources].map(url => "- " + link(url, url)).join("\n"));
  lines.push(...appendix(cards, details, global));
  return lines.join("\n\n") + "\n";
}
