/**
 * Accept-header parsing and faux media type negotiation (RFC 9110 section 12.5.1).
 *
 * The registry below lists six experimental, unregistered media types that the edge
 * can compile deterministically, plus the two standard types (text/html, application/json)
 * that every canonical page also serves. Any other syntactically valid concrete
 * `type/subtype` is treated as a "custom" request: served as adaptive structured blocks
 * in permissive mode, or refused with 406 in strict mode.
 */

export type FauxKind = "comic" | "deck" | "podcast" | "flashcards" | "zine" | "spec-tree";
export type NegotiatedKind = FauxKind | "html" | "json" | "custom";
export type MediaTypeMode = "faux-builtin" | "standard" | "custom-synthesized" | "not-acceptable";

export interface FauxMediaType {
  kind: FauxKind;
  mediaType: string;
  aliases: string[];
  label: string;
  summary: string;
  /** Parameter names this compiler reads from the Accept media range. */
  params: Record<string, string>;
}

export interface StandardMediaType {
  kind: "html" | "json";
  mediaType: string;
  aliases: string[];
  label: string;
}

/** IANA top-level media types (https://www.iana.org/assignments/media-types/). */
export const IANA_TOP_LEVEL_TYPES: readonly string[] = [
  "application",
  "audio",
  "example",
  "font",
  "haptics",
  "image",
  "message",
  "model",
  "multipart",
  "text",
  "video",
];

export const FAUX_MEDIA_TYPES: readonly FauxMediaType[] = [
  {
    kind: "comic",
    mediaType: "comic/manga",
    aliases: ["application/vnd.aifocus.comic+json"],
    label: "Manga page",
    summary: "4-6 panel manga script: splash, debate, diagram, terminal, cliffhanger, epilogue.",
    params: {
      reading: "rtl | ltr (default rtl)",
      panels: "4 | 5 | 6 (default 6)",
      tone: "shonen | shojo | seinen | noir (default shonen)",
    },
  },
  {
    kind: "deck",
    mediaType: "deck/slides",
    aliases: ["application/x-slide-deck"],
    label: "Slide deck",
    summary: "Cover, thesis, numbered visual slides, pull-quote, takeaways, speaker notes.",
    params: { slides: "4-12 (default 8)", ratio: "16x9 | 4x3 (default 16x9)" },
  },
  {
    kind: "podcast",
    mediaType: "audio/podcast",
    aliases: ["text/x-podcast-script"],
    label: "Podcast script",
    summary: "Multi-host conversational script with chapters, timestamps, and emphasis.",
    params: { hosts: "1-3 (default 2)", pace: "wpm 120-200 (default 155)" },
  },
  {
    kind: "flashcards",
    mediaType: "study/flashcards",
    aliases: ["application/x-flashcards"],
    label: "Flashcards",
    summary: "Question/answer study cards with hints and section anchors.",
    params: { cards: "3-16 (default 8)" },
  },
  {
    kind: "zine",
    mediaType: "visual/zine",
    aliases: ["application/x-risograph-zine"],
    label: "Risograph zine",
    summary: "8-page single-sheet zine with imposition order and two ink layers.",
    params: { inks: "cobalt+coral (default) | fluoro-pink+teal" },
  },
  {
    kind: "spec-tree",
    mediaType: "code/spec-tree",
    aliases: ["application/x-architecture-blueprint"],
    label: "Spec tree",
    summary: "Entities, edges, node coordinates, and testable RFC-style assertions.",
    params: { depth: "1-2 (default 2)" },
  },
];

export const STANDARD_MEDIA_TYPES: readonly StandardMediaType[] = [
  { kind: "html", mediaType: "text/html", aliases: ["application/xhtml+xml"], label: "HTML article" },
  { kind: "json", mediaType: "application/json", aliases: [], label: "Structured JSON" },
];

export interface ParsedMediaRange {
  raw: string;
  type: string;
  subtype: string;
  essence: string;
  params: Record<string, string>;
  q: number;
  order: number;
  syntaxValid: boolean;
  syntaxError?: string;
}

const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function splitOutsideQuotes(input: string, separator: string): string[] {
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  let escaped = false;
  for (const ch of input) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (inQuotes && ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === separator && !inQuotes) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out;
}

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return v;
}

