import { useId, type ReactNode } from "react";
import type { BuildRecommendation } from "../../types/recommendation.js";
import { Link } from "./primitives";

import { optimizationSections } from "../../types/build-optimization.js";
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Priorities({ title, items }: { title: string; items: BuildRecommendation["stat_priorities"] }) {
  if (!items.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <div className="priorities">
        {items.map((item, i) => (
          <div key={i}>
            <strong>{item.name}</strong>
            <b>{item.target}</b>
            <span>{item.reason}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function Notes({ label, lines }: { label: string; lines?: string[] }) {
  return lines?.length ? (
    <>
      <h3>{label}</h3>
      {lines.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </>
  ) : null;
}

function Content({ build: b, tab }: { build: BuildRecommendation; tab: number }) {
  switch (tab) {
    case 0:
      return (
        <>
          <Priorities title="Stat priorities" items={b.stat_priorities} />
          <Notes label="Scenario training" lines={b.training} />
          <Notes label="Event choices" lines={b.event_choices} />
          {!b.training?.length && !b.event_choices?.length && !b.stat_priorities.length && (
            <p>No training notes supplied.</p>
          )}
          {b.alternatives.length > 0 && (
            <>
              <h3>Alternatives</h3>
              {b.alternatives.map((item, i) => (
                <div className="entry" key={i}>
                  <strong>{item.label}</strong>
                  <p>{item.changes}</p>
                  <p>{item.tradeoff}</p>
                </div>
              ))}
            </>
          )}
        </>
      );
    case 1:
      return (
        <>
          <Priorities title="Skill priorities" items={b.skill_priorities} />
          <Notes label="Style and outfit evolutions" lines={b.evolution_review} />
          <Notes label="Evolutions" lines={b.evolutions} />
          {!b.skill_priorities.length && !b.evolutions?.length && !b.evolution_review?.length && (
            <p>No skill priorities supplied. Select a support for its hints.</p>
          )}
        </>
      );
    case 2:
      return (
        <>
          <h3>Legacy candidates</h3>
          {!b.legacy_candidates.length && <p>No legacy candidates supplied.</p>}
          {b.legacy_candidates.map((parent, i) => (
            <div className="entry" key={i}>
              <strong>
                <Link href={parent.gametora_url}>{parent.name}</Link>
              </strong>
              <span className="muted">
                {" "}
                · {parent.owned === null ? "Ownership unknown" : parent.owned ? "Owned" : "Not owned"}
              </span>
              <p>{parent.reason}</p>
              {parent.factors.length > 0 && <p>Factors · {parent.factors.join(", ")}</p>}
              {parent.skills.length > 0 && <p>Skills · {parent.skills.join(", ")}</p>}
            </div>
          ))}
        </>
      );
    case 4:
      return optimizationSections(b).map(({title,notes,columns,rows})=>(
        <div className="audit" key={title}>
          <h3>{title}</h3>
          {notes.map((line,i)=><p key={i}>{line}</p>)}
          {columns && rows && <table>
            <thead><tr>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody>
          </table>}
        </div>
      ));
    default:
      return (
        <>
          <h3>Evidence and assumptions</h3>
          <p>
            {b.trainee.name} · #{b.trainee.id}
          </p>
          <p>
            <b className="confidence">{b.confidence.level} confidence</b> · {b.confidence.explanation}
          </p>
          {b.simulation && <p>Simulation source · {b.simulation.job_id
            ? "Saved job " + b.simulation.job_id : "Supplied career summary"}</p>}
          {b.assumptions.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
          <h3>Sources</h3>
          <p className="muted">Checked {date(b.evidence_checked_at)}</p>
          {!b.sources.length && <p>No external links supplied.</p>}
          {b.sources.map((s, i) => (
            <div className="entry" key={i}>
              <strong>
                <Link href={s.url}>{s.title}</Link>
              </strong>
              <p>{s.context}</p>
              <p className="muted">
                {s.source_type.replace("_", " ")} · {date(s.retrieved_at)} · {s.confidence_note}
              </p>
            </div>
          ))}
          <p className="muted">
            Generated {date(b.generated_at)} ·{" "}
            {b.server === "global"
              ? "Global card data with Japanese artwork for matching IDs"
              : "Japanese game artwork"}
          </p>
        </>
      );
  }
}

export function Guidance({
  build,
  tab,
  setTab,
  children,
}: {
  build: BuildRecommendation;
  tab: number;
  setTab: (i: number) => void;
  children: ReactNode;
}) {
  const id = useId();
  const tabs = ["Training", "Skills", "Legacy", "Evidence"];
  if (build.optimization || build.ssr_screening) tabs.push("Optimization");
  if (tab >= tabs.length) tab = 0;
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Build guidance">
        {tabs.map((label, i) => (
          <button
            key={i}
            id={id + i}
            role="tab"
            aria-selected={tab === i}
            tabIndex={i === tab ? 0 : -1}
            aria-controls={id}
            onClick={() => setTab(i)}
            onKeyDown={(event) => {
              const key = event.key;
              const next =
                key === "Home"
                  ? 0
                  : key === "End"
                    ? tabs.length - 1
                    : key === "ArrowLeft"
                      ? (i + tabs.length - 1) % tabs.length
                      : key === "ArrowRight"
                        ? (i + 1) % tabs.length
                        : null;
              if (next === null) return;
              event.preventDefault();
              setTab(next);
              document.getElementById(id + next)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={children ? "workspace inspecting" : "workspace"}>
        <section id={id} role="tabpanel" aria-labelledby={id + tab} tabIndex={0}>
          <Content build={build} tab={tab} />
        </section>
        {children}
      </div>
    </>
  );
}
