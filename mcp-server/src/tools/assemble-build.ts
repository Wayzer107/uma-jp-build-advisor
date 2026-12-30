import type { CardDetails } from "../types/card-details.js";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readManifest, type CatalogRecord, type Server } from "../repositories/catalog-reader.js";
import { readProfile } from "../repositories/profile-reader.js";
import type {
  BuildInput,
  BuildRecommendation,
  DeckSlot,
  PickInput,
  Plan,
  Proposal,
} from "../types/recommendation.js";
import { validateOwnedSupports } from "./ownership-validation.js";
import { deckMetrics, effectName, evaluate, regularAt, readEvidence, type Copy } from "./evidence.js";

type Rules = BuildInput["constraints"];
type Request = { server: Server; trainee: { id: string }; constraints?: Rules };

export async function resolver(config: AdvisorConfig, request: Request, ids: string[]) {
  const { server, constraints: rules } = request;
  const [profile, trainee, manifest] = await Promise.all([
    readProfile(config, server),
    getRecord(config, server, "trainee_outfit", request.trainee.id),
    readManifest(config, server),
  ]);
  if (manifest.coverage_status === "source_unavailable" || !trainee)
    throw Error("Unavailable " + server + " catalog or trainee outfit " + request.trainee.id);
  const index = await readEvidence(config, manifest);
  const records = new Map<string, CatalogRecord>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 12)
    await Promise.all(
      unique.slice(i, i + 12).map(async (id) => {
        const card = await getRecord(config, server, "support_card", id);
        if (!card) throw Error("Unknown support ID " + id + " on " + server + ". Check the exact release.");
        records.set(id, card);
      }),
    );
  const saved = profile.status === "available" ? profile.profile : null;
  const complete = saved?.supports != null && !saved.partial_sections.includes("supports");
  const copies = new Map(((saved?.supports as Copy[]) ?? []).map((c) => [String(c.support_id), c]));
  const details: Record<string, CardDetails> = {};

  function resolve(pick: PickInput): DeckSlot {
    const id = pick.support_id,
      card = records.get(id)!,
      copy = copies.get(id);
    const rental = pick.owned === false;
    // A known absence must fail validation instead of silently turning into a rental.
    const requiresCopy = copy?.owned != null || complete || pick.owned === true;
    const owned = rental ? false : requiresCopy ? true : null;
    const lb = rental ? (pick.limit_break ?? 4) : (copy?.limit_break ?? null);
    if (!rental && pick.limit_break != null && pick.limit_break !== lb)
      throw Error("Support " + id + ": saved LB is " + (lb ?? "unknown") + ". Omit owned limit_break.");
    if (server === "ja" && pick.effective_level != null)
      throw Error("JP uses unlock stages. Omit effective_level and use limit_break for rentals.");
    if (!rental && pick.effective_level != null && copy?.level != null && pick.effective_level !== copy.level)
      throw Error("Support " + id + ": use saved level " + copy.level + ".");
    const evaluation = evaluate(
      server,
      card,
      index?.caps[card.rarity],
      copy,
      complete,
      rental ? { lb: lb!, level: pick.effective_level } : undefined,
    );
    details[id] = {
      rarity: evaluation.rarity,
      unique: evaluation.unique,
      stats: (card.effects ?? []).map((e: any) => ({
        name: effectName(e),
        values:
          server === "ja"
            ? Object.fromEntries(
                (index?.caps[card.rarity] ?? []).map((key, i) => [
                  i,
                  regularAt(e.values_by_level, key).value ?? "?",
                ]),
              )
            : e.values_by_level,
      })),
    };
    return {
      support_id: id,
      name: card.name,
      role: card.support_type || "Support",
      gametora_url: card.gametora?.url ?? null,
      borrowed_from: pick.borrowed_from ?? null,
      reason: pick.reason,
      owned,
      limit_break: lb,
      effective_level: server === "ja" ? null : rental ? (pick.effective_level ?? null) : (copy?.level ?? null),
      evaluation,
      effects: Object.entries(evaluation.bonuses).map(
        ([name, n]) => name + " " + (evaluation.estimated.includes(name) ? "~" : "") + (n ?? "?"),
      ),
      skills: [
        evaluation.hints.length && "Hints: " + evaluation.hints.join(", "),
        evaluation.event_leads.length && "Unverified event leads: " + evaluation.event_leads.join(", "),
      ].filter(Boolean) as string[],
    };
  }
  function validate(deck: DeckSlot[], context: string) {
    const errors = validateOwnedSupports({ deck }, profile);
    const ids = new Set(deck.map((s) => s.support_id));
    if (ids.size !== 6) errors.push("Supply six distinct support IDs.");
    const rentals = deck.filter((s) => s.owned === false);
    if (rules?.rental_count === 0 && !rules.exception_reason)
      errors.push("Zero rentals requires an explicit exception_reason.");
    if (rentals.length !== (rules?.rental_count ?? 1))
      errors.push("Expected " + (rules?.rental_count ?? 1) + " rental(s). Mark each rental owned:false.");
    if (rules?.rental_id && rentals[0]?.support_id !== rules.rental_id)
      errors.push("Required rental #" + rules.rental_id);
    for (const id of rules?.fixed_ids ?? []) if (!ids.has(id)) errors.push("Missing fixed #" + id);
    const seen = new Set<number>();
    for (const id of ids) {
      if (rules?.excluded_ids?.includes(id)) errors.push("Excluded #" + id);
      const card = records.get(id)!;
      const characters =
        card.support_type === "Group"
          ? (card.group_members ?? []).map((m: any) => m.character_id)
          : [card.character_id];
      for (const char of new Set<number>(characters)) {
        if (!char) continue;
        if (char === trainee!.chara_id) errors.push("Support #" + id + " conflicts with trainee.");
        if (seen.has(char)) errors.push("Support #" + id + " repeats character " + char + ".");
        seen.add(char);
      }
    }
    if (errors.length) throw Error(context + ": " + errors.join(" "));
  }
  return { resolve, validate, details, trainee };
}

