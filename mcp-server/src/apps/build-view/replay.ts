import type { App } from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import { LineupResult, PresentationResult, type BuildRecommendation } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";
import type { ImagePayload } from "../../types/game-images.js";

export type Result = {
  builds: BuildRecommendation[];
  details: Record<string, CardDetails>;
  initial?: ImagePayload;
};

type Envelope = {
  structuredContent?: unknown;
  content: unknown[];
  _meta?: unknown;
  isError?: boolean;
};

function parseResult(result: Envelope): Result | null {
  let payload = result.structuredContent;
  if (!payload) {
    const text = result.content.find(
      (c): c is { type: "text"; text: string } =>
        !!c && typeof c === "object" && "type" in c && c.type === "text",
    );
    if (text)
      try {
        payload = JSON.parse(text.text)?.structuredContent;
      } catch {
        return null;
      }
  }
  let builds: BuildRecommendation[];
  if (payload && typeof payload === "object" && "builds" in payload) {
    const parsed = LineupResult.safeParse(payload);
    if (!parsed.success) return null;
    builds = parsed.data.builds;
  } else {
    const parsed = PresentationResult.safeParse(payload);
    if (!parsed.success) return null;
    const { additional_builds, variants = [], ...first } = parsed.data;
    const options = variants.filter(v => !("lineup_index" in v));
    const mirrors = variants.filter(v => "lineup_index" in v);
    // A cached single-build schema may preserve the legacy switch buttons
    // while dropping additional_builds. Treat those buttons as trainees.
    const rest = additional_builds ?? mirrors.map(({ lineup_index, label, tradeoff, ...row }) => row);
    builds = [{ ...first, variants: options }, ...rest];
  }
  const meta = result._meta as {
    artwork?: ImagePayload; card_details?: Result["details"]; lineup_ids?: string[];
  } | undefined;
  if (builds.length > 5 || builds.some(b => b.server !== builds[0].server)) return null;
  if (meta?.lineup_ids && (meta.lineup_ids.length !== builds.length ||
    builds.some((b, i) => b.trainee.id !== meta.lineup_ids![i]))) return null;
  return { builds, initial: meta?.artwork, details: meta?.card_details ?? {} };
}

const Reference = z.object({
  server: z.enum(["ja", "global"]), id: z.string().uuid(), count: z.number().int().min(2).max(5),
});
type Ref = z.infer<typeof Reference>;
type Host = {
  widgetState?: { umaLineup?: unknown };
  setWidgetState?: (state: Record<string, unknown>) => void | Promise<void>;
};

// Keep only a replay pointer in the optional per-widget host state.
// Never infer a team from another chat, the last selected outfit or a global cache.
function remember(host: Host | undefined, ref: Ref) {
  if (!host?.setWidgetState || Reference.safeParse(host.widgetState?.umaLineup).data?.id === ref.id) return;
  try {
    void Promise.resolve(host.setWidgetState({ ...host.widgetState, umaLineup: ref })).catch(() => undefined);
  } catch { /* Optional host extension. The receipt and metadata still work. */ }
}

export function viewKey(result: Result) {
  return JSON.stringify(result.builds.map(b => [
    b.server, b.trainee.id, b.scenario, b.target,
    [b, ...(b.variants ?? [])].map(p => p.deck.map(c => [c.support_id, c.owned, c.limit_break, c.effective_level])),
  ]));
}

function sameMember(a: BuildRecommendation, b: BuildRecommendation) {
  return a.server === b.server && a.trainee.id === b.trainee.id;
}

export async function receive(app: App, result: Envelope, previous: Result | null): Promise<Result | null> {
  try {
    if (result.isError) return previous;
    const next = parseResult(result);
    // A widget belongs to one tool call. A late echo of a subset must not
    // replace its complete result, even if the host also dropped the receipt.
    if (previous && (!next || next.builds.length < previous.builds.length)) return previous;
    if (previous && next && next.builds.length === previous.builds.length &&
        next.builds.every((b, i) => sameMember(b, previous.builds[i]) &&
          b.generated_at === previous.builds[i].generated_at) &&
        next.builds.some((b, i) => (b.variants?.length ?? 0) < (previous.builds[i].variants?.length ?? 0)))
      return previous;

    const meta = result._meta as { lineup_ref?: unknown; lineup_ids?: string[] } | undefined;
    const text = result.content.find((c): c is { text: string } =>
      !!c && typeof c === "object" && "text" in c && typeof c.text === "string")?.text ?? "";
    const receipt = /^Widget roster \(([1-5])\):/.exec(text);
    const pointer = receipt && /^Build View (ja|global)\/([a-f0-9-]{36})\/([2-5])$/.exec(text.split("\n", 2)[1] ?? "");
    const host = (window as Window & { openai?: Host }).openai;
    const direct = Reference.safeParse(meta?.lineup_ref).data ?? (pointer && Reference.safeParse({
      server: pointer[1], id: pointer[2], count: Number(pointer[3]),
    }).data);
    const saved = Reference.safeParse(host?.widgetState?.umaLineup).data;
    const ref = direct ?? (receipt?.[1] !== "1" && meta?.lineup_ids?.length !== 1 ? saved : undefined);
    const expected = Math.max(Number(receipt?.[1] ?? 0), meta?.lineup_ids?.length ?? 0, ref?.count ?? 0);
    if (!next || next.builds.length < expected) {
      if (!ref || ref.count !== expected || (next && next.builds[0].server !== ref.server)) return previous;
      const response = await app.callServerTool({
        name: "build.restore_lineup", arguments: { server: ref.server, id: ref.id },
      }, { timeout: 10000 });
      const restored = response.isError ? null : parseResult(response);
      if (!restored || restored.builds.length !== expected || restored.builds[0].server !== ref.server ||
          meta?.lineup_ids?.some((id, i) => restored.builds[i]?.trainee.id !== id) ||
          next?.builds.some(b => !restored.builds.some(old => sameMember(old, b) &&
            b.generated_at === old.generated_at && b.target === old.target))) return previous;
      return restored;
    }
    if (direct && direct.count === next.builds.length) remember(host, direct);
    if (previous && JSON.stringify(previous.builds) === JSON.stringify(next.builds)) {
      // Preserve object identity on repeats so artwork URLs and requests stay live.
      if ((previous.initial || !next.initial) && Object.keys(previous.details).length >= Object.keys(next.details).length)
        return previous;
      return { builds: previous.builds, initial: previous.initial ?? next.initial,
        details: { ...previous.details, ...next.details } };
    }
    return next;
  } catch {
    return previous;
  }
}
