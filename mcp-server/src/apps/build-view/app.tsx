import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

import type { BuildRecommendation as Recommendation, DeckSlot } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";

type ImageRequest = { server: "ja" | "global"; kind: "support_card" | "trainee" | "training_type"; catalog_id: string; variant: "thumbnail" | "card" | "icon" | "portrait" };
type Artwork = { status: string; src?: string; width?: number; height?: number; reason?: string };
type ArtworkPayload = { assets?: Array<{ key?: string; status?: string; mime_type?: string; data_base64?: string; width?: number; height?: number; reason?: string }>; next_offset?: number; has_more?: boolean };
type AppBridge = NonNullable<ReturnType<typeof useApp>["app"]>;
type OpenAiBridge = { callTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> };

const STAT_TYPES = [
  { key: "speed", label: "Speed", trainingTypeId: "101", aliases: ["speed"] },
  { key: "stamina", label: "Stamina", trainingTypeId: "102", aliases: ["stamina"] },
  { key: "power", label: "Power", trainingTypeId: "103", aliases: ["power"] },
  { key: "guts", label: "Guts", trainingTypeId: "105", aliases: ["guts"] },
  { key: "wit", label: "Wit", trainingTypeId: "106", aliases: ["wit", "wisdom", "intelligence"] },
  { key: "pal", label: "Pal", trainingTypeId: null, aliases: ["pal", "friend"] },
  { key: "group", label: "Group", trainingTypeId: null, aliases: ["group"] },
] as const;

function statType(role: string) {
  const normalized = role.trim().toLowerCase();
  return STAT_TYPES.find((item) => item.aliases.some((alias) => normalized === alias || normalized.includes(alias))) || null;
}

function imageKey(request: ImageRequest): string {
  return `${request.server}:${request.kind}:${request.catalog_id}:${request.variant}`;
}

function parseArtwork(result: unknown): ArtworkPayload | null {
  if (!result || typeof result !== "object") return null;
  const envelope = result as { structuredContent?: unknown; content?: { type?: string; text?: string }[] };
  if (envelope.structuredContent && typeof envelope.structuredContent === "object") return envelope.structuredContent as ArtworkPayload;
  const text = envelope.content?.find((item) => item.type === "text")?.text;
  if (!text) return null;
  try { return JSON.parse(text) as ArtworkPayload; } catch { return null; }
}

