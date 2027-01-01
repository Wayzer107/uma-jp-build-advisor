import { useRef, useState, useId } from "react";
import type { App } from "@modelcontextprotocol/ext-apps";
import type { BuildRecommendation, DeckSlot } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";
import { Avatar, CardArt } from "./artwork";
import { Disclosure, Icon, Link, shortName } from "./primitives";
import { promptFor, type Ask } from "./followup";
import { Results, Reasoning } from "./Results";
import { Guidance } from "./Guidance";
import { Support } from "./Support";

export const serverName = (b: BuildRecommendation) => (b.server === "ja" ? "Japan" : "Global");

function OwnershipCount({ deck }: { deck: DeckSlot[] }) {
  const counts = [true, false, null].map((owned, i) => {
    const count = deck.filter((s) => s.owned === owned).length;
    return count ? count + " " + ["owned", "borrowed", "unverified"][i] : "";
  });
  return <span className="muted">{counts.filter(Boolean).join(" · ")}</span>;
}

type Props = {
  base: BuildRecommendation;
  roster: BuildRecommendation[];
  app: App;
  details: Record<string, CardDetails>;
  visible: boolean;
  plan: number;
  setPlan: (plan: number) => void;
  single: boolean;
  showScenario: boolean;
  showOutfit: boolean;
  open: boolean;
  toggle: () => void;
};

