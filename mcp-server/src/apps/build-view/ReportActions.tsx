import { useEffect, useRef, useState } from "react";
import type { App } from "@modelcontextprotocol/ext-apps";
import { buildMarkdown, reportFilename } from "../../types/build-markdown.js";
import { buildHtml } from "../../types/build-html.js";
import { useReportArtwork } from "./artwork";
import { Icon } from "./primitives";
import type { Result } from "./replay";

type ReportFile = { filename: string; mimeType: string; text: string; missing?: number };
type Notice = { result: Result; message: string; pending?: boolean; manual?: string; retry?: ReportFile };

function downloadLocally({ filename, mimeType, text }: ReportFile) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([text], { type: mimeType + ";charset=utf-8" }));
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Give the browser time to consume the URL after the click.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

// The HTML saved with a presentation can contain additional career details.
// Never offer a partial file if the host drops metadata or truncates a page.
async function savedHtml(app: App, ref: NonNullable<Result["reportRef"]>, filename: string,
  signal: AbortSignal, progress: (message: string) => void): Promise<ReportFile> {
  const parts: string[] = [];
  let offset = 0, total = 0;
  for (;;) {
    signal.throwIfAborted();
    const response = await app.callServerTool({
      name: "build.get_report", arguments: { ...ref, format: "html", offset },
    }, { signal, timeout: 30_000 });
    const meta = (response._meta?.filename ? response._meta : response.structuredContent) as Record<string, unknown> | undefined;
    const chunk = response.content[0];
    if (response.isError || !meta || meta.filename !== filename ||
        (meta.mimeType != null && meta.mimeType !== "text/html") || typeof meta.total_chars !== "number" ||
        !Number.isSafeInteger(meta.total_chars) || (offset && total !== meta.total_chars) ||
        chunk?.type !== "text" || !chunk.text.length)
      throw Error("Incomplete HTML report.");
    total = meta.total_chars;
    parts.push(chunk.text);
    offset += chunk.text.length;
    if (meta.has_more === false && offset === total) {
      return { filename, mimeType: "text/html", text: parts.join(""),
        missing: typeof meta.missing_art === "number" ? meta.missing_art : 0 };
    }
    if (meta.has_more !== true || meta.next_offset !== offset || offset >= total)
      throw Error("Incomplete HTML report.");
    progress("Loading HTML report · " + Math.floor(100 * offset / total) + "%");
  }
}

// Only ever mounted for a complete result. Changing the visible tab, deck
// or refinement draft must not change the report or trigger another tool.
export function ReportActions({ app, result }: { app: App; result: Result }) {
  const [notice, setNotice] = useState<Notice>();
  const field = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const artwork = useReportArtwork();
  const { builds, details, reportRef } = result;
  const count = builds.reduce((sum, b) => sum + 1 + (b.variants?.length ?? 0), 0);
  const current = notice?.result === result ? notice : undefined;
  useEffect(() => () => request.current?.abort(), [result]);

  function browser(file: ReportFile, warning: string) {
    try {
      downloadLocally(file);
      setNotice({ result, message: warning + "If the download didn’t open, use Copy to save the Markdown." });
    } catch {
      setNotice({ result, message: warning + "Downloads aren’t available here. Use Copy to save the Markdown." });
    }
  }

  async function send(action: "html" | "markdown" | "copy") {
    request.current?.abort();
    request.current = new AbortController();
    const { signal } = request.current;
    const show = (message: string, extra?: Partial<Notice>) => {
      if (!signal.aborted) setNotice({ result, message, ...extra });
    };
    const progress = (message: string) => show(message, { pending: true });
    let file: ReportFile;
    let warning = "";
    try {
      const md = reportFilename(builds);
      if (action === "html") {
        const filename = md.replace(/\.md$/, ".html");
        progress("Preparing the HTML report…");
        const saved = reportRef?.server === builds[0].server
          ? await savedHtml(app, reportRef, filename, signal, progress).catch(() => undefined)
          : undefined;
        if (signal.aborted) return;
        if (saved) file = saved;
        else {
          const { images, missing } = await artwork(app, builds, signal, progress);
          if (signal.aborted) return;
          file = { filename, mimeType: "text/html", text: buildHtml(builds, details, images), missing };
          if (reportRef) warning = "Rebuilt from the displayed plans. Extra career details may be missing. ";
        }
        if (file.missing) warning += file.missing + (file.missing === 1 ? " image unavailable. " : " images unavailable. ");
      } else {
        file = { filename: md, mimeType: "text/markdown", text: result.markdown ?? buildMarkdown(builds, details) };
      }
    } catch {
      show("Couldn’t prepare this report. Ask to show the full build again.");
      return;
    }
    if (action === "copy") {
      try {
        await navigator.clipboard.writeText(file.text);
        show("Markdown copied.");
      } catch {
        show("Select the report below, then choose Copy on your device.", { manual: file.text });
      }
      return;
    }

    if (!app.getHostCapabilities()?.downloadFile) return browser(file, warning);
    progress(warning + "Waiting for the download…");
    try {
      const response = await app.downloadFile({
        contents: [{ type: "resource", resource: {
          uri: "file:///" + encodeURIComponent(file.filename), mimeType: file.mimeType, text: file.text,
        } }],
      }, { timeout: 30_000, signal });
      if (!response.isError) {
        show(warning + "Download requested for " + file.filename + ".");
        return;
      }
    } catch { /* The host may not support this file type or size. */ }
    // A rejection can be an explicit cancellation. Never attempt a second
    // download or touch the clipboard without another user action.
    show(warning + "Download cancelled or blocked. You can try your browser or copy Markdown.", { retry: file });
  }

  return (
    <section className="report" aria-label="Full build report">
      <div className="report-bar">
        <p className="roster-count">
          {builds.length} {builds.length === 1 ? "trainee" : "trainees"} · {count} {count === 1 ? "deck" : "decks"}
        </p>
        <div className="report-actions">
          <button className="report-save" aria-label="Download full HTML report with artwork" disabled={current?.pending}
            onClick={() => send("html")}>
            <Icon name="download" /> Save HTML
          </button>
          <button aria-label="Download full Markdown report" disabled={current?.pending} onClick={() => send("markdown")}>
            Download .md
          </button>
          <button aria-label="Copy full Markdown report" title="Copy full Markdown report" onClick={() => send("copy")}>
            <Icon name="copy" /> Copy<span>.md</span>
          </button>
        </div>
      </div>
      {current && (
        <div className="report-notice">
          <p role="status">{current.message}</p>
          <button aria-label={current.pending ? "Cancel export" : "Dismiss report message"}
            onClick={() => { request.current?.abort(); setNotice(undefined); }}><Icon name="close" /></button>
          {current.retry && (
            <button className="report-option" onClick={() => browser(current.retry!, "")}>Try browser download</button>
          )}
          {current.manual && (
            <>
              <textarea ref={field} readOnly rows={5} aria-label="Full Markdown report"
                value={current.manual} onFocus={e => e.currentTarget.select()} />
              <button className="report-option" onClick={() => { field.current?.focus(); field.current?.select(); }}>Select all</button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