async function callArtworkTool(app: AppBridge, requests: ImageRequest[], signal: AbortSignal): Promise<ArtworkPayload> {
  if (requests.length > 12) throw new Error("The artwork tool accepts at most twelve images per request.");
  const args = { requests, offset: 0 };
  const valid = (payload: ArtworkPayload | null) => payload?.assets?.length && typeof payload.next_offset === "number" && payload.next_offset > 0 && payload.next_offset <= requests.length && payload.assets.every((asset) => requests.some((request) => imageKey(request) === asset.key) && (asset.status !== "available" || (asset.mime_type === "image/webp" && typeof asset.data_base64 === "string")));
  let standardError: unknown;
  try {
    const result = await app.callServerTool({ name: "build.get_game_images", arguments: args }, { signal, timeout: 15000 });
    const payload = result.isError ? null : parseArtwork(result);
    if (valid(payload)) {
      return payload!;
    }
    standardError = new Error(result.isError ? "The MCP Apps image call failed." : "The MCP Apps image response was incomplete.");
  } catch (error) {
    if (signal.aborted) throw error;
    standardError = error;
  }

  if (signal.aborted) throw standardError instanceof Error ? standardError : new Error("The artwork request was cancelled.");
  const compatibilityBridge = (window as Window & { openai?: OpenAiBridge }).openai;
  if (!compatibilityBridge?.callTool) {
    throw standardError instanceof Error ? standardError : new Error("The host could not call the artwork tool.");
  }

  const result = await new Promise<unknown>((resolve, reject) => {
    const onAbort = () => finish(new Error("The artwork request was cancelled."));
    const timer = window.setTimeout(() => finish(new Error("The artwork request timed out.")), 15000);
    function finish(error?: unknown, value?: unknown) {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error); else resolve(value);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    compatibilityBridge.callTool!("build.get_game_images", args).then((value) => finish(undefined, value), (error) => finish(error));
  });
  if (result && typeof result === "object" && "isError" in result && result.isError === true) {
    throw new Error("The host compatibility image call failed.");
  }
  const payload = parseArtwork(result);
  if (!valid(payload)) {
    throw new Error("The host compatibility image response was incomplete.");
  }
  return payload!;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function ArtworkImage({ artwork, className, label }: { artwork?: Artwork; className: string; label: string }) {
  if (artwork?.status === "available" && artwork.src) {
    return <img className={className} src={artwork.src} width={artwork.width} height={artwork.height} alt={label} loading="lazy" />;
  }
  return <span className={`${className} artwork-placeholder`} role="img" aria-label={`${label}: artwork unavailable`} title="Artwork unavailable on this MCP host"><span aria-hidden="true">✦</span></span>;
}

function TrainingTypeIcon({ server, role, artwork }: { server: "ja" | "global"; role: string; artwork: Record<string, Artwork> }) {
  const type = statType(role);
  if (!type?.trainingTypeId) return null;
  const image = artwork[imageKey({ server, kind: "training_type", catalog_id: type.trainingTypeId, variant: "icon" })];
  if (image?.status !== "available" || !image.src) return null;
  return <span className={`stat-icon ${type.key}`} title={`${type.label} training`}><img src={image.src} alt="" /></span>;
}

function parseRecommendation(result: unknown): Recommendation | null {
  if (!result || typeof result !== "object") return null;
  const envelope = result as { structuredContent?: unknown; content?: { type?: string; text?: string }[] };
  if (envelope.structuredContent && typeof envelope.structuredContent === "object") return envelope.structuredContent as Recommendation;
  const text = envelope.content?.find((item) => item.type === "text")?.text;
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { structuredContent?: Recommendation };
    return parsed.structuredContent || null;
  } catch {
    return null;
  }
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function Ownership({ item }: { item: DeckSlot }) {
  const status = item.owned === false ? "rental" : item.owned ? "owned" : "unknown";
  const label = item.owned === false ? "Borrow" : item.owned ? "Owned" : "Unverified";
  return <span className={`ownership ${status}`}>{label}{item.limit_break !== null ? ` · LB${item.limit_break}` : ""}</span>;
}

function cardName(name: string) {
  return name.replace(/^\[[^\]]+\]\s*/u, "").trim() || name;
}

function ExternalLink({ href, children }: { href?: string | null; children: React.ReactNode }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
  return <a href={href} target="_blank" rel="noreferrer">{children}<span className="external-mark" aria-hidden="true"> ↗</span></a>;
}