export function parseMediaRange(entry: string, order = 0): ParsedMediaRange | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  const parts = splitOutsideQuotes(trimmed, ";");
  const essenceRaw = (parts.shift() ?? "").trim().toLowerCase();
  const slash = essenceRaw.indexOf("/");
  const type = slash === -1 ? essenceRaw : essenceRaw.slice(0, slash);
  const subtype = slash === -1 ? "" : essenceRaw.slice(slash + 1);
  const range: ParsedMediaRange = {
    raw: trimmed,
    type,
    subtype,
    essence: essenceRaw,
    params: {},
    q: 1,
    order,
    syntaxValid: true,
  };
  if (slash === -1 || !type || !subtype) {
    range.syntaxValid = false;
    range.syntaxError = `"${essenceRaw}" is not a type/subtype media range`;
  } else if (!TOKEN_RE.test(type) || !TOKEN_RE.test(subtype)) {
    range.syntaxValid = false;
    range.syntaxError = `"${essenceRaw}" contains characters outside the RFC 9110 token grammar`;
  } else if (type === "*" && subtype !== "*") {
    range.syntaxValid = false;
    range.syntaxError = `"${essenceRaw}" is not a valid range: */subtype is not allowed`;
  }
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq === -1) {
      if (p.trim()) {
        range.syntaxValid = false;
        range.syntaxError = `parameter "${p.trim()}" has no value`;
      }
      continue;
    }
    const key = p.slice(0, eq).trim().toLowerCase();
    const value = unquote(p.slice(eq + 1));
    if (!TOKEN_RE.test(key)) {
      range.syntaxValid = false;
      range.syntaxError = `parameter name "${key}" is not an RFC 9110 token`;
      continue;
    }
    if (key === "q") {
      if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value)) {
        range.syntaxValid = false;
        range.syntaxError = `q-value "${value}" is outside the RFC 9110 qvalue grammar`;
        const n = Number(value);
        range.q = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
      } else {
        range.q = Number(value);
      }
      continue;
    }
    range.params[key] = value;
  }
  return range;
}

export function parseAcceptHeader(header: string | null | undefined): ParsedMediaRange[] {
  if (!header || !header.trim()) return [];
  const entries = splitOutsideQuotes(header.slice(0, 4096), ",");
  const ranges: ParsedMediaRange[] = [];
  entries.forEach((entry, i) => {
    const r = parseMediaRange(entry, i);
    if (r) ranges.push(r);
  });
  return ranges;
}

function specificityOf(r: ParsedMediaRange): number {
  if (r.type === "*") return 0;
  if (r.subtype === "*") return 1;
  return 2 + Object.keys(r.params).length;
}

export function sortRanges(ranges: ParsedMediaRange[]): ParsedMediaRange[] {
  return [...ranges].sort((a, b) => b.q - a.q || specificityOf(b) - specificityOf(a) || a.order - b.order);
}

export function findFauxByEssence(essence: string): FauxMediaType | undefined {
  return FAUX_MEDIA_TYPES.find((t) => t.mediaType === essence || t.aliases.includes(essence));
}

function findStandardByEssence(essence: string): StandardMediaType | undefined {
  return STANDARD_MEDIA_TYPES.find((t) => t.mediaType === essence || t.aliases.includes(essence));
}

export interface NegotiationResult {
  kind: NegotiatedKind | "none";
  mode: MediaTypeMode;
  /** Media type essence echoed in Content-Type. */
  mediaType: string;
  /** Range from the Accept header that selected this representation. */
  matchedRange: string;
  matchedEssence: string;
  params: Record<string, string>;
  q: number;
  source: "accept" | "query" | "default";
  strict: boolean;
  syntaxValid: boolean;
  syntaxErrors: string[];
  ianaTopLevelRegistered: boolean;
  ianaRegistered: boolean;
  ranges: ParsedMediaRange[];
  reason: string;
}

export function isIanaTopLevel(type: string): boolean {
  return IANA_TOP_LEVEL_TYPES.includes(type.toLowerCase());
}

export function negotiate(
  acceptHeader: string | null | undefined,
  options: { strict?: boolean; queryType?: string | null } = {}
): NegotiationResult {
  const strict = Boolean(options.strict);
  const fromQuery = Boolean(options.queryType && options.queryType.trim());
  const header = fromQuery ? (options.queryType as string) : acceptHeader ?? "";
  const ranges = parseAcceptHeader(header);
  const syntaxErrors = ranges.filter((r) => !r.syntaxValid).map((r) => r.syntaxError ?? r.raw);
  const syntaxValid = syntaxErrors.length === 0;
  const source: NegotiationResult["source"] = fromQuery ? "query" : ranges.length ? "accept" : "default";

  const base = {
    strict,
    syntaxValid,
    syntaxErrors,
    ranges,
    source,
  };

  const build = (
    kind: NegotiatedKind,
    mode: MediaTypeMode,
    mediaType: string,
    range: ParsedMediaRange | null,
    reason: string
  ): NegotiationResult => {
    const top = mediaType.split("/")[0];
    return {
      ...base,
      kind,
      mode,
      mediaType,
      matchedRange: range?.raw ?? "",
      matchedEssence: range?.essence ?? "",
      params: range ? { ...range.params } : {},
      q: range?.q ?? 1,
      ianaTopLevelRegistered: isIanaTopLevel(top),
      ianaRegistered: kind === "html" || kind === "json",
      reason,
    };
  };

  if (ranges.length === 0) {
    return build("html", "standard", "text/html", null, "No Accept header: default to text/html.");
  }

  for (const r of sortRanges(ranges)) {
    if (r.q <= 0 || !r.syntaxValid) continue;
    const faux = findFauxByEssence(r.essence);
    if (faux) {
      return build(faux.kind, "faux-builtin", r.essence, r, `Exact match on faux type ${faux.mediaType}.`);
    }
    const std = findStandardByEssence(r.essence);
    if (std) {
      return build(std.kind, "standard", std.mediaType, r, `Exact match on standard type ${std.mediaType}.`);
    }
    if (r.type === "*") {
      return build("html", "standard", "text/html", r, "*/* wildcard: serve the canonical text/html representation.");
    }
    if (r.subtype === "*") {
      const fauxByType = FAUX_MEDIA_TYPES.find((t) => t.mediaType.startsWith(`${r.type}/`));
      if (fauxByType) {
        return build(fauxByType.kind, "faux-builtin", fauxByType.mediaType, r, `${r.essence} matched ${fauxByType.mediaType}.`);
      }
      const stdByType = STANDARD_MEDIA_TYPES.find((t) => t.mediaType.startsWith(`${r.type}/`));
      if (stdByType) {
        return build(stdByType.kind, "standard", stdByType.mediaType, r, `${r.essence} matched ${stdByType.mediaType}.`);
      }
      continue;
    }
    if (!strict) {
      return build("custom", "custom-synthesized", r.essence, r, `${r.essence} is syntactically valid but unknown: synthesized adaptive blocks.`);
    }
  }

  if (!strict) {
    return build("html", "standard", "text/html", null, "No usable range (invalid syntax or q=0): fell back to text/html.");
  }
  return {
    ...base,
    kind: "none",
    mode: "not-acceptable",
    mediaType: "",
    matchedRange: "",
    matchedEssence: "",
    params: {},
    q: 0,
    ianaTopLevelRegistered: false,
    ianaRegistered: false,
    reason: "Strict mode: no range matches the bounded registry of 6 faux types plus text/html and application/json.",
  };
}

