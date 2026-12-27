import type { CardDetails } from "../types/card-details.js";
import type { AdvisorConfig } from "../config.js";
import { getRecord, readIndex, readManifest, type CatalogRecord, type SupportFilter } from "../repositories/catalog-reader.js";
import { readProfile } from "../repositories/profile-reader.js";
import type { BuildInput, BuildRecommendation, DeckSlot } from "../types/recommendation.js";
import { validateBorrowedSupport, validateOwnedSupports } from "./ownership-validation.js";

type Pick = BuildInput["deck"][number];
type Copy = { support_id: string; owned: boolean; level?: number | null; limit_break?: number | null };
const localizedLabel = (text: { en?: string; ja?: string }) => text?.en || text?.ja;
const shortName = (name: string) => name.replace(/^\[[^\]]+\]\s*/u, "") || name;

function cardDetails(card: CatalogRecord): CardDetails {
  return {
    rarity: card.rarity_label,
    stats: card.effects.map((effect: any) => ({
      name: localizedLabel(effect.name_text) ?? `Effect ${effect.type_code}`, values: effect.values_by_level,
    })),
    unique: card.unique_effect_rows.map((row: any) =>
      `Lv ${row.level_requirement_raw} · ${localizedLabel(row.description_text) || localizedLabel(row.name_text) || "Unique effect"}`),
    alternatives: [],
  };
}

function resolveSlot(pick: Pick, card: CatalogRecord, copy: Copy | undefined, complete: boolean): DeckSlot {
  const borrowed = pick.owned === false;
  // An absent copy in a complete collection must fail validation. Do not
  // accidentally turn it into a second rental or hide it as unknown.
  const requiresCopy = pick.owned === true || complete || copy?.owned === true;
  const owned = borrowed ? false : requiresCopy ? true : null;
  const links = [...card.hints_and_rewards, ...card.event_skill_links_gametora];
  return {
    support_id: pick.support_id, name: card.name, role: card.support_type || pick.role || "Support",
    gametora_url: card.gametora?.url ?? null, reason: pick.reason, owned,
    borrowed_from: pick.borrowed_from ?? (borrowed ? "Friend support" : null),
    limit_break: pick.limit_break ?? (borrowed ? 4 : copy?.limit_break ?? null),
    effective_level: borrowed ? pick.effective_level ?? null : copy?.level ?? null,
    effects: pick.effects?.length ? pick.effects : card.effects.map((e: any) => localizedLabel(e.name_text)).filter(Boolean),
    skills: pick.skills?.length ? pick.skills : [...new Set<string>(links.map(link => link.skill_name).filter(Boolean))],
  };
}

function validateDeck(deck: DeckSlot[], cards: Map<string, CatalogRecord>, trainee: CatalogRecord) {
  const errors = validateBorrowedSupport({ deck });
  const characters = new Set<number>();
  const seen = new Set<string>();
  for (const { support_id: id } of deck) {
    const card = cards.get(id)!;
    if (seen.has(id)) errors.push(`Duplicate support ID ${id}.`);
    seen.add(id);
    if (card.support_type === "Group" || !card.character_id) continue;
    if (trainee.chara_id === card.character_id) errors.push(`Support ${id} matches the trainee.`);
    if (characters.has(card.character_id)) errors.push(`Support ${id} repeats a support character.`);
    characters.add(card.character_id);
  }
  return errors;
}

function replacements(slot: DeckSlot, deck: DeckSlot[], filters: Record<string, SupportFilter>,
    copies: Map<string, Copy>, trainee: CatalogRecord) {
  const used = new Set(deck.map(s => s.support_id));
  const blocked = new Set([trainee.chara_id]);
  for (const id of used) {
    if (id !== slot.support_id && filters[id]?.type !== "Group") blocked.add(filters[id]?.character_id);
  }
  const original = filters[slot.support_id];
  if (!original) return [];
  const borrowed = slot.owned === false;
  const choices = [];
  for (const [id, card] of Object.entries(filters)) {
    if (used.has(id) || card.type !== original.type || (card.type !== "Group" && blocked.has(card.character_id))) continue;
    const copy = copies.get(id);
    if (!borrowed && !copy?.owned) continue;
    if (borrowed && (card.rarity !== "SSR" || copy?.limit_break === 4)) continue;
    const shared = card.skills.filter(skill => original.skills.includes(skill));
    const lb = borrowed ? 4 : copy?.limit_break ?? null;
    choices.push({ id, card, shared, lb, borrowed });
  }
  // Prefer retained skill access over raw rarity, then compare saved copies.
  const rarity = (s: string) => s === "SSR" ? 3 : s === "SR" ? 2 : 1;
  return choices.sort((a,b) => b.shared.length - a.shared.length || rarity(b.card.rarity) - rarity(a.card.rarity)
    || (b.lb ?? -1) - (a.lb ?? -1) || (b.card.released ?? "").localeCompare(a.card.released ?? "")
    || Number(b.id) - Number(a.id)).slice(0, 3);
}

