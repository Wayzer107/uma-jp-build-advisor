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
  const id = await writeSnapshot(scope(config, server), data, 86400000, fileLimit).catch(() => undefined);
  const uri = id ? "uma-report://build/" + server + "/" + id + "/" + filename : "file:///" + filename;
  const htmlName = filename.replace(/\.md$/, ".html");
  return {
    text,
    ref: id ? { server, report_id: id } : undefined,
    message: "Build reports · " + htmlName + " and " + filename +
      (id ? "\nRetrieve via build.get_report with server=" + server + " report_id=" + id +
        " format=html or markdown (up to 24h). For HTML continue at each next_offset until has_more=false." :
        "\nPrivate report storage unavailable. Use the local Build View export for displayed plans.") +
      "\nAttach the full illustrated HTML if supported. Otherwise point to Save HTML or Download .md in Build View." +
      (missing ? "\nVerified artwork missing for " + missing + " entries. IDs shown instead." : ""),
    embedded: { type: "resource" as const, resource: { uri, mimeType, text } },
    link: id ? { type: "resource_link" as const, uri, name: filename, mimeType, size: Buffer.byteLength(text) } : undefined,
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

export function registerBuildReports(server: McpServer) {
  const unavailable = "Build report unavailable or expired. Present the complete build again to generate a new file.";
  server.registerResource("Build report", new ResourceTemplate(uriTemplate, { list: undefined }), {
    mimeType, description: "Private Markdown for a completed Build View, including all trainees and alternatives.",
  }, async (uri, variables) => {
    const { filename, ...args } = variables;
    const file = await retrieve(request.parse(args)).catch(() => undefined);
    if (!file || filename !== file.filename) throw Error(unavailable);
    return { contents: [{ uri: uri.href, mimeType, text: file.text }] };
  });

  server.registerTool("build.get_report", {
    title: "Read a complete build report",
    description: "Return the exact offline illustrated HTML or Markdown for a final presentation on the same server. Start at offset 0. Concatenate content[0].text verbatim in order, following structuredContent.next_offset until has_more is false. Check total_chars before attaching. No new careers.",
    inputSchema: getFile,
    _meta: { ui: { visibility: ["model", "app"] } },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async (input: z.infer<typeof getFile>) => {
    const file = await retrieve(input).catch(() => undefined);
    const { offset, format } = input;
    const text = format === "html" ? file?.html : file?.text;
    if (!file || !text || offset >= text.length || /[\uDC00-\uDFFF]/.test(text[offset]))
      return { isError: true, content: [{ type: "text", text: file ? "Invalid report offset." : unavailable }] };
    let end = Math.min(offset + MCP_REPLY_BUDGET - 2048, text.length);
    while (Buffer.byteLength(JSON.stringify(text.slice(offset, end))) > MCP_REPLY_BUDGET - 2048)
      end = offset + Math.floor((end - offset) * 0.8);
    if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) --end;
    const meta = { filename: format === "html" ? file.filename.replace(/\.md$/, ".html") : file.filename,
      mimeType: format === "html" ? "text/html" : mimeType, total_chars: text.length,
      next_offset: end, has_more: end < text.length, missing_art: file.missing };
    return { content: [{ type: "text", text: text.slice(offset, end) }], _meta: meta, structuredContent: meta };
  });
}
