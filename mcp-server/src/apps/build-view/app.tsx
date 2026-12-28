import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import type { App } from "@modelcontextprotocol/ext-apps";
import { PresentationResult, type BuildRecommendation } from "../../types/recommendation.js";
import type { CardDetails } from "../../types/card-details.js";
import type { ImagePayload } from "../../types/game-images.js";
import { Artwork } from "./artwork";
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
  const parsed = PresentationResult.safeParse(payload);
  if (!parsed.success) return null;
  const { additional_builds = [], ...first } = parsed.data;
  if (additional_builds.some((row) => row.server !== first.server)) return null;
  const meta = result._meta as { artwork?: ImagePayload; card_details?: Result["details"] } | undefined;
  return { builds: [first, ...additional_builds], initial: meta?.artwork, details: meta?.card_details ?? {} };
}

function Lineup({ app, result }: { app: App; result: Result }) {
  const { builds, details, initial } = result;
  const single = builds.length === 1;
  const [open, setOpen] = useState(() => builds.map(() => single));
  const all = open.every(Boolean);
  const sameScenario = builds.every((b) => b.scenario === builds[0].scenario);
  return (
    <Artwork app={app} builds={builds} initial={initial}>
      {!single && (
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
          single={single}
          showScenario={!sameScenario}
          showOutfit={builds.some(
            (b, i) => i !== index && shortName(b.trainee.name) === shortName(build.trainee.name),
          )}
          open={open[index]}
          toggle={() => setOpen((prev) => prev.map((v, i) => (i === index ? !v : v)))}
        />
      ))}
    </Artwork>
  );
}

function AppView() {
  const [state, setState] = useState<{ result: Result | null; version: number }>();
  const { app, isConnected, error } = useApp({
    appInfo: { name: "Umamusume Build Advisor", version: "0.10.0" },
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
