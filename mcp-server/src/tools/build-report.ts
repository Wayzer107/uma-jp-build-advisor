import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig, type AdvisorConfig } from "../config.js";
import { readSnapshot, writeSnapshot } from "./lineup-replay.js";
import { ownerKey } from "./reuse.js";
import { loadGameImages } from "./game-images.js";
import { reportEvidence } from "./report-evidence.js";
import { MCP_REPLY_BUDGET } from "./response-budget.js";
import { buildArt } from "../types/build-art.js";
import { buildHtml } from "../types/build-html.js";
import { buildMarkdown, reportFilename } from "../types/build-markdown.js";
import type { BuildRecommendation } from "../types/recommendation.js";
import type { CardDetails } from "../types/card-details.js";

const mimeType = "text/markdown";
const uriTemplate = "uma-report://build/{server}/{report_id}/{filename}";
const request = z.object({ server: z.enum(["ja", "global"]), report_id: z.string().uuid() }).strict();
type Request = z.infer<typeof request>;
type File = { filename: string; text: string; html?: string; missing: number };
// Storage is private, compressed and capped independently of the wire limit.
const fileLimit = 12 * 1024 * 1024;
const scope = (config: AdvisorConfig, server: Request["server"]) => "report:" + ownerKey(config, server);

async function portraits(builds: BuildRecommendation[], cards: Set<string>) {
  const images: Record<string, string> = {};
  const requests = buildArt(builds).filter(r => r.kind !== "training_type")
    .map(r => ({ ...r, variant: "portrait" as const }));
  const included = new Set(requests.filter(r => r.kind === "support_card").map(r => r.catalog_id));
  for (const catalog_id of cards) if (!included.has(catalog_id))
    requests.push({ server: builds[0].server, catalog_id, kind: "support_card", variant: "portrait" });
  for (let offset = 0; offset < requests.length;) {
    const page = await loadGameImages(requests, offset);
    for (const asset of page.assets) {
      const row = requests[offset++];
      if (asset.status === "available" && asset.data_base64)
        images[row.kind + ":" + row.catalog_id] = asset.data_base64;
    }
    if (!page.assets.length) break;
  }
  return { images, missing: requests.length - Object.keys(images).length };
}

export async function publishReport(config: AdvisorConfig, builds: BuildRecommendation[], details: Record<string, CardDetails>) {
  const server = builds[0].server, filename = reportFilename(builds);
  const text = buildMarkdown(builds, details);
  const extra = Object.fromEntries(builds.flatMap(b => b.report_jobs ? [[b.trainee.id, b.report_jobs]] : []));
  const appendix = await reportEvidence(builds, extra);
  const { images, missing } = await portraits(builds, appendix.cards);
  const html = buildHtml(builds, details, images, appendix);
  const data: File = { filename, text, html, missing };
  const id = await writeSnapshot(scope(config, server), data, 86400000, fileLimit);
  const root = "uma-report://build/" + server + "/" + id + "/";
  const htmlName = filename.replace(/\.md$/, ".html");
  const resource = (name: string, type: string, body: string) => ({
    type: "resource_link" as const, uri: root + name, name, mimeType: type, size: Buffer.byteLength(body),
  });
  return {
    text,
    ref: { server, report_id: id },
    message: "Build reports · " + htmlName + " and " + filename +
      "\nAttach BOTH original files in your answer, including the illustrated HTML with runner and support artwork. Never substitute text-only HTML or require a widget click." +
      "\nRetrieve each via build.get_report with server=" + server + " report_id=" + id +
      " format=html then markdown (up to 24h). If missing, use build.get_context with server=" + server +
      " and topic=report=" + id + ":html:0 then :markdown:0. Concatenate content[0].text verbatim, using next_offset until has_more=false. Check total_chars." +
      (missing ? "\nVerified artwork missing for " + missing + " entries. IDs shown instead." : ""),
    embedded: { type: "resource" as const, resource: { uri: root + filename, mimeType, text } },
    link: resource(filename, mimeType, text),
    htmlLink: resource(htmlName, "text/html", html),
  };
}

