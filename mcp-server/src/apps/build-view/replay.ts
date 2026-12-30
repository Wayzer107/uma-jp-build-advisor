import type { App } from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import { BuildRecommendationSchema, LineupReference, PresentationResult, type BuildRecommendation } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";
import type { ImagePayload } from "../../types/game-images.js";

export type Result = {
  builds: BuildRecommendation[];
  details: Record<string, CardDetails>;
  initial?: ImagePayload;
  markdown?: string;
  reportRef?: { server: "ja" | "global"; report_id: string };
  initialIndex?: number;
  presentationId?: string;
};

type Envelope = {
  structuredContent?: unknown;
  content: unknown[];
  _meta?: unknown;
  isError?: boolean;
};

// Some hosts wrap the original MCP response in a JSON text block. Recover
// the receipt and metadata as well as the cards so a link survives the wrap.
function unwrap(result: Envelope): Envelope {
  if (result.structuredContent || result.isError) return result;
  const text = result.content.find((c): c is { type: "text"; text: string } =>
    !!c && typeof c === "object" && "type" in c && c.type === "text");
  if (typeof text?.text === "string" && text.text.trimStart().startsWith("{")) {
    try {
      const inner = JSON.parse(text.text);
      if (inner?.structuredContent) return {
        structuredContent: inner.structuredContent, isError: inner.isError,
        content: Array.isArray(inner.content) ? inner.content : result.content, _meta: result._meta ?? inner._meta,
      };
    } catch { /* The host may still have the original metadata. */ }
  }
  return result;
}

