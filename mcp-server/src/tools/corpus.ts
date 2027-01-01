import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { predict } from "../../calibration/basis.mjs";
import { corpusModel, corpusEvidence } from "./corpus-model.js";
import { eventModel } from "./jp-events.js";
import type { Deck } from "./deck-search.js";
import type { Screening } from "./screen.js";
export { corpusModel, corpusEvidence };
const { source, summary, revision, errors } = corpusEvidence;
const cache = new Map<string, { key: string; hash: string }>();
function matches(path: string, hash: string) {
  const f = statSync(path, { throwIfNoEntry: false });
  if (!f) return false;
  const key = [f.dev, f.ino, f.size, f.ctimeMs].join("/");
  if (cache.get(path)?.key !== key)
    cache.set(path, { key, hash: createHash("sha256").update(readFileSync(path)).digest("hex") });
  return cache.get(path)?.hash === hash;
}
function compatibleEngine() {
  const dir = join(homedir(), ".local/share/uma-build-advisor/career-0.15.0");
  return (
    matches(join(dir, "uma-career"), source.binary) &&
    Object.entries(source.sources).every(([name, hash]) => matches(join(dir, "data", name + ".txt"), hash))
  );
}
export function corpusFor(s: Screening, compatible = compatibleEngine) {
  const active =
    s.setup.server === source.server &&
    s.setup.scenario_id === source.scenario &&
    source.master === s.modelSource.master &&
    source.events === s.modelSource.events &&
    source.engine === eventModel &&
    compatible();
  return {
    active,
    revision,
    careers: summary.careers,
    decks: summary.decks,
    characters: summary.characters,
    cards: summary.cards,
    shapes: summary.shapes,
    copies: summary.copies,
    training_decks: summary.counts.fit.decks,
    validation_decks: summary.counts.test.decks,
    errors,
    scope: active
      ? "JP scenario 15 synthetic career means. Shared training features only. Finalists use independent simulations."
      : "Source or simulator mismatch. Only current study measurements are used.",
  };
}
// These estimates describe training, never rating, win probability, or purchased skills.
export function prior(d: Deck, s: Screening) {
  const policy = s.setup.objective === "competitive" ? s.setup.race_target.distance : s.setup.objective;
  return predict(corpusModel, {
    ids: d.map((c) => Number(c.id)),
    lbs: d.map((c) => c.lb!),
    types: d.map((c) => c.type),
    policy,
  });
}
