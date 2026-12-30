import type { BuildRecommendation, Plan } from "../types/recommendation.js";
import { loadConfig } from "../config.js";
import { getRecord } from "../repositories/catalog-reader.js";
import { labels, metrics } from "../types/finish.js";
import type { report } from "./career.js";
import { JobId, status } from "./career-jobs.js";
import { completed } from "./presentation-results.js";

type Batch = ReturnType<typeof report>;
type Deck = Batch["decks"][number];
type Spread = Pick<Deck["estimated_finish"][string], "mean" | "p10" | "p50" | "p90" | "delta" | "delta_se">;
const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const fmt = (n?: number) => n == null ? "—" : numbers.format(n);
const pct = (n?: number) => n == null ? "—" : fmt(100 * n) + "%";
const shortName = (name: string) => name.replace(/^\[[^\]]+\]\s*/u, "") || name;
const yes = (b?: boolean) => b == null ? "—" : b ? "Yes" : "No";
const esc = (x: unknown) => String(x ?? "—").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const note = (s: string) => '<p class="muted">' + esc(s) + '</p>';
const fold = (title: string, html: string) => "<details><summary>" + esc(title) + "</summary>" + html + "</details>";
const counts = (xs?: Record<string, number>) => xs == null ? "unavailable" :
  Object.entries(xs).map(([id, n]) => id + " × " + fmt(n)).join(", ") || "none";

function table(headers: string[], rows: unknown[][], style = "numeric") {
  const cells = (row: unknown[], tag: "th" | "td") =>
    "<tr>" + row.map(x => "<" + tag + ">" + esc(x) + "</" + tag + ">").join("") + "</tr>";
  return '<div class="scroll"><table class="' + style + '"><thead>' + cells(headers, "th") +
    "</thead><tbody>" + rows.map(row => cells(row, "td")).join("") + "</tbody></table></div>";
}

function skills(deck: Deck) {
  const p = deck.team_trials_points, g = deck.event_golds;
  const buys = new Map(p?.purchased.map(s => [s.id, s]));
  let html = "";
  if (g) {
    html += note("Mean eligible groups " + fmt(g.eligible_groups_mean) + " · At least two affordable " +
      pct(g.affordable_at_least_two_fraction) + " · Reserved SP " + fmt(g.reserved_sp) +
      ". Affordability prices eligible groups cheapest first, before competing purchases.");
    html += fold("Event golds · " + g.received.length + " distinct hints",
      note("Earned counts careers gaining this hint. The purchase column includes all access routes.") +
      table(["Skill", "ID", "Earned", "Fit", "Priced", "Prior access", "Bought", "Activation"],
        g.received.map(s => [s.name, s.id, fmt(s.careers), s.fit, yes(s.priced), yes(s.already_available),
          p ? fmt(buys.get(s.id)?.careers ?? 0) : "—", pct(buys.get(s.id)?.activation)])));
  }
  if (p) {
    html += note("Mean spend " + fmt(p.mean_sp_spent) + " SP · Gold " + fmt(p.mean_golds) +
      " · Normal " + fmt(p.mean_normals) + " · New event golds " + fmt(p.mean_event_golds_new) +
      " · Mean Wit roll " + pct(p.mean_wit_roll) + " · " +
      (p.unique_basis ? "Unique #" + p.unique_skill_id + " · " + p.unique_basis + " · " + pct(p.unique_activation)
        : "Intrinsic unique basis unavailable") + " · Personal bonus " + fmt(p.bonus_percent) +
      "% · Team win " + fmt(p.team_win_separate) + " separately, once per team.");
    html += fold("Purchased skills · " + p.purchased.length + " distinct final tiers",
      note("Activation includes the Wit check where applicable and depends on meeting the trigger. " +
        "Mean points average over all careers, including those without the purchase.") +
      table(["Skill", "ID", "Tier", "Bought", "Wit check", "Dynamic gate", "Activation", "Mean points", "Basis"],
        p.purchased.map(s => [s.name, s.id, s.gold ? "Gold" : "Normal", fmt(s.careers), yes(s.wit_check),
          s.count_gate ? ("required_skill_id" in s.count_gate ? "Requires #" + s.count_gate.required_skill_id
            : s.count_gate.phase + " ≥ " + s.count_gate.minimum) : yes(s.dynamic_conditions),
          pct(s.activation), fmt(s.mean_points), s.basis])));
  }
  return html;
}