export function BuildRow({
  base, roster, app, details, visible, plan, setPlan, single, showScenario, showOutfit, open, toggle,
}: Props) {
  const [selected, select] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [preference, setPreference] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [cardAction, setCardAction] = useState(false);
  const [tab, setTab] = useState(0);
  const row = useRef<HTMLElement>(null);
  const id = useId();
  // Keep each trainee's editor, selected support and guidance tab when switching.
  if (!visible) return null;
  const option = base.variants?.[plan - 1];
  const build = option ? { ...base, ...option, simulation: option.simulation, optimization: undefined, ssr_screening: undefined } : base;
  const { trainee, target, deck, server, metrics } = build;
  const name = showOutfit ? trainee.name : shortName(trainee.name);
  const rental = deck.find((s) => s.owned === false);
  const slot = selected === null ? null : deck[selected];
  const Heading = single ? "h1" : "h2";
  const focus = (selector: string) =>
    requestAnimationFrame(() => {
      const el = row.current?.querySelector<HTMLElement>(selector);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest" });
    });
  function choose(index: number) {
    const next = open && index === selected ? null : index;
    if (!open) toggle();
    select(next);
    setMessage("");
    if (next !== null) focus(".inspect-head button");
  }
  const ask: Ask = async (action, other) => {
    if (sending) return;
    const text = promptFor(base, plan, selected, preference, action, other, roster);
    setCardAction(action !== "revise" && action !== "compare");
    setSending(true);
    setMessage("");
    try {
      const result = await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
      if (result.isError) throw Error();
      setMessage("Follow-up sent to this chat.");
    } catch {
      setMessage("This host couldn’t send the request. You can ask directly in chat.");
    } finally {
      setSending(false);
    }
  };
  function changePlan(index: number) {
    setPlan(index);
    if (tab === 4) setTab(0);
    select(null);
    setMessage("");
  }
  function toggleRow() {
    toggle();
    focus(open ? ".identity" : ".fold");
  }
  const feedback = (sending || message) && <p role="status">{sending ? "Sending…" : message}</p>;
  const cards = (
    <div className={open ? "deck" : "strip"}>
      {deck.map((card, i) => (
        <button
          key={card.support_id}
          className="support-card"
          title={card.name + " · " + card.role + " · #" + card.support_id}
          aria-label={`${card.name}, ${card.role}, ${card.owned === false ? "borrowed" : card.owned ? "owned" : "unverified"}, LB${card.limit_break ?? "?"}`}
          aria-expanded={open && i === selected}
          onClick={() => choose(i)}
        >
          <CardArt server={server} slot={card} />
          {open && (
            <>
              <strong>{shortName(card.name)}</strong>
              <span className="muted">{card.role} · {i === selected ? "Close" : "Details"}</span>
              <span className="level">
                {card.owned === false ? "Borrow · " : card.owned === null ? "Unverified · " : ""}
                LB{card.limit_break ?? "?"}
                {server === "global" && " · Lv " + (card.evaluation.level ?? "?")}
              </span>
            </>
          )}
        </button>
      ))}
    </div>
  );

  return (
    <article ref={row} aria-label={trainee.name} className={open ? "expanded" : "collapsed"}>
      {!open ? (
        <>
          <button className="identity" aria-expanded="false" onClick={toggleRow} title={trainee.name}>
            <Avatar build={base} />
            <span className="identity-copy">
              <strong>{name}</strong>
              <span>
                {showScenario && build.scenario + " · "}
                {target}
              </span>
              {rental ? (
                <span className="borrow">
                  <Icon name="bookmark" />
                  Borrow {shortName(rental.name)}
                </span>
              ) : (
                <OwnershipCount deck={deck} />
              )}
              {option && <span className="active-plan">{option.label}</span>}
            </span>
          </button>
          {cards}
          <button className="unfold" aria-expanded="false" aria-label={"Expand " + name} onClick={toggleRow}>
            <Icon name="down" />
          </button>
        </>
      ) : (
        <>
          <header className="build-head">
            <Avatar build={base} />
            <div className="intro">
              <Heading title={trainee.name}>
                <Link href={trainee.gametora_url}>{name}</Link>
              </Heading>
              <p>
                {serverName(base)} · {base.scenario}
              </p>
              <p>{target}</p>
            </div>
            <div className="controls">
              <button
                className="refine-cta"
                aria-expanded={editing}
                onClick={() => {
                  setEditing(!editing);
                  if (!editing) focus("textarea");
                }}
              >
                <Icon name="sliders" />
                Refine build
              </button>
              {!single && (
                <button
                  className="fold"
                  aria-expanded="true"
                  aria-label={"Collapse " + name}
                  onClick={toggleRow}
                >
                  <Icon name="down" />
                </button>
              )}
            </div>
            <p className="rationale">{trainee.reason}</p>
            {build.evolution_review?.filter((s, i) => s.startsWith("Setup mismatch.") ||
              (i === 0 && s.includes("compatible ranks"))).map(s => <p key={s} className="muted">{s}</p>)}
          </header>
          {editing && (
            <div className="edit">
              <label htmlFor={id}>What should change for {name}?</label>
              <textarea
                id={id}
                rows={2}
                placeholder="For example, keep my current rental and add more stamina."
                value={preference}
                onChange={(event) => setPreference(event.target.value)}
              />
              <div className="actions">
                <button disabled={sending} onClick={() => ask("revise")}>
                  Recalculate in chat
                </button>
                <button disabled={sending} onClick={() => ask("compare")}>
                  Compare alternatives
                </button>
              </div>
            </div>
          )}
          {base.variants?.length ? (
            <div className="plans">
              <div className="actions">
                {["Recommended", ...base.variants.map((v) => v.label)].map((label, i) => (
                  <button key={i} aria-pressed={i === plan} disabled={sending} onClick={() => changePlan(i)}>
                    {label}
                  </button>
                ))}
              </div>
              {option && <p>{option.tradeoff}</p>}
            </div>
          ) : null}
          {(!cardAction || !slot) && feedback}
          <div className="deck-title">
            <h2>Support deck</h2>
            <OwnershipCount deck={deck} />
          </div>
          {cards}
          <Results plan={build} base={base} />
          <Reasoning plan={build} />
          <Disclosure key={plan} className="deck-metrics" label="Deck bonuses and overlapping hints">
            <p>
              {Object.entries(metrics.types)
                .map(([k, v]) => v + " " + k)
                .join(" · ")}
            </p>
            <p>
              {Object.entries(metrics.regular_sums)
                .map(([k, v]) => k + " " + (v ?? "?"))
                .join(" · ")}
            </p>
            <p>{metrics.assumptions}</p>
            <p>Repeated hints · {metrics.repeated_hints.join(", ") || "None recorded"}</p>
          </Disclosure>
          <Guidance build={build} tab={tab} setTab={setTab}>
            {slot && (
              <Support
                key={slot.support_id}
                slot={slot}
                facts={details[slot.support_id]}
                server={server}
                ask={ask}
                sending={sending}
                feedback={cardAction && feedback}
                close={() => {
                  row.current
                    ?.querySelector<HTMLButtonElement>('.support-card[aria-expanded="true"]')
                    ?.focus();
                  select(null);
                }}
              />
            )}
          </Guidance>
        </>
      )}
    </article>
  );
}
