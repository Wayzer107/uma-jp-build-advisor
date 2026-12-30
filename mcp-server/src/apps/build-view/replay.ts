import type { App } from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import { applyWireExtras } from "../../types/view-wire.js";
import { BuildRecommendationSchema, LineupReference, Membership, PresentationResult, type BuildRecommendation } from "../../types/recommendation.js";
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
  earlierRef?: Ref;
};

export type Envelope = {
  structuredContent?: unknown;
  content: unknown[];
  _meta?: unknown;
  isError?: boolean;
};

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// A host can put the receipt and metadata outside a nested tool result.
// Prefer the inner result's own fields, retaining the outer delivery's
// missing pieces. pointers() still checks the receipt against membership.
function enclosed(inner: Envelope, meta: unknown, content: unknown[] = []): Envelope {
  return {
    ...inner,
    content: inner.content.length ? inner.content : content,
    _meta: object(meta) ? { ...meta, ...(object(inner._meta) ? inner._meta : {}) } : inner._meta,
  };
}

// Hosts may supply a standard result, a raw structured payload or a wrapped
// MCP result. Only unwrap known envelopes. Never read report text as a command.
export function unwrap(value: unknown, depth = 0): Envelope {
  if (!object(value) || depth > 3) return { content: [] };
  const content = Array.isArray(value.content) ? value.content : [];
  if (value.isError) return { content, isError: true };
  const meta = object(value._meta) ? value._meta : undefined;
  const inner = value.mcp_tool_result ?? meta?.mcp_tool_result ?? value.call_tool_result ?? meta?.call_tool_result;
  if (object(inner) && !value.structuredContent) return enclosed(unwrap(inner, depth + 1), meta, content);
  const wrapped = value.structuredContent;
  if (object(wrapped) && wrapped.structuredContent) return enclosed(unwrap(wrapped, depth + 1), meta, content);
  const payload = wrapped ?? (value.trainee || value.builds ? value : undefined);
  if (!payload) {
    const first = content[0];
    if (object(first) && typeof first.text === "string" && first.text.trimStart().startsWith("{")) {
      try {
        const parsed = unwrap(JSON.parse(first.text), depth + 1);
        if (parsed.structuredContent) return enclosed(parsed, meta);
      } catch { /* A text receipt may still have the original metadata. */ }
    }
  }
  const nested = object(inner) && object(inner._meta) ? inner._meta : undefined;
  return { content, structuredContent: payload, _meta: nested ? { ...meta, ...nested } : meta };
}

export function hostDelivery(update?: unknown): Envelope | undefined {
  // set_globals is a delta. Late metadata and early structured data can arrive
  // separately in either order. pointers() verifies the references agree.
  const globals = { ...hostApi(), ...(object(update) ? update : {}) };
  const meta = globals.toolResponseMetadata;
  const result = unwrap(meta);
  if (result.isError) return result;
  if (result.structuredContent) return enclosed(result, meta);
  if (object(globals.toolOutput)) return enclosed(unwrap(globals.toolOutput), meta);
  if (object(meta) && meta.lineup_ref) return { content: [], _meta: meta };
}