function deckDetails(deck: Deck, role: string, names: Map<string, string>) {
  const e = deck.events, g = deck.event_golds, p = deck.team_trials_points;
  const spread = (label: string, v: Spread, atCap?: number) => [label, fmt(v.mean), fmt(v.p10),
    fmt(v.p50), fmt(v.p90), fmt(v.delta), fmt(v.delta_se), fmt(atCap)];
  const rows = metrics.map(key => {
    const v = deck.estimated_finish[key];
    return spread(labels[key], v, "at_base_cap" in v ? v.at_base_cap : undefined);
  });
  if (p) rows.unshift(spread("Personal points per race", p));
  if (g) rows.push(spread("Affordable event golds", g));
  let html = table(["Result", "Mean", "P10", "P50", "P90", "Δ", "SE of Δ", "At cap"], rows);
  html += table(["Support", "ID", "Stage", "Copy", "Sessions", "Friendship", "Chain IDs", "Mean steps", "Complete"],
    deck.cards.map((c, i) => {
      const h = c.chain;
      return [(i + 1) + " · " + (names.get(c.support_id) ?? "Support"), c.support_id, "LB" + c.limit_break,
        c.borrowed ? "Rental" : "Owned", fmt(c.mean_sessions?.training), fmt(c.mean_sessions?.friendship),
        h?.event_ids.join(" / "), h && fmt(h.mean_applied) + " / " + h.event_ids.length, fmt(h?.complete_careers)];
    }));
  if (e) {
    html += note("Events per career · Applied " + fmt(e.applied_mean) + " · Conservative " + fmt(e.conservative_mean) +
      " · Skipped " + fmt(e.skipped_mean) + ". Skipped IDs · " + counts(e.skipped_counts) +
      ". Forced incompatible options · " + counts(g?.forced_incompatible_option_counts) + ".");
    html += fold("Event choices and earned hints",
      table(["Event ID", "Option × count"], Object.entries(e.option_counts).map(([id, choices]) => [id, counts(choices)]), "words") +
      table(["Skill ID", "Careers with a hint gain"], Object.entries(e.careers_gaining_hint_by_skill_id).map(([id, n]) => [id, fmt(n)])));
  }
  return fold([deck.label, role, p && fmt(p.mean) + " pts", fmt(deck.estimated_finish.skill_points.mean) + " SP"]
    .filter(Boolean).join(" · "), html + skills(deck));
}

// Read only job IDs attached to this presentation. Never widen a refinement
// confirmation to the search history, or use labels alone as deck identity.
function matches(plan: Plan, deck: Deck, runs: number) {
  const sim = plan.simulation!;
  return sim.runs_per_deck === runs && (!sim.deck_label || sim.deck_label === deck.label) &&
    deck.cards.length === 6 && plan.deck.length === 6 && new Set(plan.deck.map(s => s.support_id)).size === 6 &&
    plan.deck.every(s => deck.cards.some(c => c.support_id === s.support_id &&
      c.limit_break === s.limit_break && c.borrowed === (s.owned === false))) &&
    metrics.every(key => (["mean", "p10", "p50", "p90"] as const).every(k =>
      deck.estimated_finish[key][k] === sim.estimated_finish[key][k]));
}

type Totals = { careers: number; batches: number; decks: number; cards: Set<string> };
async function batchDetails(id: string, build: BuildRecommendation, plans: Plan[], names: Map<string, string>,
  rows: unknown[][], totals: Totals) {
  const saved = await status(JobId.parse({ job_id: id }).job_id);
  if (!("result" in saved) || !("state" in saved) || saved.state !== "completed" ||
      !("job_id" in saved) || saved.job_id !== id || !("updated_utc" in saved)) return "";
  const raw = saved.result;
  const batch: Batch = raw?.confirmation ?? raw;
  if (batch?.server !== build.server || batch.trainee_id !== build.trainee.id || batch.scenario_id !== "15") return "";
  const roles = new Map<Deck, string>();
  for (const plan of plans) {
    const matched = batch.decks.filter(d => matches(plan, d, batch.runs_per_deck));
    if (matched.length !== 1) return "";
    roles.set(matched[0], plan === build ? "Recommended" : "Presented alternative");
  }
  const missing = new Set(batch.decks.flatMap(d => d.cards.map(c => c.support_id)).filter(k => !names.has(k)));
  if (missing.size) {
    const { config } = await loadConfig();
    await Promise.all([...missing].map(async k => {
      const row = await getRecord(config, batch.server, "support_card", k).catch(() => null);
      if (row?.name) names.set(k, shortName(row.name));
    }));
  }
  const model = batch.activation_model, target = batch.event_model?.race_target;
  const setup = [batch.objective, batch.event_model?.engine, target?.distance, target?.surface,
    target?.style, target?.course_id && "Course #" + target.course_id, model?.course_basis].filter(Boolean).join(" · ");
  let html = "<h3>" + (raw.confirmation ? "Confirmation" : "Batch") + " · " +
    esc(fmt(batch.runs_per_deck)) + " careers per deck</h3>" +
    note("Job " + id + " · " + saved.updated_utc + " UTC · " + setup) +
    note("Differences and sampling errors use " + batch.decks[0].label + " as the reference for this batch. " +
      "Chain and hint counts are modeled. Additional comparisons belong to the same batch.");
  if (model?.note) html += note(model.note);
  if (model?.assumptions?.length) html += fold("Estimated conditions · " + model.assumptions.length,
    table(["Skill ID", "Assumptions"], model.assumptions.map(a => [a.id, a.conditions.join(", ")]), "words"));
  if (model?.fallbacks?.length) html += fold("Fallbacks · " + model.fallbacks.length,
    table(["Skill ID", "Conditions at " + pct(model.fallback_probability)], model.fallbacks.map(a =>
      [a.id, a.conditions.join(", ")]), "words"));
  if (model?.gaps?.length) html += fold("Activation gaps · " + model.gaps.length,
    table(["Skill ID", "Coverage", "Unsupported conditions"], model.gaps.map(g =>
      [g.id, g.partial ? "Partial" : "Unresolved", g.unsupported?.join(", ")]), "words"));
  const records = batch.decks.map(d => {
    const strip = d.cards.map(c => {
      if (!/^\d+$/.test(c.support_id)) return "";
      totals.cards.add(c.support_id);
      return '<span class="art support_card-' + c.support_id + (c.borrowed ? ' loan' : '') +
        '" title="' + esc(names.get(c.support_id)) + ' · #' + c.support_id + '"></span>';
    }).join("");
    return deckDetails(d, roles.get(d) ?? "Additional comparison", names)
      .replace("</summary>", '</summary><div class="strip">' + strip + "</div>");
  }).join("");
  totals.batches++;
  totals.decks += batch.decks.length;
  totals.careers += batch.decks.length * batch.runs_per_deck;
  for (const d of batch.decks) {
    const p = d.team_trials_points, sp = d.estimated_finish.skill_points;
    rows.push([d.label, roles.get(d) ?? "Additional comparison", batch.decks[0].label, fmt(p?.mean), fmt(p?.p10),
      fmt(p?.p50), fmt(p?.p90), fmt(p?.delta), fmt(p?.delta_se), fmt(sp.mean), fmt(sp.p10), fmt(p?.mean_sp_spent)]);
  }
  return html + records;
}