export async function assembleBuild(config: AdvisorConfig, input: BuildInput) {
  const { server } = input;
  const explicitIds = new Set([...input.deck.map(s => s.support_id),
    ...(input.variants ?? []).flatMap(v => v.changes.map(c => c.support_id))]);
  const cards = new Map<string, CatalogRecord>();
  async function loadCards(ids: Set<string>) {
    await Promise.all([...ids].filter(id => !cards.has(id)).map(async id => {
      const card = await getRecord(config, server, "support_card", id);
      if (card) cards.set(id, card);
    }));
  }
  const [profile, trainee, index, manifest] = await Promise.all([
    readProfile(config, server), getRecord(config, server, "trainee_outfit", input.trainee.id),
    readIndex(config, server, "support_card"), readManifest(config, server), loadCards(explicitIds),
  ]);
  if (manifest.coverage_status === "source_unavailable" || !trainee) throw Error(`Unavailable catalog or trainee outfit ${input.trainee.id}.`);
  for (const id of explicitIds) if (!cards.has(id)) throw Error(`Unknown support ID ${id} on ${server}.`);
  const filters = index.support_filters ?? {};
  const saved = profile.status === "available" ? profile.profile : null;
  const complete = saved?.supports != null && !saved.partial_sections.includes("supports");
  const copies = new Map((saved?.supports as Copy[] ?? []).map(c => [String(c.support_id), c]));
  const resolve = (pick: Pick) => resolveSlot(pick, cards.get(pick.support_id)!, copies.get(pick.support_id), complete);
  const validate = (deck: DeckSlot[]) => [...validateDeck(deck, cards, trainee), ...validateOwnedSupports({ deck }, profile)];
  const deck = input.deck.map(resolve);
  const errors = validate(deck);
  if (errors.length) throw Error(errors.join("\n"));

  const variants: NonNullable<BuildRecommendation["variants"]> = [];
  const signature = (slots: DeckSlot[]) => slots.map(s => s.support_id + (s.owned === false ? "*" : "")).sort().join(",");
  const signatures = new Set([signature(deck)]);
  for (const proposal of input.variants ?? []) {
    const changes = new Map(proposal.changes.map(c => [c.replace_id, c]));
    if (changes.size !== proposal.changes.length || [...changes.keys()].some(id => !deck.some(s => s.support_id === id)))
      throw Error(`${proposal.label}: replace each original support ID at most once.`);
    const changed = deck.map(slot => {
      const change = changes.get(slot.support_id);
      if (!change) return slot;
      return resolve({ support_id: change.support_id, reason: change.reason,
        owned: (change.borrowed ?? (slot.owned === false)) ? false : undefined });
    });
    const issues = validate(changed);
    if (issues.length) throw Error(`${proposal.label}: ${issues.join(" ")}`);
    if (signatures.has(signature(changed))) throw Error(`${proposal.label} repeats an existing build.`);
    signatures.add(signature(changed));
    variants.push({ label: proposal.label, tradeoff: proposal.tradeoff, deck: changed });
  }

  // Older hosts can still send a single deck. Generate comparable, clearly
  // labelled same-type options without claiming that a model researched them.
  const details: Record<string, CardDetails> = {};
  const addOptions = async (slots: DeckSlot[]) => {
    const ranked = slots.map(slot => replacements(slot, slots, filters, copies, trainee));
    await loadCards(new Set(ranked.flat().map(c => c.id)));
    return slots.map((slot, i) => {
      const record = cards.get(slot.support_id)!;
      const facts = cardDetails(record);
      for (const candidate of ranked[i]) {
        const card = cards.get(candidate.id);
        if (!card || card.support_type !== record.support_type) continue;
        const sharedNames = [...card.hints_and_rewards, ...card.event_skill_links_gametora]
          .filter(link => candidate.shared.includes(link.skill_id)).map(link => link.skill_name).filter(Boolean);
        const reason = `${card.rarity_label} ${card.support_type} · ${sharedNames.length
          ? "Also offers " + [...new Set(sharedNames)].slice(0, 3).join(", ") : "Same training type, different skill access"}.`;
        const alternative = resolve({ support_id: candidate.id, reason, owned: candidate.borrowed ? false : true });
        const next = slots.map((s, j) => i === j ? alternative : s);
        if (validate(next).length) continue;
        facts.alternatives.push({ id: candidate.id, name: card.name, lb: candidate.lb, borrowed: candidate.borrowed, shared: candidate.shared.length, reason });
        if (facts.alternatives.length === 2) break;
      }
      return facts;
    });
  }
  const primary = await addOptions(deck);
  const recommendations = deck.map((slot, i) => ({ slot, i, option: primary[i].alternatives[0] }))
    .filter(c => c.option && !["Pal", "Group"].includes(c.slot.role))
    .sort((a,b) => b.option.shared - a.option.shared
      || (b.option.lb ?? -1) - (a.option.lb ?? -1));
  if (!variants.length && input.variants === undefined) {
    for (const borrowed of [false, true]) {
      const candidate = recommendations.find(c => c.option.borrowed === borrowed);
      if (!candidate) continue;
      const { slot, i, option } = candidate;
      const replacement = resolve({ support_id: option.id, reason: option.reason, owned: !borrowed });
      variants.push({
        label: borrowed ? "Different borrow" : `Alternate ${slot.role}`,
        tradeoff: `Catalog option · Replace ${shortName(slot.name)} with ${shortName(option.name)}. ${option.reason} Check the changed hints and bonuses against your goal.`,
        deck: deck.map((s, j) => i === j ? replacement : s),
      });
    }
  }
  // Alternatives must fit the particular deck, including its other five characters.
  for (const [i, slot] of deck.entries()) details[slot.support_id] = primary[i];
  await Promise.all(variants.map(async (variant, v) => {
    const facts = await addOptions(variant.deck);
    variant.deck.forEach((slot, i) => { details[`${v+1}:${slot.support_id}`] = facts[i]; });
  }));
  const recommendation: BuildRecommendation = {
    ...input, generated_at: input.generated_at ?? new Date().toISOString(),
    trainee: { ...input.trainee, name: trainee.name, gametora_url: trainee.gametora?.url ?? null },
    alternatives: input.alternatives ?? [], deck, variants,
  };
  return { recommendation, details };
}
