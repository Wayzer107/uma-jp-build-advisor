import type { BuildRecommendation, Plan } from "../../types/recommendation.js";
import { labels, metrics } from "../../types/finish.js";
import { shortName } from "./primitives";

function difference(a: number, b: number) {
  const change = Math.round((a - b) * 10) / 10;
  return (change > 0 ? "+" : "") + change;
}

export function Results({ plan, base }: { plan: Plan; base: BuildRecommendation }) {
  const result = plan.simulation;
  const baseline = base.variants?.length ? base.simulation : undefined;
  const changes = plan.deck.flatMap((card, i) => {
    const old = base.deck[i];
    if (old.support_id === card.support_id && old.owned === card.owned &&
        old.limit_break === card.limit_break && old.effective_level === card.effective_level) return [];
    const name = (s: typeof card) => shortName(s.name) + " LB" + (s.limit_break ?? "?") +
      (s.effective_level != null ? " Lv " + s.effective_level : "") + (s.owned === false ? " (borrow)" : "");
    return [name(old) + " → " + name(card)];
  });
  return (
    <section className="outcomes" aria-label="Career outcomes">
      <div className="deck-title">
        <h2>{result ? "Simulated finish" : "Training targets"}</h2>
        <span className="muted">{result
          ? [result.runs_per_deck.toLocaleString() + " careers", result.objective?.replaceAll("_", " "),
             result.engine, result.stage].filter(Boolean).join(" · ")
          : "No simulation"}</span>
      </div>
      {!result && <p>{plan.unsimulated_reason ?? "No simulation supplied for this saved presentation."}</p>}
      <table aria-label="Stats and gross skill points">
        <thead>
          <tr><th scope="col">Metric</th><th scope="col">{result ? "Mean" : "Target"}</th>
            <th scope="col">P10</th><th scope="col">P50</th><th scope="col">P90</th>
            {result && baseline && <th scope="col">Δ mean</th>}</tr>
        </thead>
        <tbody>
          {metrics.map(key => {
            const d = result?.estimated_finish[key];
            const goal = plan.stat_priorities.find(g => g.name.toLowerCase() === key)?.target;
            return (
              <tr key={key}>
                <th scope="row">{labels[key]}</th>
                <td>{d ? d.mean : goal ?? "—"}</td>
                <td>{d?.p10 ?? "—"}</td><td>{d?.p50 ?? "—"}</td><td>{d?.p90 ?? "—"}</td>
                {d && baseline && <td>{difference(d.mean, baseline.estimated_finish[key].mean)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {result && <p className="muted">P50 is the median. P10 to P90 covers the middle 80% of modeled careers. SP is before purchases.
        {baseline && " Δ mean compares with Recommended. Small changes may be sampling noise."}</p>}
      {changes.length > 0 && <p><b>Changes</b> · {changes.join(" · ")}</p>}
    </section>
  );
}

export function Reasoning({ plan }: { plan: Plan }) {
  return (
    <section className="reasoning">
      <h2>Why this deck</h2>
      <p><b className="confidence">{plan.confidence.level} confidence</b> · {plan.confidence.explanation}</p>
      {plan.skill_priorities.length > 0 && <p><b>Skill focus</b> · {plan.skill_priorities.map(s => s.name).join(" · ")}</p>}
      <dl>
        {plan.deck.map(card => (
          <div key={card.support_id}>
            <dt>{shortName(card.name)}<small>{card.role}{card.owned === false && " · Borrow"}</small></dt>
            <dd>{card.reason}
              {card.comparisons?.map(c => (
                <p className="rival" key={c.support_id}>
                  <b>{shortName(c.card.name)} · {c.verdict}</b> — {c.reason}{c.when && " " + c.when}
                </p>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