/** Formats a media type plus parameters for a Content-Type header value. */
export function formatMediaType(essence: string, params: Record<string, string>): string {
  const parts = [essence];
  for (const [k, v] of Object.entries(params)) {
    parts.push(TOKEN_RE.test(v) ? `${k}=${v}` : `${k}="${v.replace(/(["\\])/g, "\\$1")}"`);
  }
  return parts.join("; ");
}

export function allAlternateMediaTypes(): string[] {
  return [...STANDARD_MEDIA_TYPES.map((t) => t.mediaType), ...FAUX_MEDIA_TYPES.map((t) => t.mediaType)];
}

// ---------------------------------------------------------------------------
// SSRF guard for /transform?url=
// ---------------------------------------------------------------------------

export type UrlValidationResult =
  | { ok: true; url: URL; normalizedUrl: string }
  | { ok: false; error: string; code: "INVALID_URL" | "SSRF_BLOCKED" };

function isBlockedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some((n) => n > 255)) return true;
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase().split("%")[0];
  if (!h.includes(":")) return false;
  if (h === "::" || h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  if (h.startsWith("::ffff:") || h.startsWith("0:0:0:0:0:ffff:")) return true; // IPv4-mapped
  if (/^fe[89ab][0-9a-f]?:/.test(h)) return true; // link-local
  if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true; // unique local
  if (/^ff[0-9a-f]{0,2}:/.test(h)) return true; // multicast
  if (h.startsWith("100::") || h.startsWith("2001:db8:") || h.startsWith("64:ff9b:")) return true;
  if (h.startsWith("fd00:ec2::")) return true; // AWS IMDS IPv6
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);

export function validateRemoteHttpsUrl(rawUrl: string): UrlValidationResult {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return { ok: false, error: "url parameter is required.", code: "INVALID_URL" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Malformed URL.", code: "INVALID_URL" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: `Blocked protocol "${parsed.protocol}": only https:// is allowed.`, code: "SSRF_BLOCKED" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Blocked URL with embedded credentials.", code: "SSRF_BLOCKED" };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: `Blocked non-default port :${parsed.port}.`, code: "SSRF_BLOCKED" };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host) return { ok: false, error: "Missing hostname.", code: "INVALID_URL" };
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa")
  ) {
    return { ok: false, error: `Blocked internal hostname "${host}".`, code: "SSRF_BLOCKED" };
  }
  if (host.includes(":") || host.startsWith("[")) {
    if (isBlockedIpv6(host)) {
      return { ok: false, error: `Blocked private or loopback IPv6 literal "${host}".`, code: "SSRF_BLOCKED" };
    }
    return { ok: true, url: parsed, normalizedUrl: parsed.href };
  }
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) {
    return { ok: false, error: `Blocked numeric IP literal "${host}".`, code: "SSRF_BLOCKED" };
  }
  if (isBlockedIpv4(host)) {
    return { ok: false, error: `Blocked private, loopback, or metadata IPv4 address "${host}".`, code: "SSRF_BLOCKED" };
  }
  if (!host.includes(".")) {
    return { ok: false, error: `Blocked single-label hostname "${host}".`, code: "SSRF_BLOCKED" };
  }
  return { ok: true, url: parsed, normalizedUrl: parsed.href };
}
