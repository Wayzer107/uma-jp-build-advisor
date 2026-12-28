import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import type { App } from "@modelcontextprotocol/ext-apps";
import { LineupResult, PresentationResult, type BuildRecommendation } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";
import type { ImagePayload } from "../../types/game-images.js";
import { Artwork, Avatar } from "./artwork";
import { BuildRow, serverName } from "./BuildRow";
import { Icon, shortName } from "./primitives";
import "./styles.css";

type Result = {
  builds: BuildRecommendation[];
  details: Record<string, CardDetails>;
  initial?: ImagePayload;
};

function parseResult(result: {
  structuredContent?: unknown;
  content: unknown[];
  _meta?: unknown;
}): Result | null {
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

function traineeLabels(builds: BuildRecommendation[]) {
  const names = builds.map((b) => shortName(b.trainee.name));
  return builds.map(({ trainee, target }, i) => {
    if (names.indexOf(names[i]) === names.lastIndexOf(names[i])) return names[i];
    if (!builds.some((b, j) => i !== j && b.trainee.name === trainee.name)) return trainee.name;
    return builds.some((b, j) => i !== j && b.trainee.name === trainee.name && b.target === target)
      ? `${names[i]} · ${i + 1}`
      : `${names[i]} · ${target}`;
  });
}

function Lineup({ app, result }: { app: App; result: Result }) {
  const { builds, details, initial } = result;
  const [active, setActive] = useState<number | null>(0);
  const [plans, setPlans] = useState(() => builds.map(() => 0));
  const [open, setOpen] = useState(() => builds.map(() => false));
  const comparing = active === null;
  const all = open.every(Boolean);
  const labels = traineeLabels(builds);
  const sameScenario = builds.every((b) => b.scenario === builds[0].scenario);

  // Selection is local. Hosts with context support can also resolve "this trainee"
  // on the next turn without a chat message or a new recommendation request.
  function shareSelection(index: number | null, plan = index === null ? 0 : plans[index]) {
    if (!app.getHostCapabilities()?.updateModelContext?.text) return;
    const b = index === null ? null : builds[index];
    const selection = b
      ? { server: b.server, trainee_id: b.trainee.id, target: b.target, scenario: b.scenario,
          deck: b.variants?.[plan - 1]?.label ?? "Recommended" }
      : { view: "All builds", trainee_ids: builds.map((build) => build.trainee.id) };
    void app.updateModelContext({
      content: [{ type: "text", text: "Umamusume Build View selection " + JSON.stringify(selection) }],
    }).catch(() => undefined);
  }
  function select(index: number | null) {
    setActive(index);
    shareSelection(index);
  }
  return (
    <Artwork app={app} builds={builds} initial={initial}>
      {builds.length > 1 && (
        <div className="trainees" role="group" aria-label="Switch trainee">
          {builds.map((build, i) => (
            <button key={i} aria-pressed={i === active} onClick={() => select(i)} title={build.trainee.name}>
              <Avatar build={build} />
              <span>{labels[i]}</span>
            </button>
          ))}
          <button aria-pressed={comparing} onClick={() => select(null)}>
            <Icon name="list" />
            <span>All builds</span>
          </button>
        </div>
      )}
      {comparing && (
        <header className="lineup-head">
          <div>
            <h1>
              Trainee builds <span>{builds.length}</span>
            </h1>
            <p>
              {serverName(builds[0])}
              {sameScenario && " · " + builds[0].scenario}
            </p>
          </div>
          <button
            className={all ? "toggle-all is-open" : "toggle-all"}
            onClick={() => setOpen(builds.map(() => !all))}
          >
            <Icon name="double" />
            {all ? "Collapse all" : "Expand all"}
          </button>
        </header>
      )}
      {builds.map((build, index) => (
        <BuildRow
          key={index}
          base={build}
          app={app}
          details={details}
          visible={comparing || active === index}
          single={!comparing}
          plan={plans[index]}
          setPlan={(plan) => {
            setPlans((prev) => prev.map((v, i) => (i === index ? plan : v)));
            shareSelection(index, plan);
          }}
          showScenario={!sameScenario}
          showOutfit={builds.some(
            (b, i) => i !== index && shortName(b.trainee.name) === shortName(build.trainee.name),
          )}
          open={!comparing || open[index]}
          toggle={() => setOpen((prev) => prev.map((v, i) => (i === index ? !v : v)))}
        />
      ))}
    </Artwork>
  );
}

function AppView() {
  const [state, setState] = useState<{ result: Result | null; version: number }>();
  const { app, isConnected, error } = useApp({
    appInfo: { name: "Umamusume Build Advisor", version: "0.12.0" },
    capabilities: {},
    onAppCreated: (bridge) => {
      bridge.ontoolresult = (result) => {
        const next = result.isError ? null : parseResult(result);
        setState((prev) => ({ result: next, version: (prev?.version ?? 0) + 1 }));
      };
    },
  });
  useHostStyleVariables(app, app?.getHostContext());
  return (
    <main>
      {error ? (
        <p role="alert">Couldn’t connect to ChatGPT. See the build in chat.</p>
      ) : state && !state.result ? (
        <p role="alert">Couldn’t load the build. Check the tool result in chat.</p>
      ) : app && state?.result ? (
        <Lineup app={app} key={state.version} result={state.result} />
      ) : (
        <p className="muted" role="status">
          {isConnected ? "Waiting for builds…" : "Connecting to the advisor…"}
        </p>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<AppView />);