export function asPick(change: Proposal, reason: string, original?: PickInput): PickInput {
  const borrowed = change.borrowed ?? original?.owned === false;
  const same = borrowed && original?.owned === false && original.support_id === change.support_id;
  if (!borrowed && change.effective_level != null)
    throw Error("Proposed levels apply only to rentals. Check #" + change.support_id);
  return {
    support_id: change.support_id,
    reason,
    owned: borrowed ? false : undefined,
    limit_break: change.limit_break ?? (same ? original.limit_break : undefined),
    effective_level:
      change.effective_level ?? (same && change.limit_break == null ? original.effective_level : undefined),
    borrowed_from: same ? original.borrowed_from : undefined,
  };
}

export async function assembleBuild(config: AdvisorConfig, input: BuildInput) {
  const {
    simulation: _simulation,
    report_jobs, report_tables, race_target, user_requested_style,
    deck: picks,
    variants = [],
    trainee,
    generated_at,
    server,
    target,
    scenario,
    constraints,
    evidence_checked_at,
    ...guide
  } = input;
  const ids = (p: { support_id: string; comparisons?: Proposal[] }) => [
    p.support_id,
    ...(p.comparisons ?? []).map((c) => c.support_id),
  ];
  const api = await resolver(config, input, [
    ...picks.flatMap(ids),
    ...variants.flatMap((v) => [...v.changes.flatMap(ids), ...(v.reviews ?? []).flatMap(ids)]),
  ]);
  const signatures = new Set<string>();
  function plan(label: string, list: PickInput[], guidance: typeof guide): Plan {
    const deck = list.map(api.resolve);
    api.validate(deck, label);
    const key = deck
      .map((s) => [s.support_id, s.owned === false, s.limit_break, s.effective_level].join("/"))
      .sort()
      .join(",");
    if (signatures.has(key)) throw Error(label + " repeats a deck. Omit duplicate variants.");
    signatures.add(key);
    for (const [i, p] of list.entries()) {
      if (!p.comparisons?.length) continue;
      deck[i].comparisons = p.comparisons.map((c) => {
        const card = api.resolve(asPick(c, c.reason, p));
        if (c.verdict === "rejected" && card.owned === true && card.evaluation.own_copy !== true)
          card.owned = null;
        if (c.verdict !== "rejected") {
          if (
            c.support_id === p.support_id &&
            card.limit_break === deck[i].limit_break &&
            card.effective_level === deck[i].effective_level
          )
            throw Error("Unchanged substitution #" + c.support_id);
          api.validate(
            deck.map((s, j) => (i === j ? card : s)),
            label + " swap #" + p.support_id + " to #" + c.support_id,
          );
        }
        return { ...c, card };
      });
    }
    return { ...guidance, alternatives: guidance.alternatives ?? [], deck, metrics: deckMetrics(deck) };
  }
  const main = plan("Primary", picks, guide);
  const recommendation: BuildRecommendation = {
    server,
    target,
    scenario,
    constraints,
    evidence_checked_at,
    generated_at: generated_at ?? new Date().toISOString(),
    trainee: { ...trainee, name: api.trainee.name, gametora_url: api.trainee.gametora?.url ?? null },
    ...(race_target ? { race_target } : {}),
    ...(user_requested_style ? { user_requested_style } : {}),
    ...(report_jobs ? { report_jobs } : {}),
    ...(report_tables ? { report_tables } : {}),
    ...main,
    variants: variants.map(({ label, tradeoff, changes, simulation: _simulation, reviews = [], ...overrides }) => {
      const edits = new Map(changes.map((c) => [c.replace_id, c]));
      if (edits.size !== changes.length || changes.some((c) => !picks.some((p) => p.support_id === c.replace_id)))
        throw Error(label + ": replace each original ID at most once.");
      const next = picks.map(({ comparisons, ...p }) => {
        const edit = edits.get(p.support_id);
        return edit ? asPick(edit, edit.reason, p) : p;
      });
      if (new Set(reviews.map((r) => r.support_id)).size !== reviews.length)
        throw Error(label + ": duplicate review.");
      for (const review of reviews) {
        const pick = next.find((s) => s.support_id === review.support_id);
        if (!pick) throw Error(label + ": review a final ID, not #" + review.support_id);
        Object.assign(pick, review, { reason: review.reason ?? pick.reason });
      }
      return { label, tradeoff, ...plan(label, next, { ...guide, alternatives: [], ...overrides }) };
    }),
  };
  return { recommendation, details: api.details };
}