// App-only restore also returns a one-row group for a saved single build.
// Tolerate new optional display fields while retaining deck and identity checks.
const Group = z.object({ builds: z.array(BuildRecommendationSchema.strip()).min(1).max(5) });
const Display = PresentationResult.strip().extend({
  additional_builds: z.array(BuildRecommendationSchema.strip()).min(1).max(4).optional(),
});
function parseResult(result: Envelope): Result | null {
  const payload = result.structuredContent;
  let builds: BuildRecommendation[];
  if (payload && typeof payload === "object" && "builds" in payload) {
    const parsed = Group.safeParse(payload);
    if (!parsed.success) return null;
    builds = parsed.data.builds;
  } else {
    const parsed = Display.safeParse(payload);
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
    view_extras?: unknown; artwork?: ImagePayload; card_details?: Result["details"]; lineup_ids?: string[];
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
  applyWireExtras(builds, meta?.view_extras);
  // pointers() reads the transport copy from the envelope. Keep it out of
  // the parsed plans used for rendering and comparing subsequent deliveries.
  if (builds[0].trainee.lineup) delete builds[0].trainee.lineup.previous_gzip;
  return { builds, initial: meta?.artwork, details: meta?.card_details ?? {}, markdown };
}

type Ref = z.infer<typeof LineupReference>;
type Host = {
  toolResponseMetadata?: unknown;
  toolOutput?: unknown;
  callTool?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  widgetState?: { umaLineup?: unknown; umaEarlierLineup?: unknown; umaReport?: unknown };
  setWidgetState?: (state: Record<string, unknown>) => void | Promise<void>;
};
const hostApi = () => (window as Window & { openai?: Host }).openai;
const ReportRef = z.object({ server: LineupReference.shape.server, report_id: z.string().uuid() });

function sameRef(a: Ref, b: Ref) {
  return a.id === b.id && a.server === b.server && a.count === b.count;
}

function pointers(result: Envelope) {
  const meta = result._meta as {
    lineup_ref?: unknown; previous_lineup?: unknown; lineup_ids?: string[]; report_ref?: unknown;
  } | undefined;
  const payload = result.structuredContent;
  const lead = object(payload) && Array.isArray(payload.builds) ? payload.builds[0] : payload;
  const membership = object(lead) && object(lead.trainee) && lead.trainee.lineup != null
    ? Membership.parse(lead.trainee.lineup) : undefined;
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
  const report = ReportRef.safeParse(meta?.report_ref ?? (match && { server: match[1], report_id: match[2] }) ??
    (membership && { server: membership.current.server, report_id: membership.report_id })).data;
  function verified(ref: Ref | undefined, member?: Ref) {
    if (ref && member && !sameRef(ref, member)) throw Error("Conflicting lineup references.");
    return ref ?? member;
  }
  if (membership?.report_id && report && report.report_id !== membership.report_id)
    throw Error("Conflicting report references.");
  return {
    current: verified(pointer(meta?.lineup_ref, "Build View "), membership?.current),
    earlier: verified(pointer(meta?.previous_lineup, "Earlier Build View "), membership?.earlier),
    packed: membership?.previous_gzip,
    expected: Math.max(Number(roster?.[1] ?? 0), meta?.lineup_ids?.length ?? 0),
    ids: meta?.lineup_ids, report, header,
  };
}

function mirrorsOnly(payload: unknown) {
  return object(payload) && !payload.additional_builds && Array.isArray(payload.variants) &&
    payload.variants.some(v => object(v) && "lineup_index" in v);
}

function completeRows(result: Envelope, ref: Ref) {
  const rows = parseResult(result)?.builds;
  if (rows?.length === ref.count && rows[0].server === ref.server && !mirrorsOnly(result.structuredContent))
    return rows;
}

function losesDecks(before: BuildRecommendation[], after: BuildRecommendation[]) {
  return after.some((b, i) => (b.variants?.length ?? 0) < (before[i].variants?.length ?? 0));
}

// A truncated echo must not cancel an in-flight complete delivery. Only
// combine fragments for the exact same presentation, including on retry.
export function combineDelivery(last: Envelope | null, incoming: Envelope): Envelope {
  if (!last || incoming.isError || last.isError) return incoming;
  try {
    const a = pointers(last), b = pointers(incoming);
    if (!a.current || !b.current || !sameRef(a.current, b.current)) return incoming;
    if ((a.earlier && b.earlier && !sameRef(a.earlier, b.earlier)) ||
        (a.report && b.report && a.report.report_id !== b.report.report_id)) return last;
    if (last.structuredContent && incoming.structuredContent && last.structuredContent !== incoming.structuredContent) {
      const before = completeRows(last, a.current);
      if (before) {
        const after = completeRows(incoming, b.current);
        if (after?.some((row, i) => !sameMember(row, before[i]))) return last;
        if (!after || losesDecks(before, after)) return enclosed(last, incoming._meta, incoming.content);
      }
    }
    return enclosed({ ...incoming, structuredContent: incoming.structuredContent ?? last.structuredContent },
      last._meta, last.content);
  } catch {
    return incoming;
  }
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

function readRestored(response: Envelope, ref: Ref) {
  const result = response.isError ? null : parseResult(response);
  const { current, earlier, report } = pointers(response);
  if (!result || result.builds.length !== ref.count || result.builds[0].server !== ref.server ||
      (current && !sameRef(current, ref))) throw Error("Incomplete Build View.");
  if (report?.server === ref.server) result.reportRef = report;
  return { result, earlier };
}

async function restore(app: App, ref: Ref) {
  const name = "build.restore_lineup", args = { server: ref.server, id: ref.id };
  try {
    return readRestored(unwrap(await app.callServerTool({ name, arguments: args }, { timeout: 10000 })), ref);
  } catch (error) {
    const host = hostApi();
    if (!host?.callTool) throw error;
    let timer: number | undefined;
    try {
      const result = await Promise.race([host.callTool(name, args), new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(error), 10000);
      })]);
      return readRestored(unwrap(result), ref);
    } finally { window.clearTimeout(timer); }
  }
}

