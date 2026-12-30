import type { BuildRecommendation, Plan } from "./recommendation.js";
import type { CardDetails } from "./card-details.js";
import { buildMarkdown } from "./build-markdown.js";
import { reportStyle } from "./report-style.js";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const plain = (s: string) => escape(s.replace(/\\([\\`*_[\]|~#+.-])/g, "$1")
  .replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&"));
const short = (s: string) => escape(s.replace(/^\[[^\]]+\]\s*/u, "") || s);
const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const fmt = (n: number | undefined) => n == null ? "—" : nf.format(n);

// Read just the notation emitted by buildMarkdown. No raw HTML, embedded
// images, arbitrary Markdown links or model-provided styles are interpreted.
function inline(s: string): string {
  const pattern = /(?<!\\)\[((?:\\.|[^\]\\])*)\]\((#card-\d+|<https?:\/\/[^<>\\\s]+>)\)|(?<!\\)\*\*((?:\\.|[^*\\])*)\*\*/g;
  let html = "", cursor = 0;
  for (const match of s.matchAll(pattern)) {
    html += plain(s.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    if (match[3] != null) html += "<strong>" + inline(match[3]) + "</strong>";
    else {
      const url = match[2].replace(/^<|>$/g, "");
      html += `<a rel="noreferrer" href="${escape(url)}">${plain(match[1])}</a>`;
    }
  }
  return html + plain(s.slice(cursor));
}

function block(s: string) {
  if (s.startsWith("#### ")) return "<h4>" + inline(s.slice(5)) + "</h4>";
  if (s.startsWith("- ")) return "<ul>" + s.split("\n").map(x => "<li>" + inline(x.slice(2)) + "</li>").join("") + "</ul>";
  if (s.startsWith("| ")) {
    const [heads, , ...body] = s.split("\n");
    const numeric = /Mean|P10|Regular bonus|Purchase step|Skill ID/.test(heads);
    const row = (line: string, tag: string) => "<tr>" + line.slice(2, -2).split(" | ")
      .map(x => "<" + tag + ">" + inline(x) + "</" + tag + ">").join("") + "</tr>";
    return `<div class="scroll"><table class="${numeric ? "numeric" : "words"}"><thead>${row(heads, "th")}</thead><tbody>${body.map(x => row(x, "td")).join("")}</tbody></table></div>`;
  }
  return `<p${s.startsWith("**Point leaders") || s.startsWith("**Compared") ? ' class="callout"' : ""}>${inline(s)}</p>`;
}

function scoreboard(builds: BuildRecommendation[], art: Art) {
  const score = builds.some(b => b.simulation?.team_trials_points);
  const measure = (b: BuildRecommendation) => score ? b.simulation?.team_trials_points : b.simulation?.estimated_finish.skill_points;
  const values = builds.flatMap(b => {
    const d = measure(b);
    return d ? [d.p10, d.p90] : [];
  });
  const min = Math.min(...values), span = Math.max(...values) - min || 1;
  const percent = (n: number) => ((n - min) * 100 / span).toFixed(2) + "%";
  const heads = ["Runner", "Mean", "P10 to P90", "P10", "P50", "P90", "P10 SP", "Rental"];
  const rows = builds.map(b => {
    const c = b.deck.find(x => x.owned === false), d = measure(b);
    return `<tr><td><a href="#runner-${b.trainee.id}">${art("trainee", b.trainee.id, "face")}<span>${short(b.trainee.name)}<small>${escape(b.simulation?.deck_label ?? "#" + b.trainee.id)} · ${escape(b.simulation?.race_target?.style ?? b.target)}</small></span></a></td>
<td>${fmt(d?.mean)}</td><td>${d ? `<div class="track"><i style="left:${percent(d.p10)};width:${((d.p90 - d.p10) * 100 / span).toFixed(2)}%"></i><b style="left:${percent(d.p50)}"></b></div>` : "—"}</td>
<td>${fmt(d?.p10)}</td><td>${fmt(d?.p50)}</td><td>${fmt(d?.p90)}</td><td>${fmt(b.simulation?.estimated_finish.skill_points.p10)}</td><td>${c ? short(c.name) : "None"}</td></tr>`;
  });
  return `<section><div class="kicker">Recommended decks</div><h2>${score ? "Personal points per race" : values.length ? "Gross skill points" : "Training plans"}</h2>
${values.length ? '<p class="muted">Each bar spans P10 to P90. The dark marker is the median. Compare runners with the same goal and race conditions.</p>' : ""}
<div class="scroll"><table class="runners numeric"><thead><tr>${heads.map(x => "<th>" + x + "</th>").join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

type Art = (kind: "trainee" | "support_card", id: string, cls?: string) => string;

function deck(p: Plan, art: Art) {
  return '<div class="deck">' + p.deck.map(c =>
    `<a href="#card-${c.support_id}" class="${c.owned === false ? "rental" : ""}">${art("support_card", c.support_id)}
${short(c.name)}<small>${escape(c.role)} · LB${c.limit_break ?? "?"}${c.effective_level ? " · Lv " + c.effective_level : ""}</small></a>`
  ).join("") + "</div>";
}

// Only verified game-cache bytes are passed in. Store each bitmap once,
// even when several trainees use the same support at different stages.
export function buildHtml(builds: BuildRecommendation[], details: Record<string, CardDetails>,
  images: Record<string, string>, evidence?: { html: string; cards: Set<string>; decks: number; batches: number; careers: number }) {
  const styles = new Map<string, string>();
  const art: Art = (kind, id, cls = "") => {
    const data = images[kind + ":" + id], key = kind + "-" + id;
    if (!data || !/^[A-Za-z0-9+/]+=*$/.test(data))
      return `<span class="art missing ${cls}">#${id}</span>`;
    styles.set(key, "." + key + "{background-image:url(data:image/webp;base64," + data + ")}");
    return `<span aria-hidden="true" class="art ${key} ${cls}"></span>`;
  };
  // Reserve CSS for additional supports in the checked career appendix too.
  for (const id of evidence?.cards ?? []) art("support_card", id);
  const b = builds[0];
  const server = b.server === "ja" ? "JP" : "Global";
  const goals = builds.map(x => x.target.split(/\s*·\s*/));
  const shared = goals[0].filter((word, i) => goals.every(g => g[i] === word)).join(" · ");
  const title = shared || (builds.length > 1 ? "Team builds" : b.trainee.name);
  const blocks = buildMarkdown(builds, details).trim().split("\n\n");
  const parts: string[] = [`<header id="top">${art("trainee", b.trainee.id, "hero")}<div class="kicker">Umamusume &nbsp; / &nbsp; ${server} &nbsp; / &nbsp; ${escape(b.generated_at.slice(0, 10))}</div>
<h1>${escape(title)}</h1><p>${builds.every(r => r.scenario === b.scenario) ? escape(b.scenario) + " · " : ""}${plain(blocks[1])}</p>
${evidence?.decks ? `<p class="coverage">${fmt(evidence.careers)} saved careers · ${evidence.decks} deck results · ${evidence.batches} ${evidence.batches === 1 ? "job" : "jobs"}</p>` : ""}
<nav>${builds.map(x => `<a href="#runner-${x.trainee.id}">${art("trainee", x.trainee.id, "face")}${short(x.trainee.name)}</a>`).join("")}</nav></header>`,
    scoreboard(builds, art)];
  let runner = -1, variant = 0, opened = false;
  function close() {
    if (opened) parts.push("</details>");
    opened = false;
    parts.push('<a class="top" href="#top">↑ Back to overview</a></section>');
  }
  for (const line of blocks.slice(3)) {
    if (line.startsWith("## ")) {
      close();
      if (/^## \d+\. /.test(line)) {
        const row = builds[++runner];
        variant = 0;
        parts.push(`<section id="runner-${row.trainee.id}"><div class="runner">${art("trainee", row.trainee.id, "face")}<div><div class="kicker">Runner ${runner + 1} &nbsp; / &nbsp; #${row.trainee.id}</div><h2>${short(row.trainee.name)}</h2><small>${escape(row.trainee.name.match(/^\[([^\]]+)\]/)?.[1] ?? "")}</small></div></div>`);
        if (evidence?.html.includes('id="evidence-' + row.trainee.id + '"'))
          parts.push('<a class="evidence" href="#evidence-' + row.trainee.id + '">All tested decks, purchases and event choices ↓</a>');
      } else {
        runner = builds.length;
        parts.push("<section><h2>" + inline(line.slice(3)) + "</h2>");
      }
    } else if (line.startsWith("### ")) {
      if (opened) parts.push("</details>");
      const title = inline(line.slice(4));
      if (runner === builds.length) {
        const id = line.slice(9);
        parts.push(`<details id="card-${id}" open><summary>${title}</summary>${art("support_card", id, "refart")}`);
        opened = true;
      } else {
        const row = builds[runner];
        if (!variant) parts.push("<h3>" + title + "</h3>", deck(row, art));
        else {
          const alt = row.variants![variant - 1];
          const points = alt.simulation?.team_trials_points;
          parts.push(`<details><summary>${title}${points ? " · " + fmt(points.mean) + " pts" : alt.simulation ? "" : " · Untested"}</summary>`, deck(alt, art));
          opened = true;
        }
        variant++;
      }
    } else parts.push(block(line));
  }
  close();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${server} · ${escape(title)} · Umamusume Build Advisor</title>
<style>${reportStyle}${[...styles.values()].join("\n")}</style></head><body><main>${parts.join("\n")}${evidence?.html ?? ""}</main></body></html>`;
}