function AppView() {
  const [base, setBase] = useState<Recommendation | null>(null);
  const [plan, setPlan] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<string, CardDetails>>({});
  const option = base?.variants?.[plan - 1];
  const recommendation = useMemo(() => base && option ? { ...base, ...option } : base, [base, option]);
  const slot = selected === null ? null : recommendation?.deck[selected];
  const facts = slot ? details[slot.support_id] : null;
  useEffect(() => {
    if (selected !== null) {
      const panel = document.getElementById("card-panel");
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "start" });
    }
  }, [selected]);
  const [initialArtwork, setInitialArtwork] = useState<ArtworkPayload | null>(null);
  const [artwork, setArtwork] = useState<Record<string, Artwork>>({});
  const [artworkMessage, setArtworkMessage] = useState("");
  const [refinement, setRefinement] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [cardMessage, setCardMessage] = useState(false);
  const { app, isConnected, error } = useApp({
    appInfo: { name: "Umamusume Build Advisor", version: "0.9.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const next = parseRecommendation(result);
        if (next?.deck?.length === 6) {
          const meta = (result as { _meta?: { artwork?: ArtworkPayload; card_details?: Record<string, CardDetails> } })._meta;
          setInitialArtwork(meta?.artwork || null);
          setBase(next);
          setPlan(0);
          setSelected(null);
          setDetails(meta?.card_details ?? {});
          setMessage("");
          setRefinement("");
        }
      };
    },
  });

  useEffect(() => {
    if (!app || !base) {
      setArtwork({});
      return;
    }
    const controller = new AbortController();
    const objectUrls: string[] = [];
    const slots = [...base.deck, ...(base.variants ?? []).flatMap(v => v.deck)];
    const ids = [...new Set(slots.flatMap(slot => [slot.support_id,...(slot.comparisons ?? []).map(c=>c.support_id)]))];
    const trainingTypeIds = [...new Set(slots
      .map((slot) => statType(slot.role)?.trainingTypeId)
      .filter((id): id is Exclude<typeof id, null | undefined> => id !== null && id !== undefined))];
    const requests: ImageRequest[] = [
      ...ids.map((catalog_id): ImageRequest => ({ server: base.server, kind: "support_card", catalog_id, variant: "portrait" })),
      { server: base.server, kind: "trainee", catalog_id: base.trainee.id, variant: "icon" },
      { server: base.server, kind: "trainee", catalog_id: base.trainee.id, variant: "portrait" },
      ...trainingTypeIds.map((catalog_id): ImageRequest => ({ server: base.server, kind: "training_type", catalog_id, variant: "icon" })),
    ];
    setArtwork({});
    setArtworkMessage("");

    void (async () => {
      const resolved: Record<string, Artwork> = {};
      const accept = (payload: ArtworkPayload) => {
        for (const asset of payload.assets || []) {
          if (!asset.key || !requests.some((request) => imageKey(request) === asset.key)) continue;
          if (asset.status === "available" && asset.mime_type === "image/webp" && typeof asset.data_base64 === "string") {
            const src = URL.createObjectURL(new Blob([base64ToBytes(asset.data_base64).buffer as ArrayBuffer], { type: asset.mime_type }));
            objectUrls.push(src);
            resolved[asset.key] = { status: "available", src, width: asset.width, height: asset.height };
          } else {
            resolved[asset.key] = { status: asset.status || "unavailable", reason: asset.reason };
          }
        }
        setArtwork({ ...resolved });
      };
      // Hydrate from the presentation result without additional host calls.
      // Older hosts and budget-limited results use bounded batch continuation.
      if (initialArtwork) accept(initialArtwork);
      let pending = requests.filter((request) => !resolved[imageKey(request)]);
      try {
        while (pending.length && !controller.signal.aborted) {
          const batch = pending.slice(0, 12);
          const payload = await callArtworkTool(app, batch, controller.signal);
          if (controller.signal.aborted) return;
          accept(payload);
          pending = pending.slice(payload.next_offset!);
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      const unavailableCount = requests.filter((request) => resolved[imageKey(request)]?.status !== "available").length;
      if (!controller.signal.aborted && unavailableCount > 0) {
        setArtworkMessage(`${unavailableCount} of ${requests.length} images could not be loaded. The build and card details are still available.`);
      }
    })();

    return () => {
      controller.abort();
      for (const url of objectUrls) URL.revokeObjectURL(url);
    };
  }, [app, base, initialArtwork]);

  const bySource = useMemo(() => {
    if (!recommendation) return [];
    const order = ["game_data", "official", "community", "inference"];
    return [...recommendation.sources].sort((a, b) => order.indexOf(a.source_type) - order.indexOf(b.source_type));
  }, [recommendation]);

  async function askToRevise(mode: "revise" | "compare" | "why" | "swap" | "more", replacement?: NonNullable<DeckSlot["comparisons"]>[number]) {
    if (!app || !recommendation) return;
    setCardMessage(["why","swap","more"].includes(mode));
    const direction = refinement.trim();
    const server = recommendation.server === "ja" ? "Japan (ja)" : "Global (global)";
    const action = {
      compare: "Compare the displayed plans or investigate other viable options. Explain without rebuilding.",
      more: "Investigate alternatives to #" + slot?.support_id + " in this plan. Explain the tradeoffs without changing the deck.",
      revise: "Revise this deck for my requested change and explain the swaps.",
      why: `Why did you choose ${slot?.name} (#${slot?.support_id}) in this deck? Explain the relevant bonuses, useful skills, and what I give up with the best available alternative. Explain only, without rebuilding. Original rationale: ${slot?.reason}`,
      swap: `Replace #${slot?.support_id} with #${replacement?.support_id} and review how that changes the plan.`,
    }[mode];
    const prompt = [
      `Umamusume · ${server}. ${action} Keep this server.`,
      "Reuse displayed evidence and build.recall_evidence across chats. Check my collection and calculators first. Only research a specific unresolved decision or an explicit research request. Present a completed revision once with build.present_recommendation, respecting rental constraints.",
      direction && "My preference: " + direction,
      JSON.stringify({
        server: recommendation.server, scenario: recommendation.scenario, target: recommendation.target,
        trainee: recommendation.trainee.id,
        deck: recommendation.deck.map(({ support_id, owned, limit_break, effective_level, reason }) => ({ support_id, owned, limit_break, effective_level, reason })),
        constraints: recommendation.constraints, card: slot?.support_id, tradeoff: option?.tradeoff,
        requested_swap: replacement && { id:replacement.support_id, owned:replacement.card.owned, lb:replacement.card.limit_break,
          level:replacement.card.effective_level, reason:replacement.reason, when:replacement.when },
        priorities: [recommendation.stat_priorities,recommendation.skill_priorities],
        training:recommendation.training, evolutions:recommendation.evolutions, event_choices:recommendation.event_choices,
        parents:recommendation.legacy_candidates.map(p=>[p.id,p.name,p.reason]), checked:recommendation.evidence_checked_at,
        selected: option?.label ?? "Recommended",
        compare: mode === "compare" && base ? [{ label: "Recommended", deck: base.deck }, ...(base.variants ?? [])]
          .map(({ label, deck }) => ({ label, cards: deck.map(s => s.support_id), borrow: deck.find(s => s.owned === false)?.support_id })) : undefined,
        card_options: slot?.comparisons?.map(({card,...review})=>review),
        alternatives: mode === "compare" ? recommendation.alternatives : undefined, assumptions: recommendation.assumptions,
      }),
    ].filter(Boolean).join("\n");
    setSending(true);
    setMessage("");
    try {
      const result = await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
      setMessage(result.isError ? "ChatGPT could not accept that follow-up. You can ask in chat using the recommendation above." : "Follow-up sent to this chat.");

    } catch {
      setMessage("This host could not send a chat follow-up. You can ask in chat using the recommendation above.");
    } finally {
      setSending(false);
    }
  }

  if (error) return <main className="shell"><div className="notice error">The build view could not connect to ChatGPT: {error.message}</div></main>;
  if (!recommendation) return (
    <main className="shell empty-state">
      <div className="eyebrow">UMAMUSUME · BUILD ADVISOR</div>
      <h1>Your build, backed by the catalog</h1>
      <p>Choose Japan or Global and describe your trainee and race goal. Your deck, training priorities and inheritance options will appear here.</p>
      <div className="setup-note">{isConnected ? "Connected · waiting for a recommendation" : "Connecting to the advisor…"}</div>
    </main>
  );

  return (
    <main className="shell" key={recommendation.generated_at}>
      <header className="hero">
        <div className="hero-main">
          <div className="trainee-art-pair">
            <ArtworkImage className="trainee-portrait" artwork={artwork[imageKey({ server: recommendation.server, kind: "trainee", catalog_id: recommendation.trainee.id, variant: "portrait" })]} label={`${recommendation.trainee.name} portrait`} />
            <ArtworkImage className="trainee-icon" artwork={artwork[imageKey({ server: recommendation.server, kind: "trainee", catalog_id: recommendation.trainee.id, variant: "icon" })]} label={`${recommendation.trainee.name} outfit icon`} />
          </div>
          <div className="hero-copy">
            <div className="eyebrow">{recommendation.server === "ja" ? "Japan" : "Global"} · {recommendation.scenario}</div>
            <h1><ExternalLink href={recommendation.trainee.gametora_url}>{recommendation.trainee.name}</ExternalLink></h1>
            <p className="hero-reason">{recommendation.target}</p>
          </div>
        </div>
      </header>

      {!!base?.variants?.length && <section className="build-options" aria-label="Build options">
        <div className="plan-list">
          {["Recommended", ...base.variants.map(v => v.label)].map((label, index) =>
            <button type="button" key={index} aria-pressed={plan === index} onClick={() => {
              setPlan(index); setSelected(null); setMessage("");
            }}>{label}</button>)}
        </div>
        <p>{option?.tradeoff ?? recommendation.trainee.reason}</p>
      </section>}

      <section className="section deck-section">
        <div className="section-heading"><h2>Support Deck</h2><span className="count">{recommendation.deck.filter(s => s.owned).length} owned · {recommendation.deck.filter(s => s.owned === false).length} borrowed{recommendation.deck.some(s => s.owned === null) && ` · ${recommendation.deck.filter(s => s.owned === null).length} unverified`}</span></div>
        <div className="deck-grid">
          {recommendation.deck.map((slot, index) => (
            <button type="button" className={`support-card${slot.owned === false ? " borrowed" : ""}`} key={slot.support_id}
              aria-expanded={selected === index} aria-controls="card-panel" aria-label={`Details for ${slot.name}`}
              onClick={() => { setSelected(selected === index ? null : index); setMessage(""); }}>
              <span className="support-art-wrap">
                <ArtworkImage className="support-art" artwork={artwork[imageKey({ server: recommendation.server, kind: "support_card", catalog_id: slot.support_id, variant: "portrait" })]} label={`${slot.name} support card`} />
                <TrainingTypeIcon server={recommendation.server} role={slot.role} artwork={artwork} />
              </span>
              <span className="card-name">{cardName(slot.name)}</span>
              <span className={`role ${statType(slot.role)?.key || "other"}`}>{statType(slot.role)?.label || slot.role}</span>
              <span className="ownership-line"><Ownership item={slot} /></span>
              <span className="details-label">{selected === index ? "Close details" : "Stats & swaps"} <span aria-hidden="true">{selected === index ? "−" : "+"}</span></span>
            </button>
          ))}
        </div>
        {slot && <section className="panel card-panel" key={slot.support_id} id="card-panel" tabIndex={-1} aria-label="Card details">
          <div className="section-heading">
            <div>
              <div className="eyebrow">{facts?.rarity} {slot.role} · #{slot.support_id}{slot.evaluation && recommendation.server === "global" && " · Lv " + (slot.evaluation.level ?? "?") + " · " + slot.evaluation.basis}</div>
              <h2><ExternalLink href={slot.gametora_url}>{slot.name}</ExternalLink></h2>
            </div>
            <button type="button" className="secondary" aria-label="Close card details" onClick={() => {
              document.querySelector<HTMLButtonElement>(".support-card[aria-expanded=true]")?.focus();
              setSelected(null);
            }}>×</button>
          </div>
          <div className="pick-reason">
            <div><h3>Why this card</h3><p>{slot.reason}</p></div>
            <button type="button" disabled={!isConnected || sending} onClick={() => void askToRevise("why")}>{sending ? "Sending…" : "Ask why in chat"}</button>
          </div>
          {message && cardMessage && <p className="status-message" role="status">{message}</p>}
          <div className="detail-grid">
            <div>
              {slot.owned===false && slot.evaluation && <p>Saved copy · {slot.evaluation.own_copy===null ? "unknown" : slot.evaluation.own_copy ? "LB"+(slot.evaluation.saved_lb??"?") : "not owned"}</p>}
              <h3>Regular bonuses at this {recommendation.server === "ja" ? "unlock stage" : "level"}</h3>
              <p>{slot.effects.join(" · ") || "No verified values"}</p>
              <p className="muted">~ estimated between recorded checkpoints. Unique effects shown separately.</p>
              {slot.evaluation?.unique.map((text,i)=><p key={i}>{text}</p>)}
              <details><summary>{recommendation.server === "ja" ? "All unlock stages" : "All level checkpoints"}</summary>
              {facts?.stats.length ? <>
                <p className="muted">{recommendation.server === "ja" ? "LB0–4 show performance unlocks. JP has no card levels." : "Catalog values by level. Only recorded checkpoints are shown."}</p>
                <dl className="bonuses">{facts.stats.map((stat, i) => <div key={i}>
                  <dt>{stat.name}</dt>
                  <dd>{Object.entries(stat.values).map(([level, value]) => <span key={level}>{recommendation.server === "ja" ? "LB" : "Lv "}{level} → <b>{value}</b></span>)}</dd>
                </div>)}</dl>

              </> : <p>{slot.effects.join(" · ") || "No verified bonus data available."}</p>}
              </details>
            </div>
            <div>
              <h3>Skill access</h3>
              {slot.skills.map((s,i)=><p key={i}>{s}</p>)}
              <p className="muted">Event associations may be conditional or mutually exclusive. Check the event choice before relying on a reward.</p>
            </div>
          </div>
          <h3>Card comparisons</h3>
          {!slot.comparisons?.length && <p>No comparisons supplied for this slot.</p>}
          {slot.comparisons?.map((c,i)=>{
            const other=c.card;
            const both=[slot,other];
            const names=[...new Set(both.flatMap(s=>Object.keys(s.evaluation.bonuses)))];
            return <details className="swap" key={i}>
              <summary>{({substitute:"Recommended swap",conditional:"Conditional swap",rejected:"Considered and rejected"})[c.verdict]} · {other.name}</summary>
              <p>{c.reason}</p>
              {c.when && <p><b>When</b> {c.when}</p>}
              {c.evidence?.map((e,j)=><p key={j}>{e}</p>)}
              {c.confidence && <p>{c.confidence.level} confidence · {c.confidence.explanation}</p>}
              <div className="compare-pair">{both.map((s,j)=><div key={j}>
                <ArtworkImage className="compare-art" artwork={artwork[imageKey({server:recommendation.server,kind:"support_card",catalog_id:s.support_id,variant:"portrait"})]} label={s.name}/>
                <b><ExternalLink href={s.gametora_url}>{s.name}</ExternalLink></b>
                <p>#{s.support_id} · {s.evaluation.rarity} {s.role}</p>
                {c.verdict==="rejected" && j===1 && s.owned!==false && s.evaluation.own_copy===false ? <p>Not owned</p> : <Ownership item={s}/>}
                {s.owned===false && <p>Own copy {s.evaluation.own_copy===null ? "unknown" : s.evaluation.own_copy ? "LB"+(s.evaluation.saved_lb??"?") : "absent"}</p>}
                {recommendation.server === "global" && <p>Lv {s.evaluation.level ?? "?"} · {s.evaluation.basis}</p>}
              </div>)}</div>
              <table className="compare-table"><thead><tr><th>Regular</th><th>Current</th><th>Other</th></tr></thead>
                <tbody>{names.map(name=><tr key={name}><th scope="row">{name}</th>{both.map((s,j)=>
                  <td key={j}>{s.evaluation.estimated.includes(name) && "~"}{name in s.evaluation.bonuses ? s.evaluation.bonuses[name] ?? "?" : "—"}</td>)}</tr>)}</tbody>
              </table>
              <div className="compare-pair">{both.map((s,j)=><div key={j}>{[...s.evaluation.unique,...s.skills].map((line,k)=><p key={k}>{line}</p>)}</div>)}</div>
              {c.verdict!=="rejected" && <button type="button" className="secondary" disabled={!isConnected || sending} onClick={()=>void askToRevise("swap",c)}>Request swap in chat</button>}
            </details>;
          })}
          <button type="button" className="secondary" disabled={!isConnected || sending} onClick={()=>void askToRevise("more")}>Ask for more comparisons</button>
        </section>}
        {artworkMessage && <p className="artwork-message" role="status">{artworkMessage}</p>}
      </section>

      {recommendation.metrics && <details className="deck-metrics"><summary>Deck bonuses and overlapping hints</summary>
        <p>{Object.entries(recommendation.metrics.types).map(([k,v])=>v+" "+k).join(" · ")}</p>
        <p>{Object.entries(recommendation.metrics.regular_sums).map(([k,v])=>k+" "+(v??"?")).join(" · ")}</p>
        <p>{recommendation.metrics.assumptions}</p>
        <p>Repeated hints · {recommendation.metrics.repeated_hints.join(", ") || "None recorded"}</p>
      </details>}
      <div className="deck-footer">
        <div className="focus">
          {recommendation.stat_priorities.length > 0 && <div><b>Stats</b> {recommendation.stat_priorities.slice(0, 3).map(item => [item.name, item.target].filter(Boolean).join(" ")).join(" · ")}</div>}
          {recommendation.skill_priorities.length > 0 && <div><b>Skills</b> {recommendation.skill_priorities.slice(0, 3).map(item => item.name).join(" · ")}</div>}
          {!recommendation.stat_priorities.length && !recommendation.skill_priorities.length && recommendation.target}
        </div>
        <button type="button" className="refine-cta" onClick={() => {
          const panel = document.getElementById("recommendation-details");
          if (panel instanceof HTMLDetailsElement) panel.open = true;
          document.getElementById("refinement")?.scrollIntoView({ behavior: "smooth", block: "center" });
          window.setTimeout(() => document.getElementById("refinement")?.focus(), 250);
        }}>Refine build <span aria-hidden="true">→</span></button>
      </div>
      <div className="icon-credit">{recommendation.server === "global" ? "Global card data · Japanese artwork for matching IDs" : "Japanese game artwork"} · {recommendation.confidence.level} confidence</div>

      <details className="recommendation-details" id="recommendation-details">
        <summary>Recommendation details, rationale and sources</summary>
        <div className={`confidence ${recommendation.confidence.level}`}><strong>{recommendation.confidence.level} confidence</strong><p>{recommendation.confidence.explanation}</p><p className="trainee-rationale"><b>{recommendation.trainee.name}:</b> {recommendation.trainee.reason}</p></div>
      <div className="detail-grid">
        <section className="section panel">
          <div className="section-heading"><div><div className="eyebrow">INHERITANCE</div><h2>Legacy candidates</h2></div></div>
          {recommendation.legacy_candidates.length ? <div className="stack-list">{recommendation.legacy_candidates.map((legacy, index) => (
            <article className="legacy-item" key={`${legacy.id}-${index}`}>
              <div className="legacy-title"><h3><ExternalLink href={legacy.gametora_url}>{legacy.name}</ExternalLink></h3><span className={`ownership ${legacy.owned === null ? "unknown" : legacy.owned ? "owned" : "rental"}`}>{legacy.owned === null ? "Ownership unknown" : legacy.owned ? "Owned" : "Not owned"}</span></div>
              <p>{legacy.reason}</p>
              {[...legacy.factors, ...legacy.skills].length > 0 && <div className="chip-row">{[...legacy.factors, ...legacy.skills].map((item) => <span className="chip" key={item}>{item}</span>)}</div>}
            </article>
          ))}</div> : <p className="muted">No legacy candidates were supplied.</p>}
        </section>

        <section className="section panel">
          <div className="section-heading"><div><div className="eyebrow">TRAINING PLAN</div><h2>Priorities</h2></div></div>
          {(["training","evolutions","event_choices"] as const).map(key=>recommendation[key]?.length ?
            <div className="priority-block" key={key}><h3>{{training:"Scenario training",evolutions:"Evolutions",event_choices:"Event choices"}[key]}</h3>
            {recommendation[key]?.map((note,i)=><p key={i}>{note}</p>)}</div> : null)}
          <div className="priority-block"><h3>Stats</h3>{recommendation.stat_priorities.map((item, i) => <p key={`${item.name}-${i}`}><b>{item.name}{item.target ? ` · ${item.target}` : ""}</b><span>{item.reason}</span></p>)}</div>
          <div className="priority-block"><h3>Skills</h3>{recommendation.skill_priorities.map((item, i) => <p key={`${item.name}-${i}`}><b>{item.name}{item.target ? ` · ${item.target}` : ""}</b><span>{item.reason}</span></p>)}</div>
        </section>
      </div>

      {recommendation.alternatives.length > 0 && <section className="section panel">
        <div className="section-heading"><div><div className="eyebrow">SWAP OPTIONS</div><h2>Alternatives and tradeoffs</h2></div></div>
        <div className="alternative-grid">{recommendation.alternatives.map((item, index) => <article className="alternative" key={`${item.label}-${index}`}><h3>{item.label}</h3><p><b>Change</b>{item.changes}</p><p><b>Tradeoff</b>{item.tradeoff}</p></article>)}</div>
      </section>}

      <section className="section panel refine-panel">
        <div className="section-heading"><div><div className="eyebrow">COMPARE OR RECALCULATE</div><h2>Adjust the build</h2></div></div>
        <label htmlFor="refinement">Optional preference or constraint</label>
        <textarea id="refinement" rows={3} value={refinement} onChange={(event) => setRefinement(event.target.value)} placeholder="For example: Suggest a different borrowed card, or I need a stamina-heavy deck for a long-distance race." />
        <div className="action-row"><button type="button" onClick={() => void askToRevise("revise")} disabled={!isConnected || sending}>{sending ? "Sending…" : "Recalculate in chat"}</button><button className="secondary" type="button" onClick={() => void askToRevise("compare")} disabled={!isConnected || sending}>Compare alternatives</button></div>
        {message && !cardMessage && <p className="status-message" role="status">{message}</p>}
      </section>

      {recommendation.assumptions.length > 0 && <section className="section panel"><div className="section-heading"><div><div className="eyebrow">READ THIS FIRST</div><h2>Assumptions and gaps</h2></div></div><ul className="assumptions">{recommendation.assumptions.map((item, i) => <li key={`${i}-${item}`}>{item}</li>)}</ul></section>}

      <section className="section panel evidence-panel">
        <div className="section-heading"><div><div className="eyebrow">SOURCES</div><h2>Evidence used</h2></div><span className="checked-at">Checked {formatDate(recommendation.evidence_checked_at)}</span></div>
        {!bySource.length && <p>See the plan and assumptions for local evidence. No external links supplied.</p>}
        <div className="source-list">{bySource.map((source, index) => <article className="source-item" key={`${source.url}-${index}`}><div className={`source-tag ${source.source_type}`}>{source.source_type.replace("_", " ")}</div><div><h3><ExternalLink href={source.url}>{source.title}</ExternalLink></h3><p>{source.context}</p><span>{source.confidence_note} · {formatDate(source.retrieved_at)}</span></div></article>)}</div>
      </section>
      <footer>Recommendation generated {formatDate(recommendation.generated_at)} · Catalog facts and live strategy advice are cited separately.</footer>
      </details>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<AppView />);
