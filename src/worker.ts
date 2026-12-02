import {
  FAUX_MEDIA_TYPES,
  IANA_TOP_LEVEL_TYPES,
  STANDARD_MEDIA_TYPES,
  allAlternateMediaTypes,
  formatMediaType,
  negotiate,
  validateRemoteHttpsUrl,
  type NegotiationResult,
} from "./negotiate.ts";
import { BUILTIN_DOCS, extractDocFromHtml, getBuiltinDoc, utf8Bytes, type SourceDoc } from "./docs.ts";
import {
  compileComic,
  compileCustom,
  compileDeck,
  compileFlashcards,
  compilePodcast,
  compileSpecTree,
  compileZine,
  comicToSvg,
  detectShape,
  podcastToText,
  renderHtmlDoc,
  renderJsonDoc,
} from "./transforms.ts";

const MAX_REMOTE_BYTES = 512 * 1024;
const REMOTE_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const USER_AGENT = "malleable-accept-studio/0.1 (+https://malleable-accept-studio.kinlan-test.workers.dev)";
const FRAME_ANCESTORS = "frame-ancestors 'self' https://aifoc.us https://*.aifoc.us http://localhost:* http://127.0.0.1:*";

export const STUDIO_CSP = [
  "default-src 'self'",
  "script-src 'self' https://llmchannel.dev",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "frame-src 'self' https://llmchannel.dev",
  "connect-src 'self' http://localhost:11434 http://127.0.0.1:11434",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  FRAME_ANCESTORS,
].join("; ");

const REPRESENTATION_CSP = ["default-src 'none'", "img-src 'self' data:", "base-uri 'none'", FRAME_ANCESTORS].join("; ");

const EXPOSED_HEADERS = [
  "Content-Type",
  "Content-Location",
  "Vary",
  "Link",
  "X-IANA-Registered",
  "X-IANA-Top-Level",
  "X-Syntax-Valid-RFC9110",
  "X-Cache-Risk",
  "X-Source-Bytes",
  "X-Source-Url",
  "X-Source-Truncated",
  "X-Source-Redirects",
  "X-Extraction-Parser",
  "X-Media-Type-Mode",
  "X-Negotiated-Kind",
  "X-Negotiation-Source",
  "X-Negotiation-Strict",
  "X-Matched-Accept-Range",
  "X-Accept-Q",
  "X-Accept-Params-Applied",
  "X-Accept-Params-Ignored",
  "X-Body-Syntax",
  "X-Body-Bytes",
  "X-Shape-Heuristic",
].join(", ");

function baseHeaders(headers: Headers, csp: string): void {
  headers.set("Content-Security-Policy", csp);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Accept, Content-Type");
  headers.set("Access-Control-Expose-Headers", EXPOSED_HEADERS);
}

function jsonResponse(payload: unknown, status = 200, extra: Record<string, string> = {}, headOnly = false): Response {
  const body = JSON.stringify(payload, null, 2) + "\n";
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  baseHeaders(headers, REPRESENTATION_CSP);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(headOnly ? null : body, { status, headers });
}

function isTrue(v: string | null): boolean {
  return v === "1" || v === "true" || v === "yes";
}

export function withParam(base: string, key: string, value: string): string {
  const u = new URL(base, "https://x.invalid");
  u.searchParams.set(key, value);
  return u.pathname + u.search;
}

function linkHeader(basePath: string, canonical: string): string {
  const alts = allAlternateMediaTypes().map((t) => `<${withParam(basePath, "type", t)}>; rel="alternate"; type="${t}"`);
  alts.push(`<${withParam(withParam(basePath, "type", "comic/manga"), "export", "svg")}>; rel="alternate"; type="image/svg+xml"`);
  alts.push(`<${canonical}>; rel="canonical"`);
  return alts.join(", ");
}

function notAcceptable(request: Request, n: NegotiationResult, basePath: string, canonical: string): Response {
  const accept = request.headers.get("Accept") ?? "";
  return jsonResponse(
    {
      error: `406 Not Acceptable: strict mode serves only the bounded registry, and "${n.ranges.map((r) => r.essence).join(", ") || accept}" did not match it.`,
      code: "NOT_ACCEPTABLE",
      requestedAccept: accept,
      strict: true,
      syntaxValid: n.syntaxValid,
      reason: n.reason,
      available: allAlternateMediaTypes(),
      alternates: Object.fromEntries(allAlternateMediaTypes().map((t) => [t, withParam(basePath, "type", t)])),
      hint: "Remove ?strict=1 to let the edge synthesize adaptive blocks for unknown type/subtype values.",
    },
    406,
    {
      Vary: "Accept",
      Link: linkHeader(basePath, canonical),
      "X-Media-Type-Mode": "not-acceptable",
      "X-Negotiation-Strict": "true",
      "X-Syntax-Valid-RFC9110": String(n.syntaxValid),
      "X-Cache-Risk": "bounded-6-types",
    },
    request.method === "HEAD"
  );
}