const Packed = z.object({
  current: LineupReference, earlier: LineupReference, builds: Group.shape.builds,
  details: z.record(z.string(), z.object({
    rarity: z.string(), unique: z.array(z.string()),
    stats: z.array(z.object({ name: z.string(), values: z.record(z.string(), z.union([z.number(), z.literal("?")])) })),
  })),
});

// The previous group is self-contained in the last widget. Bound both the
// input and the decompressed byte count before parsing an untrusted replay.
async function inlineGroup(packed: unknown, current: Ref, earlier: Ref) {
  if (typeof packed !== "string" || packed.length > 921600) return;
  const bytes = Uint8Array.from(atob(packed), c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "", size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) return;
      raw += decoder.decode(value, { stream: true });
    }
  } finally { void reader.cancel().catch(() => undefined); }
  const data = Packed.parse(JSON.parse(raw + decoder.decode()));
  if (!sameRef(data.current, current) || !sameRef(data.earlier, earlier) ||
      data.builds.length !== earlier.count || data.builds.some(b => b.server !== earlier.server || b.trainee.lineup))
    throw Error("Mismatched inline group.");
  return { result: { builds: data.builds, details: data.details }, earlier: undefined };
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
    const host = hostApi();
    const saved = LineupReference.safeParse(host?.widgetState?.umaLineup).data;
    const prior = LineupReference.safeParse(host?.widgetState?.umaEarlierLineup).data;
    let next = parseResult(result);
    const direct = info.current;
    // A prior widget pointer can recover a truncated remount, but cannot
    // authorize attaching earlier trainees to a different full presentation.
    const ref = direct ?? (!previous && saved && (!info.expected || info.expected === saved.count) &&
      (!next || next.builds.length <= saved.count) ? saved : undefined);
    const sameWidget = ref && saved && sameRef(ref, saved);
    const mounted = ref && previous?.presentationId === ref.id ? previous : undefined;
    let earlier = info.earlier ?? mounted?.earlierRef ?? (sameWidget ? prior : undefined);
    linked = !!earlier;
    if (ref && ((info.expected && ref.count !== info.expected) || (next && next.builds[0].server !== ref.server)))
      throw Error("Inconsistent Build View.");
    if (!next || next.builds.length < (ref?.count ?? info.expected) || (!direct && ref) ||
        (ref && mirrorsOnly(result.structuredContent))) {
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
    const report = next.reportRef ?? info.report ?? mounted?.reportRef ??
      (sameWidget ? ReportRef.safeParse(host?.widgetState?.umaReport).data : undefined);
    // A snapshot is immutable. Matching counts alone cannot authorize a
    // different earlier group, a different report or reordered trainees.
    if (mounted) {
      const rows = mounted.builds.slice(mounted.initialIndex ?? 0);
      if ((earlier ? !mounted.earlierRef || !sameRef(earlier, mounted.earlierRef) : mounted.earlierRef) ||
          (report && mounted.reportRef && report.report_id !== mounted.reportRef.report_id) ||
          rows.length !== next.builds.length || rows.some((row, i) => !sameMember(row, next!.builds[i])))
        return mounted;
    }
    if (report?.server === next.builds[0].server) next.reportRef = report;
    next.presentationId = ref?.id;
    if (earlier) {
      if (!ref || ref.server !== earlier.server || ref.id === earlier.id) throw Error("Invalid linked group.");
      const cached = previous && (
        (previous.presentationId === ref.id && previous.initialIndex === earlier.count &&
          previous.builds.length === earlier.count + ref.count) ||
        (previous.presentationId === earlier.id && !previous.initialIndex &&
          previous.builds.length === earlier.count && previous.builds.every(b => b.server === earlier!.server))
      );
      const packed = object(result._meta) ? result._meta.previous_gzip : undefined;
      const first = cached
        ? { result: { builds: previous.builds.slice(0, earlier.count), details: previous.details }, earlier: undefined }
        : await inlineGroup(info.packed, ref, earlier).catch(() => undefined)
          ?? (packed !== info.packed ? await inlineGroup(packed, ref, earlier).catch(() => undefined) : undefined)
          ?? await restore(app, earlier);
      const builds = [...first.result.builds, ...next.builds];
      if (first.earlier || new Set(builds.map(b => b.trainee.id)).size !== builds.length)
        throw Error("Invalid linked roster.");
      const details = { ...first.result.details, ...next.details };
      next = { ...next, builds, details, initialIndex: earlier.count, earlierRef: earlier };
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
          losesDecks(previous.builds, next.builds))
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
