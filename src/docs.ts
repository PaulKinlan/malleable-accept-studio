/**
 * Canonical source documents. Built-in pages are hand-authored structured content;
 * remote pages are extracted with Cloudflare's streaming HTMLRewriter (with a small
 * regex fallback used in Node unit tests where HTMLRewriter does not exist).
 */

export interface DocSection {
  heading: string;
  paragraphs: string[];
  quotes: string[];
  code: string[];
  list: string[];
}

export interface SourceDoc {
  slug: string;
  title: string;
  url: string;
  summary: string;
  author: string;
  tags: string[];
  sections: DocSection[];
  sourceBytes: number;
  parser: "builtin-structured" | "htmlrewriter" | "regex-fallback";
  sourceKind: "builtin" | "remote";
}

function section(heading: string, paragraphs: string[], extra: Partial<DocSection> = {}): DocSection {
  return { heading, paragraphs, quotes: extra.quotes ?? [], code: extra.code ?? [], list: extra.list ?? [] };
}

const RAW_BUILTINS: Omit<SourceDoc, "sourceBytes" | "parser" | "sourceKind">[] = [
  {
    slug: "hyper-content-negotiation",
    title: "Hyper content negotiation",
    url: "https://aifoc.us/hyper-content-negotiation/",
    author: "Paul Kinlan",
    summary:
      "HTTP has carried an Accept header for thirty years. If a server can transform content into any representation, one canonical URL could answer with a comic, a podcast, or a slide deck depending on what the client asks for.",
    tags: ["http", "accept", "content-negotiation", "hypermedia", "llm"],
    sections: [
      section(
        "Thirty years of Accept",
        [
          "Every browser request already carries an Accept header listing the media types the client can handle, ranked with q-values.",
          "Servers mostly ignore it for documents. CDNs use it to pick AVIF or WebP images, but almost nobody uses it to change the mode of a document.",
        ],
        {
          code: ["GET /index.html HTTP/1.1\nAccept: text/html, text/plain;q=0.9, text/*;q=0.8, */*;q=0.7"],
        }
      ),
      section(
        "One URL, many shapes",
        [
          "The web treats a URL as an identifier for a resource, not for a file. A resource can have many representations.",
          "Instead of minting /article.mp4, /article.md and /article-slides for every format, the server can negotiate the representation on the same canonical URL.",
          "The old model is one URL per format; the new model is one URL per idea, with the representation chosen at request time.",
        ],
        {
          quotes: ["The web is a hypermedia platform and it can be far more flexible than we treat it today."],
        }
      ),
      section(
        "Transforms at the edge",
        [
          "An edge worker can parse the canonical page once and compile it into structured scripts: panels for a comic, turns for a podcast, slides for a deck.",
          "Deterministic compilers are cheap and cacheable, but they only rearrange what the source already says. Model-based rewriting adds voice and drama, but costs latency and can produce hallucinated output.",
        ],
        {
          list: [
            "Parse the source with a streaming HTML parser",
            "Pick the representation from the Accept header",
            "Compile sections into the target structure",
            "Emit Vary: Accept so caches keep variants apart",
          ],
        }
      ),
      section(
        "The cache problem",
        [
          "Vary: Accept tells shared caches to key responses on the Accept header. A bounded set of media types keeps the cache healthy.",
          "Free-form types and prompts in headers explode the number of cache keys. Every unique string is a cache miss, so unbounded negotiation trades hit rate for flexibility.",
        ]
      ),
      section(
        "What would need to change",
        [
          "Faux types such as comic/manga are syntactically valid under RFC 9110 but not registered with IANA, and comic is not a registered top-level type at all.",
          "Should user agents be able to ask for a mode of consumption rather than a file format? A registered parameter scheme, or a new client hint, would be needed before this works outside experiments.",
        ]
      ),
    ],
  },
  {
    slug: "browser-delivered-vms",
    title: "Browser-delivered virtual machines",
    url: "https://aifoc.us/the-browser-is-the-sandbox/",
    author: "Paul Kinlan",
    summary:
      "A full Linux virtual machine can boot inside a browser tab from a URL. The browser becomes the hypervisor, the network is the disk, and the tab's origin is the isolation boundary.",
    tags: ["webassembly", "virtual-machines", "sandbox", "isolation", "origin"],
    sections: [
      section(
        "A computer behind a link",
        [
          "WebAssembly emulators such as v86 and container2wasm can boot a Linux kernel inside a tab with no install step.",
          "Sharing a link to a running environment is faster than sharing installation instructions, and the environment is identical for every visitor.",
        ]
      ),
      section(
        "The tab is the hypervisor",
        [
          "Instead of trusting a native hypervisor, the VM inherits the browser's process isolation, the same-origin policy, and the permission model.",
          "A native VM can reach the host network by default, but a browser VM can only reach what fetch, WebSocket, and WebTransport allow.",
        ],
        {
          quotes: ["The browser is already the most widely deployed sandbox on the planet."],
        }
      ),
      section(
        "Disks stream over HTTP",
        [
          "Block devices load lazily with HTTP range requests, so a 2 GB image boots after fetching a few megabytes.",
          "OPFS gives the guest a persistent writable overlay that survives reloads but stays scoped to the origin.",
        ],
        {
          code: ["const disk = await navigator.storage.getDirectory();\nconst overlay = await disk.getFileHandle('rootfs.qcow2', { create: true });"],
          list: ["Range requests for read-only base layers", "OPFS for the writable overlay", "Service worker for offline boot"],
        }
      ),
      section(
        "Where it breaks",
        [
          "Emulation costs CPU: x86 guests in JavaScript or WebAssembly run several times slower than native code.",
          "Networking needs a relay because raw sockets are not exposed to pages, and memory is capped by the tab's limits.",
        ]
      ),
      section(
        "Agents in a box",
        [
          "A disposable VM per agent task gives a coding agent a real shell without touching the host.",
          "Closing the tab must destroy the environment; the open question is how to grant a VM narrow, revocable access to the files a task needs.",
        ]
      ),
    ],
  },
  {
    slug: "zero-trust-agent-boundary",
    title: "The zero-trust agent boundary",
    url: "https://aifoc.us/where-agents-actually-run/",
    author: "Paul Kinlan",
    summary:
      "Agents act with delegated authority on untrusted content. A zero-trust boundary treats every tool call as a request from an unverified party and checks capability, origin, and intent at the edge of each action.",
    tags: ["agents", "security", "zero-trust", "capabilities", "prompt-injection"],
    sections: [
      section(
        "Delegated authority",
        [
          "An agent runs with the user's credentials, but the instructions it follows can come from any page it reads.",
          "Prompt injection is not a bug in one model; it is a property of mixing data and instructions in one context window.",
        ]
      ),
      section(
        "Never trust the transcript",
        [
          "A traditional app trusts its own code path, but an agent's next action is generated output that may be steered by retrieved content.",
          "Every tool call should be treated like an inbound request from the internet: authenticate it, authorize it, and log it.",
        ],
        {
          quotes: ["Every tool call is a request from a stranger until proven otherwise."],
        }
      ),
      section(
        "Capabilities, not ambient access",
        [
          "Instead of a single token with broad scope, the boundary hands out narrow capabilities: one origin, one method, one time window.",
          "Capabilities can be attenuated and revoked, so a compromised step loses access without the user rotating every credential.",
        ],
        {
          list: [
            "Scope each grant to one origin and one verb",
            "Expire grants after the task completes",
            "Require user confirmation for irreversible actions",
            "Record a signed receipt for every call",
          ],
          code: ['{ "cap": "fetch", "origin": "https://api.example", "methods": ["GET"], "ttl": 300 }'],
        }
      ),
      section(
        "The boundary lives outside the model",
        [
          "A policy check written in code is deterministic, while a model asked to police itself is not.",
          "The gateway must run in a separate process or origin so injected instructions cannot edit the policy that constrains them.",
        ]
      ),
      section(
        "Open problems",
        [
          "How does a user review hundreds of fine-grained grants without approving everything by reflex?",
          "Which party signs the receipt when an agent chains tools across three origins?",
        ]
      ),
    ],
  },
];

