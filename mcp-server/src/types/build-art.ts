import type { BuildRecommendation } from "./recommendation.js";
import type { ImageRequest } from "./game-images.js";

export function trainingIcon(role: string) {
  const match = role.match(/speed|stamina|power|guts|wit|wisdom|intelligence/i);
  if (!match) return;
  return (
    ({ speed: "101", stamina: "102", power: "103", guts: "105" } as Record<string, string>)[
      match[0].toLowerCase()
    ] ?? "106"
  );
}

export function imageKey({ server, kind, catalog_id, variant }: ImageRequest) {
  return [server, kind, catalog_id, variant].join(":");
}

// One ordered request list for initial server hydration and app-side continuation.
// Always cover visible trainees and decks before hidden variants and comparisons.
export function buildArt(builds: BuildRecommendation[]): ImageRequest[] {
  const requests = new Map<string, ImageRequest>();
  const server = builds[0].server;
  function add(kind: ImageRequest["kind"], catalog_id: string, variant: ImageRequest["variant"]) {
    const request = { server, kind, catalog_id, variant };
    requests.set(imageKey(request), request);
  }
  const size = builds.length > 1 ? "preview" : "portrait";
  const primary = builds.flatMap((b) => b.deck);
  const variants = builds.flatMap((b) => b.variants?.flatMap((v) => v.deck) ?? []);
  for (const b of builds) add("trainee", b.trainee.id, size);
  for (const card of primary) add("support_card", card.support_id, size);
  for (const card of [...primary, ...variants]) {
    const icon = trainingIcon(card.role);
    if (icon) add("training_type", icon, "icon");
  }
  for (const card of variants) add("support_card", card.support_id, size);
  for (const card of [...primary, ...variants])
    for (const other of card.comparisons ?? []) add("support_card", other.support_id, size);
  return [...requests.values()];
}