export async function reportEvidence(builds: BuildRecommendation[], extras: Record<string, string[]> = {}) {
  const totals: Totals = { careers: 0, batches: 0, decks: 0, cards: new Set() };
  for (const [trainee, ids] of Object.entries(extras)) {
    if (!builds.some(b => b.trainee.id === trainee && b.server === "ja"))
      throw Error("Extra jobs must refer to a JP trainee in this report.");
    if (!Array.isArray(ids) || ids.length > 10 || ids.some(id => !JobId.safeParse({ job_id: id }).success))
      throw Error("Supply up to ten additional job UUIDs per trainee.");
  }
  const names = new Map<string, string>();
  for (const b of builds) for (const p of [b, ...(b.variants ?? [])]) for (const c of p.deck)
    if (b.server === "ja") names.set(c.support_id, shortName(c.name));
  let html = "";
  for (const b of builds) {
    if (b.server !== "ja") continue;
    const plans = [b, ...(b.variants ?? [])];
    const ids = new Set(plans.map(p => p.simulation?.job_id).filter((id): id is string => !!id));
    const extra = [...new Set(extras[b.trainee.id] ?? [])].filter(id => !ids.has(id));
    const primary = b.simulation?.job_id;
    if (extra.length && !primary) throw Error("An extra batch requires a completed primary job for this trainee.");
    if (!ids.size) continue;
    const rows: unknown[][] = [];
    html += '<section id="evidence-' + b.trainee.id + '"><div class="kicker">Career evidence</div><h2>' +
      esc(b.trainee.name) + " · #" + esc(b.trainee.id) + "</h2>";
    const end = html.length;
    for (const id of ids) {
      const refs = plans.filter(p => p.simulation?.job_id === id);
      const detail = await batchDetails(id, b, refs, names, rows, totals).catch(() => "");
      if (!detail && extra.length && id === primary) throw Error("Unable to verify the primary deck for extra comparisons.");
      html += detail || note("A referenced batch could not be verified. Only the displayed summaries are available.");
    }
    if (extra.length && primary) {
      // The same server-side fingerprint includes the full race target, policy,
      // blue factors, model and event revision, including probability overrides.
      const base = await completed(primary);
      for (const id of extra) {
        const job = await completed(id);
        if (job.server !== b.server || job.trainee_id !== b.trainee.id || job.setup_id !== base.setup_id)
          throw Error("Additional jobs must match the primary trainee, training setup, model and race target.");
        const detail = await batchDetails(id, b, [], names, rows, totals);
        if (!detail) throw Error("Unable to verify an additional career batch.");
        html += detail;
      }
    }
    html = html.slice(0, end) + table(["Deck", "Role", "Reference", "Mean pts", "P10", "P50", "P90", "Δ pts", "SE", "Mean SP", "P10 SP", "Spent SP"], rows) +
      html.slice(end) + '<a class="top" href="#runner-' + b.trainee.id + '">↑ Back to the recommended plan</a></section>';
  }
  return { html, ...totals };
}