interface Rendered {
  body: string;
  contentType: string;
  bodySyntax: "json" | "text" | "html" | "svg";
  applied: Record<string, string>;
  ignored: Record<string, string>;
  shape?: string;
}

type WithParams = { params: { applied: Record<string, string>; ignored: Record<string, string> } };

function renderRepresentation(doc: SourceDoc, n: NegotiationResult, selfUrl: string, basePath: string, exportSvg: boolean): Rendered {
  const json = (payload: WithParams, essence: string, extra: Partial<Rendered> = {}): Rendered => ({
    body: JSON.stringify(payload, null, 2) + "\n",
    contentType: formatMediaType(essence, payload.params.applied),
    bodySyntax: "json",
    applied: payload.params.applied,
    ignored: payload.params.ignored,
    ...extra,
  });
  switch (n.kind) {
    case "comic": {
      const comic = compileComic(doc, n.mediaType, n.params, selfUrl);
      if (exportSvg) {
        return { body: comicToSvg(comic), contentType: "image/svg+xml; charset=utf-8", bodySyntax: "svg", applied: comic.params.applied, ignored: comic.params.ignored };
      }
      return json(comic, n.mediaType);
    }
    case "deck":
      return json(compileDeck(doc, n.mediaType, n.params), n.mediaType);
    case "podcast": {
      const pod = compilePodcast(doc, n.mediaType, n.params);
      if (n.mediaType === "text/x-podcast-script") {
        return { body: podcastToText(pod), contentType: "text/x-podcast-script; charset=utf-8", bodySyntax: "text", applied: pod.params.applied, ignored: pod.params.ignored };
      }
      return json(pod, n.mediaType);
    }
    case "flashcards":
      return json(compileFlashcards(doc, n.mediaType, n.params), n.mediaType);
    case "zine":
      return json(compileZine(doc, n.mediaType, n.params), n.mediaType);
    case "spec-tree":
      return json(compileSpecTree(doc, n.mediaType, n.params), n.mediaType);
    case "custom": {
      const custom = compileCustom(doc, n.mediaType, n.params, selfUrl);
      return { ...json(custom, n.mediaType, { shape: custom.shape }), contentType: n.mediaType };
    }
    case "json":
      return { body: JSON.stringify(renderJsonDoc(doc), null, 2) + "\n", contentType: "application/json; charset=utf-8", bodySyntax: "json", applied: {}, ignored: n.params };
    default: {
      const alternates = allAlternateMediaTypes()
        .filter((t) => t !== "text/html")
        .map((t) => ({ type: t, href: withParam(basePath, "type", t) }));
      return { body: renderHtmlDoc(doc, alternates), contentType: "text/html; charset=utf-8", bodySyntax: "html", applied: {}, ignored: n.params };
    }
  }
}

export function representationResponse(request: Request, url: URL, doc: SourceDoc, basePath: string): Response {
  const strict = isTrue(url.searchParams.get("strict"));
  const n = negotiate(request.headers.get("Accept"), { strict, queryType: url.searchParams.get("type") });
  if (n.mode === "not-acceptable") return notAcceptable(request, n, basePath, doc.url);
  const exportSvg = url.searchParams.get("export") === "svg" && n.kind === "comic";
  const selfUrl = new URL(basePath, url.origin).toString();
  const r = renderRepresentation(doc, n, selfUrl, basePath, exportSvg);

  const essenceWithParams = n.kind === "custom" ? n.mediaType : formatMediaType(n.mediaType, r.applied);
  let contentLocation = withParam(basePath, "type", essenceWithParams);
  if (exportSvg) contentLocation = withParam(contentLocation, "export", "svg");
  const top = n.mediaType.split("/")[0];

  const headers = new Headers({
    "Content-Type": r.contentType,
    "Cache-Control": "no-cache",
    Vary: "Accept",
    "Content-Location": contentLocation,
    Link: linkHeader(basePath, doc.url),
    "X-IANA-Registered": String(exportSvg || n.ianaRegistered),
    "X-IANA-Top-Level": `${n.ianaTopLevelRegistered ? "registered" : "unregistered"} (${top})`,
    "X-Syntax-Valid-RFC9110": String(n.syntaxValid),
    "X-Cache-Risk": n.mode === "custom-synthesized" ? "unbounded-custom-cardinality" : "bounded-6-types",
    "X-Source-Bytes": String(doc.sourceBytes),
    "X-Source-Url": doc.url,
    "X-Extraction-Parser": doc.parser,
    "X-Media-Type-Mode": n.mode,
    "X-Negotiated-Kind": n.kind,
    "X-Negotiation-Source": n.source,
    "X-Negotiation-Strict": String(strict),
    "X-Matched-Accept-Range": n.matchedRange || "(none)",
    "X-Accept-Q": String(n.q),
    "X-Accept-Params-Applied": Object.entries(r.applied).map(([k, v]) => `${k}=${v}`).join("; ") || "(none)",
    "X-Accept-Params-Ignored": Object.entries(r.ignored).map(([k, v]) => `${k}=${v}`).join("; ") || "(none)",
    "X-Body-Syntax": r.bodySyntax,
    "X-Body-Bytes": String(utf8Bytes(r.body)),
  });
  if (r.shape) headers.set("X-Shape-Heuristic", r.shape);
  baseHeaders(headers, REPRESENTATION_CSP);
  if (exportSvg && isTrue(url.searchParams.get("download"))) {
    headers.set("Content-Disposition", `attachment; filename="${doc.slug}-manga.svg"`);
  }
  return new Response(request.method === "HEAD" ? null : r.body, { status: 200, headers });
}