async function retrieve({ server, report_id }: Request): Promise<File> {
  const { config } = await loadConfig();
  return await readSnapshot(scope(config, server), report_id, fileLimit) as File;
}

const getFile = request.extend({
  format: z.enum(["html", "markdown"]).default("html"),
  offset: z.number().int().min(0).default(0),
});
export const ReportChunkMeta = z.strictObject({
  filename: z.string(), mimeType: z.enum(["text/html", mimeType]), total_chars: z.number().int(),
  next_offset: z.number().int(), has_more: z.boolean(), missing_art: z.number().int(),
});
const unavailable = "Build report unavailable or expired. Present the complete build again to generate a new file.";
const failure = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

async function reportChunk(input: z.infer<typeof getFile>) {
  const file = await retrieve(input).catch(() => undefined);
  const { offset, format } = input;
  const text = format === "html" ? file?.html : file?.text;
  if (!file || !text || offset >= text.length || /[\uDC00-\uDFFF]/.test(text[offset]))
    return failure(file ? "Invalid report offset." : unavailable);
  let end = Math.min(offset + MCP_REPLY_BUDGET - 2048, text.length);
  while (Buffer.byteLength(JSON.stringify(text.slice(offset, end))) > MCP_REPLY_BUDGET - 2048)
    end = offset + Math.floor((end - offset) * 0.8);
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) --end;
  const meta = { filename: format === "html" ? file.filename.replace(/\.md$/, ".html") : file.filename,
    mimeType: format === "html" ? "text/html" : mimeType, total_chars: text.length,
    next_offset: end, has_more: end < text.length, missing_art: file.missing };
  return { content: [{ type: "text" as const, text: text.slice(offset, end) }], _meta: meta, structuredContent: meta };
}

// Cached tool lists may expose get_context without get_report. Reserve only the
// report= prefix and revalidate the same server, UUID, format and offset.
export function reportFromTopic(input: { server: Request["server"]; topic?: string }) {
  if (!input.topic || !/^report\s*=/i.test(input.topic)) return;
  const parts = /^report=([^:]+):(html|markdown):(0|[1-9]\d*)$/.exec(input.topic);
  const parsed = parts && Object.keys(input).length === 2 && getFile.safeParse({
    server: input.server, report_id: parts[1], format: parts[2], offset: Number(parts[3]),
  });
  if (!parsed || !parsed.success)
    return failure("Use only server and topic=report=<UUID>:html:0 or report=<UUID>:markdown:0. Continue at next_offset.");
  return reportChunk(parsed.data);
}

export function registerBuildReports(server: McpServer) {
  server.registerResource("Build report", new ResourceTemplate(uriTemplate, { list: undefined }), {
    description: "Private illustrated HTML and Markdown for a completed Build View, including all trainees and alternatives.",
  }, async (uri, variables) => {
    const { filename, ...args } = variables;
    const file = await retrieve(request.parse(args)).catch(() => undefined);
    if (file?.html && filename === file.filename.replace(/\.md$/, ".html"))
      return { contents: [{ uri: uri.href, mimeType: "text/html", text: file.html }] };
    if (!file || filename !== file.filename) throw Error(unavailable);
    return { contents: [{ uri: uri.href, mimeType, text: file.text }] };
  });

  server.registerTool("build.get_report", {
    title: "Read a complete build report",
    description: "Return the exact offline illustrated HTML or Markdown for a final presentation on the same server. Start at offset 0. Concatenate content[0].text verbatim in order, following structuredContent.next_offset until has_more is false. Check total_chars before attaching. No new careers.",
    inputSchema: getFile,
    _meta: { ui: { visibility: ["model", "app"] }, "openai/widgetAccessible": true },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, reportChunk);
}