// App-only restore also returns a one-row group for a saved single build.
const Group = z.object({ builds: z.array(BuildRecommendationSchema).min(1).max(5) }).strict();
function parseResult(result: Envelope): Result | null {
  const payload = result.structuredContent;
  let builds: BuildRecommendation[];
  if (payload && typeof payload === "object" && "builds" in payload) {
    const parsed = Group.safeParse(payload);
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
  if (builds.length > 5 || builds.some(b => b.server !== builds[0].server) ||
      new Set(builds.map(b => b.trainee.id)).size !== builds.length) return null;
  if (meta?.lineup_ids && (meta.lineup_ids.length !== builds.length ||
    builds.some((b, i) => b.trainee.id !== meta.lineup_ids![i]))) return null;
  // Only use an embedded Markdown file from the validated presentation.
  // The text receipt contains draft and restoration controls, not report data.
  let markdown: string | undefined;
  for (const block of result.content) {
    if (!block || typeof block !== "object" || !("type" in block) || block.type !== "resource" || !("resource" in block)) continue;
    const file = block.resource as { mimeType?: unknown; text?: unknown } | null;
    if (typeof file?.mimeType === "string" && /^text\/markdown(?:;|$)/i.test(file.mimeType) &&
        typeof file.text === "string" && file.text.trim()) {
      markdown = file.text;
      break;
    }
  }
  return { builds, initial: meta?.artwork, details: meta?.card_details ?? {}, markdown };
}

type Ref = z.infer<typeof LineupReference>;
type Host = {
  widgetState?: { umaLineup?: unknown; umaEarlierLineup?: unknown; umaReport?: unknown };
  setWidgetState?: (state: Record<string, unknown>) => void | Promise<void>;
};
const ReportRef = z.object({ server: LineupReference.shape.server, report_id: z.string().uuid() });

function sameRef(a: Ref, b: Ref) {
  return a.id === b.id && a.server === b.server && a.count === b.count;
}

function pointers(result: Envelope) {
  const meta = result._meta as {
    lineup_ref?: unknown; previous_lineup?: unknown; lineup_ids?: string[]; report_ref?: unknown;
  } | undefined;
  const text = result.content.find((c): c is { text: string } =>
    !!c && typeof c === "object" && "text" in c && typeof c.text === "string")?.text ?? "";
  const roster = /^Widget roster \(([1-5])\):/.exec(text);
  // Only the fixed receipt header carries controls. A note or report body
  // containing a reference must never join an unrelated group.
  const lines = roster || text.startsWith("Restored this presentation.") ? text.split(/\r?\n/, 3) : [];
  function pointer(value: unknown, prefix: string) {
    const line = lines.find(s => s.startsWith(prefix));
    const parts = line?.slice(prefix.length).split("/");
    const ref = value == null ? undefined : LineupReference.parse(value);
    if (!parts) return ref;
    const fallback = LineupReference.parse({ server: parts[0], id: parts[1], count: Number(parts[2]) });
    if (parts.length !== 3 || (ref && !sameRef(ref, fallback))) throw Error("Inconsistent Build View receipt.");
    return ref ?? fallback;
  }
  const header = text.split(/\n# Umamusume Build Advisor/, 1)[0].slice(0, 2048);
  const match = /\bserver=(ja|global) report_id=([a-f0-9-]{36})\b/.exec(header);
  const report = ReportRef.safeParse(meta?.report_ref ?? (match && { server: match[1], report_id: match[2] })).data;
  return {
    current: pointer(meta?.lineup_ref, "Build View "),
    earlier: pointer(meta?.previous_lineup, "Earlier Build View "),
    expected: Math.max(Number(roster?.[1] ?? 0), meta?.lineup_ids?.length ?? 0),
    ids: meta?.lineup_ids, report, header,
  };
}

// Store references only, scoped to this widget. Never look up a "latest" team.
function remember(host: Host | undefined, ref: Ref, earlier?: Ref, report?: Result["reportRef"]) {
  if (!host?.setWidgetState || (LineupReference.safeParse(host.widgetState?.umaLineup).data?.id === ref.id &&
    LineupReference.safeParse(host.widgetState?.umaEarlierLineup).data?.id === earlier?.id &&
    ReportRef.safeParse(host.widgetState?.umaReport).data?.report_id === report?.report_id)) return;
  try {
    void Promise.resolve(host.setWidgetState({ ...host.widgetState, umaLineup: ref,
      umaEarlierLineup: earlier ?? null, umaReport: report ?? null }))
      .catch(() => undefined);
  } catch { /* Optional host extension. The receipt and metadata still work. */ }
}

export function viewKey(result: Result) {
  return JSON.stringify([result.initialIndex ?? 0, ...result.builds.map(b => [
    b.server, b.trainee.id, b.scenario, b.target,
    [b, ...(b.variants ?? [])].map(p => p.deck.map(c => [c.support_id, c.owned, c.limit_break, c.effective_level])),
  ])]);
}

function sameMember(a: BuildRecommendation, b: BuildRecommendation) {
  return a.server === b.server && a.trainee.id === b.trainee.id;
}

async function restore(app: App, ref: Ref) {
  const response = unwrap(await app.callServerTool({
    name: "build.restore_lineup", arguments: { server: ref.server, id: ref.id },
  }, { timeout: 10000 }));
  const result = response.isError ? null : parseResult(response);
  const { current, earlier, report } = pointers(response);
  if (!result || result.builds.length !== ref.count || result.builds[0].server !== ref.server ||
      (current && !sameRef(current, ref))) throw Error("Incomplete Build View.");
  if (report?.server === ref.server) result.reportRef = report;
  return { result, earlier };
}

const deliveries = new WeakMap<App, symbol>();
export async function receive(app: App, result: Envelope, previous: Result | null): Promise<Result | null> {
  const ticket = Symbol();
  deliveries.set(app, ticket);
  let linked = false;
  try {
    result = unwrap(result);
    if (result.isError) return previous;
    const info = pointers(result);
    const host = (window as Window & { openai?: Host }).openai;
    const saved = LineupReference.safeParse(host?.widgetState?.umaLineup).data;
    const prior = LineupReference.safeParse(host?.widgetState?.umaEarlierLineup).data;
    let next = parseResult(result);
    const direct = info.current;
    // A prior widget pointer can recover a truncated remount, but cannot
    // authorize attaching earlier trainees to a different full presentation.
    const ref = direct ?? (!previous && saved && (!info.expected || info.expected === saved.count) &&
      (!next || next.builds.length <= saved.count) ? saved : undefined);
    const sameWidget = ref && saved && sameRef(ref, saved);
    let earlier = info.earlier ?? (sameWidget ? prior : undefined);
    linked = !!earlier;
    if (ref && ((info.expected && ref.count !== info.expected) || (next && next.builds[0].server !== ref.server)))
      throw Error("Inconsistent Build View.");
    const raw = result.structuredContent as { additional_builds?: unknown; variants?: unknown[] } | undefined;
    const mirrorsOnly = ref && !raw?.additional_builds && Array.isArray(raw?.variants) &&
      raw.variants.some(v => v && typeof v === "object" && "lineup_index" in v);
    if (!next || next.builds.length < (ref?.count ?? info.expected) || (!direct && ref) || mirrorsOnly) {
      if (!ref) return linked ? null : previous;
      const recovered = await restore(app, ref);
      const rows = recovered.result.builds;
      if (info.ids?.some((id, i) => rows[i]?.trainee.id !== id) ||
          next?.builds.some(b => !rows.some(old => sameMember(old, b) &&
            b.generated_at === old.generated_at && b.target === old.target))) {
        // A complete, unrelated, untagged result replaces the old view.
        if (!direct && !info.earlier && next && next.builds.length >= info.expected &&
            !next.builds.some(b => rows.some(old => sameMember(old, b)))) return next;
        throw Error("Restored a different Build View.");
      }
      if (earlier && recovered.earlier && !sameRef(earlier, recovered.earlier))
        throw Error("Conflicting linked groups.");
      earlier ??= recovered.earlier;
      linked = !!earlier;
      next = { ...recovered.result, initial: next?.initial, markdown: next?.markdown };
    }
    if (ref && next.builds.length !== ref.count) throw Error("Roster count mismatch.");
    const report = next.reportRef ?? info.report ?? (sameWidget ? ReportRef.safeParse(host?.widgetState?.umaReport).data : undefined);
    if (report?.server === next.builds[0].server) next.reportRef = report;
    next.presentationId = ref?.id;
    if (earlier) {
      if (!ref || ref.server !== earlier.server || ref.id === earlier.id) throw Error("Invalid linked group.");
      const cached = previous?.presentationId === ref.id && previous.initialIndex === earlier.count &&
        previous.builds.length === earlier.count + ref.count;
      const first = cached
        ? { result: { builds: previous.builds.slice(0, earlier.count), details: previous.details }, earlier: undefined }
        : await restore(app, earlier);
      const builds = [...first.result.builds, ...next.builds];
      if (first.earlier || new Set(builds.map(b => b.trainee.id)).size !== builds.length)
        throw Error("Invalid linked roster.");
      const details = { ...first.result.details, ...next.details };
      next = { ...next, builds, details, initialIndex: earlier.count };
      // The report for the second call must cover both groups. If the host
      // retained only a partial file, regenerate it from the validated rows.
      const ids = builds.map(b => b.trainee.id);
      const file = next.markdown;
      if (file && !ids.every(id => file.includes("· #" + id))) {
        next.markdown = undefined;
        next.reportRef = undefined;
      }
      if (/(?:Markdown report|Build reports) · umamusume-/.test(info.header) &&
          !info.header.includes("-" + ids.join("-") + "-"))
        next.reportRef = undefined;
    }
    if (previous) {
      // Preserve a full team on stale subset echoes. An unrelated standalone
      // result is its own presentation, never an implicit second group.
      if (next.builds.length < previous.builds.length &&
          next.builds.every(b => previous.builds.some(old => sameMember(b, old)))) return previous;
      if (next.builds.length === previous.builds.length &&
          next.builds.every((b, i) => sameMember(b, previous.builds[i]) && b.generated_at === previous.builds[i].generated_at) &&
          next.builds.some((b, i) => (b.variants?.length ?? 0) < (previous.builds[i].variants?.length ?? 0)))
        return previous;
    }
    if (ref && deliveries.get(app) === ticket) remember(host, ref, earlier, next.reportRef);
    if (previous && previous.initialIndex === next.initialIndex &&
        JSON.stringify(previous.builds) === JSON.stringify(next.builds)) {
      if ((!next.markdown || previous.markdown === next.markdown) &&
          (!next.reportRef || previous.reportRef?.report_id === next.reportRef.report_id) &&
          (previous.initial || !next.initial) && Object.keys(previous.details).length >= Object.keys(next.details).length)
        return previous;
      return { ...next, builds: previous.builds, initial: previous.initial ?? next.initial,
        details: { ...previous.details, ...next.details }, markdown: next.markdown ?? previous.markdown,
        reportRef: next.reportRef ?? previous.reportRef };
    }
    return next;
  } catch {
    // An expired or invalid link must not make a new two-group presentation
    // appear complete when only one half is available.
    return linked && !previous?.initialIndex ? null : previous;
  }
}