const enc = new TextEncoder();

export function utf8Bytes(text: string): number {
  return enc.encode(text).byteLength;
}

export const BUILTIN_DOCS: readonly SourceDoc[] = RAW_BUILTINS.map((d) => ({
  ...d,
  sourceBytes: utf8Bytes(JSON.stringify(d)),
  parser: "builtin-structured",
  sourceKind: "builtin",
}));

export function getBuiltinDoc(slug: string): SourceDoc | undefined {
  return BUILTIN_DOCS.find((d) => d.slug === slug);
}

// ---------------------------------------------------------------------------
// HTML extraction
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  mldr: "\u2026",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  middot: "\u00b7",
  bull: "\u2022",
  rarr: "\u2192",
  larr: "\u2190",
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return m;
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    return ENTITIES[body.toLowerCase()] ?? m;
  });
}

function clean(text: string): string {
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

interface RawItem {
  kind: "h1" | "h2" | "h3" | "p" | "blockquote" | "pre" | "li";
  text: string;
}

const MAX_SECTIONS = 12;
const BYLINE_RE = /^(published|posted|written by|last updated|updated on)\b/i;
const MAX_ITEMS = 220;

function slugFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const tail = u.pathname.split("/").filter(Boolean).pop() ?? u.hostname;
    return tail.replace(/\.[a-z0-9]+$/i, "").replace(/[^a-z0-9-]+/gi, "-").toLowerCase().slice(0, 64) || "page";
  } catch {
    return "page";
  }
}