// ---------------------------------------------------------------------------
// Remote fetch with the SSRF guard applied to every redirect hop
// ---------------------------------------------------------------------------

type RemoteResult =
  | { ok: true; finalUrl: string; html: string; bytes: number; truncated: boolean; redirects: number }
  | { ok: false; status: number; code: string; error: string; url: string };

async function readBounded(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) return { text: "", bytes: 0, truncated: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.byteLength > max) {
      chunks.push(value.subarray(0, max - total));
      total = max;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return { text: new TextDecoder("utf-8").decode(all), bytes: total, truncated };
}

export async function fetchRemoteHtml(rawUrl: string, fetcher: typeof fetch = fetch): Promise<RemoteResult> {
  const first = validateRemoteHttpsUrl(rawUrl);
  if (!first.ok) return { ok: false, status: 400, code: first.code, error: first.error, url: rawUrl };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);
  let current = first.normalizedUrl;
  let redirects = 0;
  try {
    while (true) {
      const res = await fetcher(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1" },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        const loc = res.headers.get("Location");
        if (!loc) return { ok: false, status: 502, code: "INVALID_REDIRECT", error: "Redirect without a Location header.", url: current };
        if (redirects >= MAX_REDIRECTS) return { ok: false, status: 502, code: "TOO_MANY_REDIRECTS", error: `More than ${MAX_REDIRECTS} redirects.`, url: current };
        let next: string;
        try {
          next = new URL(loc, current).href;
        } catch {
          return { ok: false, status: 502, code: "INVALID_REDIRECT", error: `Malformed Location "${loc}".`, url: current };
        }
        const hop = validateRemoteHttpsUrl(next);
        if (!hop.ok) return { ok: false, status: 400, code: hop.code, error: `Redirect blocked by SSRF guard: ${hop.error}`, url: next };
        current = hop.normalizedUrl;
        redirects += 1;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        return { ok: false, status: 502, code: "UPSTREAM_HTTP_ERROR", error: `Upstream responded ${res.status}.`, url: current };
      }
      const ct = (res.headers.get("Content-Type") ?? "text/html").toLowerCase();
      if (!ct.includes("text/html") && !ct.includes("xhtml") && !ct.includes("text/plain")) {
        await res.body?.cancel();
        return { ok: false, status: 415, code: "UNSUPPORTED_MEDIA_TYPE", error: `Expected HTML upstream, got "${ct}".`, url: current };
      }
      const { text, bytes, truncated } = await readBounded(res.body, MAX_REMOTE_BYTES);
      return { ok: true, finalUrl: current, html: text, bytes, truncated, redirects };
    }
  } catch (err) {
    const timeout = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
    return {
      ok: false,
      status: timeout ? 504 : 502,
      code: timeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_FETCH_ERROR",
      error: timeout ? `Timed out after ${REMOTE_TIMEOUT_MS} ms.` : `Fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      url: current,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function handleTransform(request: Request, url: URL, fetcher: typeof fetch): Promise<Response> {
  const target = url.searchParams.get("url") ?? "";
  const remote = await fetchRemoteHtml(target, fetcher);
  if (!remote.ok) {
    return jsonResponse({ error: remote.error, code: remote.code, url: remote.url }, remote.status, { Vary: "Accept" }, request.method === "HEAD");
  }
  const doc = await extractDocFromHtml(remote.html, remote.finalUrl, remote.bytes);
  const basePath = withParam("/transform", "url", remote.finalUrl);
  const res = representationResponse(request, url, doc, basePath);
  res.headers.set("X-Source-Truncated", String(remote.truncated));
  res.headers.set("X-Source-Redirects", String(remote.redirects));
  return res;
}

function handlePages(request: Request, url: URL): Response {
  const slug = url.pathname.replace(/^\/pages\/?/, "").replace(/\/+$/, "");
  if (!slug) {
    return jsonResponse(
      {
        pages: BUILTIN_DOCS.map((d) => ({ slug: d.slug, title: d.title, summary: d.summary, path: `/pages/${d.slug}`, canonical: d.url })),
        mediaTypes: allAlternateMediaTypes(),
      },
      200,
      {},
      request.method === "HEAD"
    );
  }
  const doc = getBuiltinDoc(slug);
  if (!doc) {
    return jsonResponse({ error: `Unknown page "${slug}".`, pages: BUILTIN_DOCS.map((d) => d.slug) }, 404, {}, request.method === "HEAD");
  }
  return representationResponse(request, url, doc, `/pages/${doc.slug}`);
}

function handleExplain(request: Request, url: URL): Response {
  const accept = url.searchParams.get("accept") ?? request.headers.get("Accept") ?? "";
  const strict = isTrue(url.searchParams.get("strict"));
  const n = negotiate(accept, { strict });
  return jsonResponse(
    {
      accept,
      strict,
      result: {
        kind: n.kind,
        mode: n.mode,
        mediaType: n.mediaType,
        matchedRange: n.matchedRange,
        params: n.params,
        q: n.q,
        reason: n.reason,
        syntaxValid: n.syntaxValid,
        syntaxErrors: n.syntaxErrors,
        ianaTopLevelRegistered: n.ianaTopLevelRegistered,
        shapeHeuristic: n.kind === "custom" ? detectShape(n.mediaType) : null,
      },
      ranges: n.ranges,
    },
    200,
    {},
    request.method === "HEAD"
  );
}

function handleTypes(request: Request): Response {
  return jsonResponse(
    {
      faux: FAUX_MEDIA_TYPES,
      standard: STANDARD_MEDIA_TYPES,
      ianaTopLevelTypes: IANA_TOP_LEVEL_TYPES,
      custom: "Any other syntactically valid type/subtype: custom-synthesized (permissive) or 406 (strict).",
    },
    200,
    {},
    request.method === "HEAD"
  );
}

async function fetchHtmlAsset(request: Request, env: Env, candidates: string[]): Promise<Response> {
  let last: Response | null = null;
  for (const path of candidates) {
    const res = await env.ASSETS.fetch(new Request(new URL(path, request.url).toString(), { method: "GET", redirect: "manual" }));
    if (res.status === 200) return res;
    await res.body?.cancel();
    last = res;
  }
  return last ?? new Response("Not found", { status: 404 });
}

async function serveStudio(request: Request, env: Env, candidates = ["/index.html", "/"]): Promise<Response> {
  const asset = await fetchHtmlAsset(request, env, candidates);
  const headers = new Headers(asset.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-cache");
  headers.delete("X-Frame-Options");
  baseHeaders(headers, STUDIO_CSP);
  headers.delete("Access-Control-Allow-Origin");
  headers.delete("Access-Control-Allow-Methods");
  headers.delete("Access-Control-Allow-Headers");
  headers.delete("Access-Control-Expose-Headers");
  return new Response(request.method === "HEAD" ? null : asset.body, { status: asset.status, headers });
}

async function serveAsset(request: Request, env: Env): Promise<Response> {
  const asset = await env.ASSETS.fetch(request);
  const headers = new Headers(asset.headers);
  headers.set("Cache-Control", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.delete("X-Frame-Options");
  return new Response(request.method === "HEAD" ? null : asset.body, { status: asset.status, headers });
}

export async function handleRequest(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (request.method === "OPTIONS") {
      const headers = new Headers();
      baseHeaders(headers, REPRESENTATION_CSP);
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: `Method ${request.method} not allowed.` }, 405, { Allow: "GET, HEAD, OPTIONS" });
    }
    if (url.pathname === "/" || url.pathname === "/index.html") return await serveStudio(request, env);
    if (url.pathname === "/app" || url.pathname === "/app/" || url.pathname === "/app/index.html") return await serveStudio(request, env, ["/app/", "/app/index.html"]);
    if (url.pathname === "/pages" || url.pathname.startsWith("/pages/")) return handlePages(request, url);
    if (url.pathname === "/transform") return await handleTransform(request, url, fetcher);
    if (url.pathname === "/api/negotiate") return handleExplain(request, url);
    if (url.pathname === "/api/types") return handleTypes(request);
    if (url.pathname.startsWith("/api/")) return jsonResponse({ error: "Not found" }, 404);
    return await serveAsset(request, env);
  } catch (err) {
    console.error(JSON.stringify({ message: "worker error", path: url.pathname, error: err instanceof Error ? err.message : String(err) }));
    return jsonResponse({ error: "Internal worker error" }, 500);
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
} satisfies ExportedHandler<Env>;
