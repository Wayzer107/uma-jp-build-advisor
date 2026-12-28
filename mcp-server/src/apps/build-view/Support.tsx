import type { DeckSlot, BuildRecommendation } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";
import type { Ask, Comparison } from "./followup";
import { CardArt } from "./artwork";
import { Disclosure, Icon, Link, shortName } from "./primitives";

type Props = {
  slot: DeckSlot;
  server: BuildRecommendation["server"];
  facts?: CardDetails;
  ask: Ask;
  sending: boolean;
  feedback: React.ReactNode;
  close: () => void;
};

function copy(s: DeckSlot, server: Props["server"]) {
  const e = s.evaluation;
  const owned =
    s.owned === null
      ? e.own_copy === false
        ? "Not owned"
        : "Unverified"
      : s.owned
        ? "Owned"
        : "Borrow" + (s.borrowed_from ? " from " + s.borrowed_from : "");
  return [
    owned,
    "LB" + (s.limit_break ?? "?"),
    server === "global" && "Lv " + (e.level ?? "?") + " (" + e.basis + ")",
    s.owned === false &&
      "Saved copy " + (e.own_copy === null ? "unknown" : e.own_copy ? "LB" + (e.saved_lb ?? "?") : "absent"),
  ]
    .filter(Boolean)
    .join(" · ");
}

const verdict = {
  substitute: "Recommended swap",
  conditional: "Conditional swap",
  rejected: "Considered and rejected",
};

function Compare({
  slot,
  server,
  ask,
  sending,
  other,
}: Pick<Props, "slot" | "server" | "ask" | "sending"> & { other: Comparison }) {
  const pair = [slot, other.card];
  const names = [...new Set(pair.flatMap((s) => Object.keys(s.evaluation.bonuses)))];
  return (
    <Disclosure className="swap" label={verdict[other.verdict] + " · " + shortName(other.card.name)}>
      <p>{other.reason}</p>
      {other.when && (
        <p>
          <b>When</b> · {other.when}
        </p>
      )}
      {other.evidence?.map((e, i) => (
        <p key={i}>{e}</p>
      ))}
      {other.confidence && (
        <p>
          {other.confidence.level} confidence · {other.confidence.explanation}
        </p>
      )}
      <div className="pair">
        {pair.map((s, i) => (
          <div key={i}>
            <CardArt slot={s} server={server} plain />
            <strong>
              <Link href={s.gametora_url}>{s.name}</Link>
            </strong>
            <p>
              #{s.support_id} · {s.evaluation.rarity} {s.role}
            </p>
            <p>{copy(s, server)}</p>
          </div>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            <th>Regular</th>
            <th>Current</th>
            <th>Other</th>
          </tr>
        </thead>
        <tbody>
          {names.map((name) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {pair.map(({ evaluation: e }, i) => (
                <td key={i}>
                  {e.estimated.includes(name) && "~"}
                  {name in e.bonuses ? (e.bonuses[name] ?? "?") : "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pair">
        {pair.map((s, i) => (
          <div key={i}>
            {[...s.evaluation.unique, ...s.skills].map((s, j) => (
              <p key={j}>{s}</p>
            ))}
          </div>
        ))}
      </div>
      {other.verdict !== "rejected" && (
        <button className="action" disabled={sending} onClick={() => ask("swap", other)}>
          Request swap in chat
        </button>
      )}
    </Disclosure>
  );
}

export function Support({ slot, server, facts, ask, sending, feedback, close }: Props) {
  const jp = server === "ja";
  const e = slot.evaluation;
  return (
    <aside aria-label="Card details">
      <div className="inspect-head">
        <h3>
          Selected support: <Link href={slot.gametora_url}>{shortName(slot.name)}</Link>
        </h3>
        <button aria-label="Close card details" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <h4>Why this card</h4>
      <p>{slot.reason}</p>
      <div className="overview">
        <CardArt slot={slot} server={server} plain />
        <div>
          <dl>
            <div>
              <dt>Training type</dt>
              <dd>
                {e.rarity} · {slot.role}
              </dd>
            </div>
            <div>
              <dt>Limit Break</dt>
              <dd>{copy(slot, server)}</dd>
            </div>
            <div>
              <dt>Regular bonuses</dt>
              <dd>
                {slot.effects.map((text, i) => (
                  <div key={i}>{text}</div>
                ))}
                {!slot.effects.length && "No verified values"}
              </dd>
            </div>
          </dl>
          {e.hints.length > 0 && (
            <>
              <b>Skill hints</b>
              <div className="chips">
                {e.hints.map((s, i) => (
                  <span key={i}>{s}</span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <p className="muted">
        {slot.name} · #{slot.support_id}
      </p>
      <button className="action" disabled={sending} onClick={() => ask("why")}>
        Ask why in chat
      </button>
      {feedback}
      <section>
        <p className="muted">~ indicates an estimate between recorded checkpoints.</p>
        {e.unique.length > 0 && <h4>Unique effects</h4>}
        {e.unique.map((text, i) => (
          <p key={i}>{text}</p>
        ))}
        {e.event_leads.length > 0 && <h4>Event skill access</h4>}
        {slot.skills.filter(s => !s.startsWith("Hints: ")).map((s, i) => (
          <p key={i}>{s}</p>
        ))}
        <p className="muted">Event rewards may be conditional or mutually exclusive.</p>
      </section>
      {facts?.stats?.length ? (
        <Disclosure label={jp ? "All unlock stages" : "All level checkpoints"}>
          <p>{jp ? "LB0–4 show performance unlocks." : "Only recorded levels are shown."}</p>
          <dl className="checkpoints">
            {facts.stats.map((stat, i) => (
              <div key={i}>
                <dt>{stat.name}</dt>
                <dd>
                  {Object.entries(stat.values).map(([level, value]) => (
                    <span key={level}>
                      {jp ? "LB" : "Lv "}
                      {level} <b>{value}</b>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      ) : null}
      <h4>Card comparisons</h4>
      {slot.comparisons?.length ? (
        slot.comparisons.map((other, i) => (
          <Compare key={i} slot={slot} other={other} server={server} ask={ask} sending={sending} />
        ))
      ) : (
        <p className="muted">No comparisons supplied for this slot.</p>
      )}
      <button className="action" disabled={sending} onClick={() => ask("more")}>
        Ask for more comparisons
      </button>
    </aside>
  );
}