function itemsToDoc(
  items: RawItem[],
  meta: { title: string; description: string; author: string; keywords: string },
  url: string,
  sourceBytes: number,
  parser: SourceDoc["parser"]
): SourceDoc {
  const sections: DocSection[] = [];
  let h1 = "";
  let current: DocSection | null = null;
  const intro = section("Introduction", []);
  for (const item of items.slice(0, MAX_ITEMS)) {
    if (!item.text) continue;
    if (item.kind === "h1") {
      if (!h1) h1 = item.text;
      continue;
    }
    if (item.kind === "h2" || item.kind === "h3") {
      if (sections.length >= MAX_SECTIONS) break;
      current = section(item.text.slice(0, 120), []);
      sections.push(current);
      continue;
    }
    const target = current ?? intro;
    if (item.kind === "p" && item.text.length > 30 && !BYLINE_RE.test(item.text)) target.paragraphs.push(item.text.slice(0, 600));
    else if (item.kind === "blockquote") target.quotes.push(item.text.slice(0, 300));
    else if (item.kind === "pre") target.code.push(item.text.slice(0, 600));
    else if (item.kind === "li" && item.text.length > 3) target.list.push(item.text.slice(0, 200));
  }
  if (intro.paragraphs.length || intro.quotes.length || intro.code.length || intro.list.length) {
    sections.unshift(intro);
  }
  // Pages without h2/h3 headings: chunk paragraphs into sections of 3.
  if (sections.length === 1 && sections[0].paragraphs.length > 4) {
    const all = sections[0];
    const chunks: DocSection[] = [];
    for (let i = 0; i < all.paragraphs.length && chunks.length < 6; i += 3) {
      const paras = all.paragraphs.slice(i, i + 3);
      const words = paras[0].split(/(?<=[.!?])\s/)[0].split(" ");
      const head = words.slice(0, 6).join(" ").replace(/[.,:;!?]+$/, "");
      chunks.push(section(words.length > 6 ? `${head}\u2026` : head, paras));
    }
    chunks[0].quotes = all.quotes;
    chunks[0].code = all.code;
    chunks[0].list = all.list;
    sections.splice(0, 1, ...chunks);
  }
  const title = (h1 || meta.title || url).slice(0, 160);
  const firstPara = sections.flatMap((s) => s.paragraphs)[0] ?? "";
  return {
    slug: slugFromUrl(url),
    title,
    url,
    summary: (meta.description || firstPara).slice(0, 400),
    author: meta.author,
    tags: meta.keywords
      .split(",")
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 8),
    sections: sections.length ? sections : [section("Content", [firstPara || "No extractable prose found."])],
    sourceBytes,
    parser,
    sourceKind: "remote",
  };
}

