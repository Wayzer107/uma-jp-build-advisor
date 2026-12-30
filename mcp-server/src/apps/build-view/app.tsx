import { version } from "../../version.js";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import type { App } from "@modelcontextprotocol/ext-apps";
import { combineDelivery, hostDelivery, receive, unwrap, viewKey, type Envelope, type Result } from "./replay";
import type { BuildRecommendation } from "../../types/recommendation.js";
import { Artwork, Avatar } from "./artwork";
import { BuildRow, serverName } from "./BuildRow";
import { ReportActions } from "./ReportActions";
import { Icon, shortName } from "./primitives";
import "./styles.css";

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
  const [active, setActive] = useState<number | null>(result.initialIndex ?? 0);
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
          deck: b.variants?.[plan - 1]?.label ?? "Recommended", trainee_ids: builds.map(row => row.trainee.id) }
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
      <ReportActions app={app} result={result} />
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
          roster={builds}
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
  const [state, setState] = useState<Result | null>();
  const [progress, setProgress] = useState<string>();
  const current = useRef<Result | null>(null);
  const sequence = useRef(0);
  const last = useRef<Envelope | null>(null);
  const deliver = useRef<(result: Envelope) => void>(() => {});
  const [notice, setNotice] = useState("");
  // The host can emit the first delta synchronously during initialization,
  // before useApp publishes its connected app. Subscribe for the whole mount
  // so a readiness or draft transition cannot discard half of the result.
  useEffect(() => {
    const delta: Record<string, unknown> = {};
    function globals(event: Event) {
      const updated = (event as CustomEvent).detail?.globals;
      if (updated && !("toolOutput" in updated || "toolResponseMetadata" in updated)) return;
      if (updated && "toolOutput" in updated) delta.toolOutput = updated.toolOutput;
      if (updated && "toolResponseMetadata" in updated) delta.toolResponseMetadata = updated.toolResponseMetadata;
      const result = hostDelivery(delta);
      if (result) deliver.current(result);
    }
    window.addEventListener("openai:set_globals", globals);
    return () => window.removeEventListener("openai:set_globals", globals);
  }, []);
  const { app, isConnected, error } = useApp({
    appInfo: { name: "Umamusume Build Advisor", version },
    capabilities: {},
    onAppCreated: (bridge) => {
      deliver.current = (incoming) => {
        let result = unwrap(incoming);
        // Some hosts signal readiness before providing the MCP result.
        if (!result.isError && !result.structuredContent && !result.content.length && !result._meta) {
          const ready = hostDelivery();
          if (!ready && last.current) return;
          // On a remount receive() can still recover from widgetState alone.
          result = ready ?? result;
        }
        // The intermediate calls validate individual rows. Never show one of
        // them as a completed team, even when the host replays just the text.
        const first = result.content[0] as { type?: string; text?: string } | undefined;
        const receipt = first?.type === "text" && /^Lineup in progress \(([1-4])\/([2-5])\)/.exec(first.text ?? "");
        const pending = (result._meta as { lineup_progress?: { count?: number; total?: number } } | undefined)?.lineup_progress;
        if (receipt || pending?.count) {
          if (!current.current) setProgress(receipt ? receipt[1] + " of " + receipt[2] : pending?.count + " of " + pending?.total);
          return;
        }
        if (result.isError) {
          if (!current.current) {
            ++sequence.current;
            setProgress(undefined);
            setNotice(first?.type === "text" ? (first.text ?? "").slice(0, 360) : "The advisor could not validate this build.");
            setState(null);
          }
          return;
        }
        result = combineDelivery(last.current, result);
        last.current = result;
        const ticket = ++sequence.current;
        void receive(bridge, result, current.current).then(next => {
          if (ticket !== sequence.current) return;
          current.current = next;
          if (next) {
            setProgress(undefined);
            setNotice("");
          } else setNotice("The full build hasn’t loaded. Retry this saved result or open the HTML or Markdown file in chat.");
          setState(next);
        });
      };
      bridge.ontoolresult = result => deliver.current(result);
    },
  });
  useEffect(() => {
    if (!app || last.current) return;
    const initial = hostDelivery();
    if (initial) deliver.current(initial);
  }, [app]);
  useHostStyleVariables(app, app?.getHostContext());
  return (
    <main>
      {app && state ? (
        <Lineup app={app} key={viewKey(state)} result={state} />
      ) : error ? (
        <p role="alert">Couldn’t connect to ChatGPT. See the build in chat.</p>
      ) : progress ? (
        <p className="muted" role="status">Lineup draft · {progress} trainees checked</p>
      ) : state === null ? (
        <div><p role="alert">{notice}</p>
          {last.current && <button className="refine-cta" onClick={() => {
            setState(undefined);
            deliver.current(combineDelivery(hostDelivery() ?? null, last.current!));
          }}>Retry saved build</button>}
        </div>
      ) : (
        <p className="muted" role="status">
          {isConnected ? "Waiting for builds…" : "Connecting to the advisor…"}
        </p>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<AppView />);
