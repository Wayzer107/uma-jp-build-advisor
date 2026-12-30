import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { App } from "@modelcontextprotocol/ext-apps";
import type { ImagePayload as ArtworkPayload, ImageRequest } from "../../types/game-images.js";
import type { BuildRecommendation, DeckSlot } from "../../types/recommendation.js";
import { buildArt, imageKey, trainingIcon } from "../../types/build-art.js";
import { Icon, shortName } from "./primitives";

type AppBridge = App;
type OpenAiBridge = { callTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> };

function parseArtwork(result: unknown): ArtworkPayload | null {
  if (!result || typeof result !== "object") return null;
  const envelope = result as { structuredContent?: unknown; content?: { type?: string; text?: string }[] };
  if (envelope.structuredContent && typeof envelope.structuredContent === "object")
    return envelope.structuredContent as ArtworkPayload;
  const text = envelope.content?.find((item) => item.type === "text")?.text;
  if (!text) return null;
  try {
    return JSON.parse(text) as ArtworkPayload;
  } catch {
    return null;
  }
}

async function callArtworkTool(
  app: AppBridge,
  requests: ImageRequest[],
  signal: AbortSignal,
): Promise<ArtworkPayload> {
  if (requests.length > 12) throw new Error("The artwork tool accepts at most twelve images per request.");
  const args = { requests, offset: 0 };
  const valid = (payload: ArtworkPayload | null) =>
    payload?.assets?.length &&
    typeof payload.next_offset === "number" &&
    payload.next_offset > 0 &&
    payload.next_offset <= requests.length &&
    payload.assets.every(
      (asset) =>
        requests.some((request) => imageKey(request) === asset.key) &&
        (asset.status !== "available" ||
          (asset.mime_type === "image/webp" && typeof asset.data_base64 === "string")),
    );
  let standardError: unknown;
  try {
    const result = await app.callServerTool(
      { name: "build.get_game_images", arguments: args },
      { signal, timeout: 15000 },
    );
    const payload = result.isError ? null : parseArtwork(result);
    if (valid(payload)) {
      return payload!;
    }
    standardError = new Error(
      result.isError ? "The MCP Apps image call failed." : "The MCP Apps image response was incomplete.",
    );
  } catch (error) {
    if (signal.aborted) throw error;
    standardError = error;
  }

  if (signal.aborted)
    throw standardError instanceof Error ? standardError : new Error("The artwork request was cancelled.");
  const compatibilityBridge = (window as Window & { openai?: OpenAiBridge }).openai;
  if (!compatibilityBridge?.callTool) {
    throw standardError instanceof Error
      ? standardError
      : new Error("The host could not call the artwork tool.");
  }

  const result = await new Promise<unknown>((resolve, reject) => {
    const onAbort = () => finish(new Error("The artwork request was cancelled."));
    const timer = window.setTimeout(() => finish(new Error("The artwork request timed out.")), 15000);
    function finish(error?: unknown, value?: unknown) {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve(value);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    compatibilityBridge.callTool!("build.get_game_images", args).then(
      (value) => finish(undefined, value),
      (error) => finish(error),
    );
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

type Images = Record<string, string>;
const Context = createContext<Images>({});
const Originals = createContext<{ current: Images }>({ current: {} });

// Keep the verified bytes behind visible Blob URLs. Export reads the same
// cache, then fills missing portraits only when the user requests HTML.
export function useReportArtwork() {
  const original = useContext(Originals);
  return async (app: AppBridge, builds: BuildRecommendation[], signal: AbortSignal,
    progress: (message: string) => void) => {
    const cache = original.current;
    const wanted = buildArt(builds).filter(r => r.kind !== "training_type");
    const find = (r: ImageRequest, variant: "portrait" | "preview") => cache[imageKey({ ...r, variant })];
    for (const variant of ["portrait", "preview"] as const) {
      const pending = wanted
        .filter(r => !find(r, "portrait") && (variant === "portrait" || !find(r, "preview")))
        .map(r => ({ ...r, variant }));
      const label = variant === "portrait" ? "Loading portraits" : "Checking previews";
      for (let offset = 0; offset < pending.length;) {
        signal.throwIfAborted();
        progress(label + " · " + (wanted.length - pending.length + offset) + " of " + wanted.length);
        const batch = pending.slice(offset, offset + 12);
        try {
          const payload = await callArtworkTool(app, batch, signal);
          signal.throwIfAborted();
          for (const asset of payload.assets) {
            if (asset.status === "available" && asset.data_base64) cache[asset.key] = asset.data_base64;
          }
          offset += payload.next_offset;
        } catch {
          signal.throwIfAborted();
          // A failed batch must not discard the rest of the report.
          offset += batch.length;
        }
      }
    }
    const images: Images = {};
    for (const r of wanted) {
      const data = find(r, "portrait") || find(r, "preview");
      if (data) images[r.kind + ":" + r.catalog_id] = data;
    }
    return { images, missing: wanted.length - Object.keys(images).length };
  };
}

export function Artwork({
  app,
  builds,
  initial,
  children,
}: {
  app: App;
  builds: BuildRecommendation[];
  initial?: ArtworkPayload;
  children: ReactNode;
}) {
  const [images, setImages] = useState<Images>({});
  const [missing, setMissing] = useState(false);
  const original = useRef<Images>({});
  useEffect(() => {
    const controller = new AbortController();
    const cache: Images = {};
    original.current = cache;
    const requests = buildArt(builds);
    const wanted = new Set(requests.map(imageKey));
    const resolved = new Set<string>();
    const urls: Images = {};
    function accept(payload: ArtworkPayload) {
      for (const asset of payload.assets) {
        if (!wanted.has(asset.key) || resolved.has(asset.key)) continue;
        if (asset.status === "available" && asset.mime_type === "image/webp" && asset.data_base64) {
          try {
            const blob = new Blob([base64ToBytes(asset.data_base64).buffer as ArrayBuffer], {
              type: "image/webp",
            });
            urls[asset.key] = URL.createObjectURL(blob);
            cache[asset.key] = asset.data_base64;
          } catch {
            continue;
          }
        }
        // A budget miss is retryable. A missing catalog identity is not.
        if (asset.status !== "unavailable" || !asset.reason?.includes("transfer budget"))
          resolved.add(asset.key);
      }
      setImages({ ...urls });
    }
    async function hydrate() {
      if (initial?.assets) accept(initial);
      let pending = requests.filter((r) => !resolved.has(imageKey(r)));
      while (pending.length && !controller.signal.aborted) {
        const batch = pending.slice(0, 12);
        const payload = await callArtworkTool(app, batch, controller.signal);
        if (controller.signal.aborted) return;
        accept(payload);
        pending = pending.slice(payload.next_offset);
      }
    }
    hydrate()
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted)
          setMissing(requests.some((r) => r.kind !== "training_type" && !urls[imageKey(r)]));
      });
    return () => {
      controller.abort();
      Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [app, builds, initial]);
  return (
    <Context.Provider value={images}>
      <Originals.Provider value={original}>{children}</Originals.Provider>
      {missing && (
        <p className="muted" role="status">
          Some artwork is unavailable. Select a card for its name and details.
        </p>
      )}
    </Context.Provider>
  );
}

export function Avatar({ build }: { build: BuildRecommendation }) {
  const images = useContext(Context);
  const key = `${build.server}:trainee:${build.trainee.id}:`;
  const url = images[key + "portrait"] ?? images[key + "preview"];
  return (
    <span className="avatar" aria-hidden="true">
      {url ? (
        <img src={url} alt="" />
      ) : (
        shortName(build.trainee.name)
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => s[0])
          .join("")
      )}
    </span>
  );
}

export function CardArt({
  server,
  slot,
  plain = false,
}: {
  server: BuildRecommendation["server"];
  slot: DeckSlot;
  plain?: boolean;
}) {
  const images = useContext(Context);
  const key = `${server}:support_card:${slot.support_id}:`;
  const src = images[key + "portrait"] ?? images[key + "preview"];
  const icon = images[`${server}:training_type:${trainingIcon(slot.role)}:icon`];
  const borrowed = !plain && slot.owned === false;
  return (
    <span className={`art${borrowed ? " rental" : ""}`} aria-hidden="true">
      {src ? <img src={src} alt="" /> : <span className="art-name">{shortName(slot.name)}</span>}
      {!plain && src && icon && <img className="type" src={icon} alt="" />}
      {borrowed && (
        <span className="rental-mark">
          <Icon name="bookmark" />
        </span>
      )}
    </span>
  );
}