/** Regex fallback (used when HTMLRewriter is unavailable, e.g. Node tests). */
export function extractDocFromHtmlFallback(html: string, url: string, sourceBytes = utf8Bytes(html)): SourceDoc {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|header)\b[\s\S]*?<\/\1>/gi, " ");
  const meta = (name: string): string => {
    const re = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i");
    const tag = stripped.match(re)?.[0] ?? html.match(re)?.[0] ?? "";
    return clean(tag.match(/content=["']([^"']*)["']/i)?.[1] ?? "");
  };
  const titleTag = clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const scope =
    stripped.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ?? stripped.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? stripped;
  const items: RawItem[] = [];
  const re = /<(h1|h2|h3|p|blockquote|pre|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(scope)) && items.length < MAX_ITEMS) {
    const kind = m[1].toLowerCase() as RawItem["kind"];
    const inner = m[2];
    const text =
      kind === "pre"
        ? decodeEntities(inner.replace(/<[^>]+>/g, "")).replace(/^\n+|\n+$/g, "")
        : clean(inner.replace(/<[^>]+>/g, " "));
    items.push({ kind, text });
  }
  return itemsToDoc(
    items,
    {
      title: titleTag || meta("og:title"),
      description: meta("description") || meta("og:description"),
      author: meta("author"),
      keywords: meta("keywords"),
    },
    url,
    sourceBytes,
    "regex-fallback"
  );
}

/** Streaming HTMLRewriter extraction (Cloudflare Workers runtime). */
export async function extractDocFromHtml(html: string, url: string, sourceBytes = utf8Bytes(html)): Promise<SourceDoc> {
  if (typeof HTMLRewriter !== "function") return extractDocFromHtmlFallback(html, url, sourceBytes);
  const meta = { title: "", description: "", author: "", keywords: "" };
  const titleParts: string[] = [];
  const regions = { article: [] as RawItem[], main: [] as RawItem[], body: [] as RawItem[] };
  const depth = { article: 0, main: 0, body: 0, ignored: 0 };
  let active: { kind: RawItem["kind"]; chunks: string[]; targets: RawItem[][] } | null = null;

  const targets = (): RawItem[][] => {
    const out: RawItem[][] = [];
    if (depth.article > 0) out.push(regions.article);
    if (depth.main > 0) out.push(regions.main);
    if (depth.body > 0) out.push(regions.body);
    return out;
  };
  const track = (key: "article" | "main" | "body" | "ignored") => ({
    element(el: Element) {
      depth[key] += 1;
      el.onEndTag(() => {
        depth[key] = Math.max(0, depth[key] - 1);
      });
    },
  });

  const rewriter = new HTMLRewriter()
    .on("script, style, noscript, svg, template, iframe, nav, footer, header", track("ignored"))
    .on("article", track("article"))
    .on("main", track("main"))
    .on("body", track("body"))
    .on("title", {
      text(t) {
        if (depth.ignored === 0) titleParts.push(t.text);
      },
    })
    .on("meta", {
      element(el) {
        const key = (el.getAttribute("name") ?? el.getAttribute("property") ?? "").toLowerCase();
        const content = clean(el.getAttribute("content") ?? "");
        if (!content) return;
        if (!meta.description && (key === "description" || key === "og:description")) meta.description = content;
        else if (!meta.author && key === "author") meta.author = content;
        else if (!meta.keywords && key === "keywords") meta.keywords = content;
        else if (!meta.title && key === "og:title") meta.title = content;
      },
    })
    .on("h1, h2, h3, p, blockquote, pre, li", {
      element(el) {
        if (depth.ignored > 0 || active) return;
        const t = targets();
        if (!t.length) return;
        const state = { kind: el.tagName.toLowerCase() as RawItem["kind"], chunks: [] as string[], targets: t };
        active = state;
        el.onEndTag(() => {
          const raw = state.chunks.join("");
          const text = state.kind === "pre" ? decodeEntities(raw).replace(/^\n+|\n+$/g, "") : clean(raw);
          if (text) for (const r of state.targets) r.push({ kind: state.kind, text });
          if (active === state) active = null;
        });
      },
      text(t) {
        if (depth.ignored === 0 && active) active.chunks.push(t.text);
      },
    });

  await rewriter.transform(new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })).arrayBuffer();
  const chosen = regions.article.length ? regions.article : regions.main.length ? regions.main : regions.body;
  if (!chosen.length) return extractDocFromHtmlFallback(html, url, sourceBytes);
  if (!meta.title) meta.title = clean(titleParts.join(""));
  return itemsToDoc(chosen, meta, url, sourceBytes, "htmlrewriter");
}
