// PageMorph: consumer front end for the same Worker. Same URL, different Accept header.

import { el, svg, initEmbedMode, isFramed } from "/lib/dom.js";
import { renderComicPage, downloadComicSvg } from "/lib/comic-view.js";
import { detectChromeAi, rewritePayload } from "/lib/live-ai.js";
import { renderDeck, renderPodcast, renderFlashcards, renderZine } from "/renderers.js";

const AIFOCUS_URL = "https://aifoc.us/hyper-content-negotiation/";

const FORMATS = [
  { id: "manga", name: "Manga", sub: "6-panel page, read RTL or LTR, export SVG", accept: (s) => `comic/manga; reading=${s.reading}` },
  { id: "deck", name: "Slide Deck", sub: "16:9 slides with speaker notes", accept: () => "deck/slides" },
  { id: "podcast", name: "2-Host Podcast", sub: "Script with chapters, plays aloud", accept: () => "audio/podcast; hosts=2" },
  { id: "cards", name: "Flashcards", sub: "Flip, mark known, review", accept: () => "study/flashcards" },
  { id: "zine", name: "Riso Zine", sub: "8-page two-ink fold-out", accept: () => "visual/zine" },
];

const FALLBACK_FEATURED = [
  { slug: "hyper-content-negotiation", title: "Hyper content negotiation", summary: "One canonical URL could answer with a comic, a podcast, or a slide deck." },
  { slug: "browser-delivered-vms", title: "Browser-delivered virtual machines", summary: "A Linux VM boots inside a tab from a URL." },
  { slug: "zero-trust-agent-boundary", title: "The zero-trust agent boundary", summary: "Treat every agent tool call as a request from a stranger." },
];

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const state = {
  source: { kind: "builtin", slug: "hyper-content-negotiation", url: "", title: "" },
  format: "manga",
  reading: "rtl",
  edgePayload: null,
  currentPayload: null,
  seq: 0,
  docCache: new Map(),
};

// ---------------------------------------------------------------------------
// Icons (SVG via createElementNS)
// ---------------------------------------------------------------------------

function icon(id) {
  const s = { fill: "none", stroke: "currentColor", "stroke-width": 2.4, "stroke-linejoin": "round", "stroke-linecap": "round" };
  const box = (...children) => svg("svg", { viewBox: "0 0 48 48", width: 44, height: 44, "aria-hidden": "true", class: "pm-icon" }, ...children);
  switch (id) {
    case "manga":
      return box(svg("rect", { x: 5, y: 5, width: 38, height: 38, ...s }), svg("path", { d: "M5 22 H43 M24 22 V43 M17 5 L13 22", ...s }), svg("path", { d: "M30 30 l4 -4 l2 5 l4 -3", ...s }));
    case "deck":
      return box(svg("rect", { x: 4, y: 8, width: 40, height: 26, rx: 2, ...s }), svg("path", { d: "M24 34 V42 M16 42 H32 M11 26 l7 -7 l6 5 l9 -9", ...s }));
    case "podcast":
      return box(svg("rect", { x: 17, y: 5, width: 14, height: 24, rx: 7, ...s }), svg("path", { d: "M10 22 a14 14 0 0 0 28 0 M24 36 V43 M17 43 H31", ...s }));
    case "cards":
      return box(svg("rect", { x: 12, y: 6, width: 28, height: 20, rx: 3, ...s }), svg("rect", { x: 8, y: 14, width: 28, height: 20, rx: 3, fill: "var(--pm-surface)", stroke: "currentColor", "stroke-width": 2.4 }), svg("path", { d: "M16 24 H28 M16 29 H24", ...s }));
    default:
      return box(svg("path", { d: "M6 10 L24 6 L42 10 V40 L24 44 L6 40 Z M24 6 V44", ...s }), svg("circle", { cx: 15, cy: 20, r: 4, ...s }), svg("path", { d: "M30 18 H37 M30 24 H37 M30 30 H35", ...s }));
  }
}

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------

function basePath() {
  return state.source.kind === "remote" ? `/transform?url=${encodeURIComponent(state.source.url)}` : `/pages/${state.source.slug}`;
}

function currentAccept() {
  const f = FORMATS.find((x) => x.id === state.format) || FORMATS[0];
  return f.accept(state);
}

function syncLocation() {
  const params = new URLSearchParams(location.search);
  params.set("format", state.format);
  if (state.format === "manga") params.set("reading", state.reading);
  else params.delete("reading");
  if (state.source.kind === "remote") {
    params.set("url", state.source.url);
    params.delete("page");
  } else {
    params.set("page", state.source.slug);
    params.delete("url");
  }
  history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
}

function readLocation() {
  const p = new URLSearchParams(location.search);
  const f = p.get("format");
  if (f && FORMATS.some((x) => x.id === f)) state.format = f;
  if (p.get("reading") === "ltr") state.reading = "ltr";
  const url = p.get("url");
  const page = p.get("page");
  if (url && /^https:\/\//i.test(url)) state.source = { kind: "remote", slug: "", url, title: "" };
  else if (page && /^[a-z0-9-]+$/.test(page)) state.source = { kind: "builtin", slug: page, url: "", title: "" };
}

// ---------------------------------------------------------------------------
// UI pieces
// ---------------------------------------------------------------------------

function renderTiles() {
  const nav = $("pm-tiles");
  nav.replaceChildren(
    ...FORMATS.map((f) =>
      el(
        "button",
        {
          type: "button",
          class: `pm-tile pm-tile-${f.id}${state.format === f.id ? " is-active" : ""}`,
          "aria-pressed": String(state.format === f.id),
          onclick: () => {
            state.format = f.id;
            morph();
          },
        },
        icon(f.id),
        el("span", { class: "pm-tile-name" }, f.name),
        el("span", { class: "pm-tile-sub" }, f.sub)
      )
    )
  );
}

function renderFeatured(list) {
  const box = $("pm-featured-list");
  const cards = list.map((d) =>
    el(
      "button",
      {
        type: "button",
        class: `pm-essay${state.source.kind === "builtin" && state.source.slug === d.slug ? " is-active" : ""}`,
        onclick: () => {
          state.source = { kind: "builtin", slug: d.slug, url: "", title: d.title };
          /** @type {HTMLInputElement} */ ($("pm-url")).value = "";
          morph();
        },
      },
      el("span", { class: "pm-essay-title" }, d.title),
      el("span", { class: "pm-essay-sub" }, d.summary.length > 110 ? `${d.summary.slice(0, 108)}\u2026` : d.summary)
    )
  );
  cards.push(
    el(
      "button",
      {
        type: "button",
        class: "pm-essay pm-essay-live",
        onclick: () => {
          /** @type {HTMLInputElement} */ ($("pm-url")).value = AIFOCUS_URL;
          state.source = { kind: "remote", slug: "", url: AIFOCUS_URL, title: "" };
          morph();
        },
      },
      el("span", { class: "pm-essay-title" }, "Live: aifoc.us/hyper-content-negotiation"),
      el("span", { class: "pm-essay-sub" }, "Fetches the original post and morphs it on the fly.")
    )
  );
  box.replaceChildren(...cards);
}

async function loadFeatured() {
  renderFeatured(FALLBACK_FEATURED);
  try {
    const res = await fetch("/pages", { headers: { Accept: "application/json" } });
    const json = await res.json();
    if (Array.isArray(json.pages) && json.pages.length) {
      FALLBACK_FEATURED.splice(0, FALLBACK_FEATURED.length, ...json.pages);
      renderFeatured(FALLBACK_FEATURED);
    }
  } catch {
    /* keep fallback list */
  }
}

function plainError(status, body) {
  const code = body && body.code;
  if (code === "SSRF_BLOCKED") return "That address can't be fetched. PageMorph only reads public https:// pages.";
  if (code === "INVALID_URL") return "That doesn't look like a valid URL. Paste a full https:// link.";
  if (code === "UPSTREAM_TIMEOUT") return "The page took longer than 5 seconds to respond. Try again, or try another page.";
  if (code === "UNSUPPORTED_MEDIA_TYPE") return "That link isn't an HTML page (for example a PDF or an image).";
  if (code === "UPSTREAM_HTTP_ERROR") return "The site returned an error for that page.";
  if (status === 502) return "The page couldn't be reached.";
  if (status === 404) return "That page wasn't found.";
  return `Something went wrong (HTTP ${status}).`;
}

function loadingView() {
  const fmt = FORMATS.find((x) => x.id === state.format);
  return el("div", { class: "pm-loading" }, el("div", { class: "pm-skeleton" }, el("span"), el("span"), el("span"), el("span")), el("p", {}, `Morphing into ${fmt ? fmt.name.toLowerCase() : "a new format"}\u2026`));
}

function setServed(text) {
  $("pm-served").textContent = text;
}

// ---------------------------------------------------------------------------
// Fetch + render
// ---------------------------------------------------------------------------

async function morph() {
  const seq = ++state.seq;
  syncLocation();
  renderTiles();
  renderFeatured(FALLBACK_FEATURED);
  const stage = $("pm-stage");
  stage.replaceChildren(loadingView());
  setServed("");
  $("pm-source").textContent = state.source.kind === "remote" ? state.source.url : state.source.title || "";
  const accept = currentAccept();
  const t0 = performance.now();
  let res;
  let text = "";
  try {
    res = await fetch(basePath(), { headers: { Accept: accept } });
    text = await res.text();
  } catch {
    if (seq !== state.seq) return;
    stage.replaceChildren(errorView("Your connection dropped before the page arrived."));
    return;
  }
  if (seq !== state.seq) return;
  const ms = Math.round(performance.now() - t0);
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!res.ok || !body) {
    stage.replaceChildren(errorView(plainError(res.status, body)));
    return;
  }
  state.edgePayload = body;
  state.currentPayload = structuredClone(body);
  state.source.title = body.title || state.source.title;
  $("pm-source").replaceChildren(
    el("span", { class: "pm-source-title" }, body.title || ""),
    state.source.kind === "remote" ? el("a", { href: state.source.url, target: "_blank", rel: "noopener noreferrer", class: "pm-source-link" }, new URL(state.source.url).hostname) : ""
  );
  const kb = (new TextEncoder().encode(text).byteLength / 1024).toFixed(1);
  setServed(`served as ${res.headers.get("content-type") || accept} \u00b7 ${kb} KB \u00b7 ${ms} ms`);
  $("pm-ai-revert").setAttribute("disabled", "");
  $("pm-ai-status").textContent = "";
  renderStage();
}

function errorView(message) {
  return el("div", { class: "pm-error" }, el("h2", {}, "Couldn't morph that page"), el("p", {}, message), el("button", { type: "button", class: "pm-btn", onclick: () => morph() }, "Try again"));
}

function renderStage() {
  const p = state.currentPayload;
  const stage = $("pm-stage");
  if (!p) return;
  const ctx = {
    requestAi: () => {
      /** @type {HTMLDetailsElement} */ ($("pm-ai")).open = true;
      runAi();
    },
    announce: (msg) => setServed(msg),
  };
  let node;
  try {
    if (p.kind === "comic") {
      node = renderComicPage(p, {
        compactMeta: true,
        onReading: (dir) => {
          state.reading = dir;
          morph();
        },
        onExport: async () => {
          try {
            const bytes = await downloadComicSvg(basePath(), currentAccept(), `${state.source.slug || "page"}-manga.svg`);
            setServed(`Saved ${(bytes / 1024).toFixed(1)} KB SVG manga page.`);
          } catch (err) {
            setServed(`SVG export failed: ${err instanceof Error ? err.message : err}`);
          }
        },
      });
    } else if (p.kind === "deck") node = renderDeck(p, ctx);
    else if (p.kind === "podcast") node = renderPodcast(p, ctx);
    else if (p.kind === "flashcards") node = renderFlashcards(p, ctx);
    else if (p.kind === "zine") node = renderZine(p, ctx);
    else node = errorView("This format isn't available here.");
  } catch (err) {
    node = errorView(`The page arrived but could not be drawn: ${err instanceof Error ? err.message : err}`);
  }
  const children = [node];
  if (p.generator && p.generator !== "edge-deterministic") children.unshift(el("p", { class: "pm-ai-badge" }, `Rewritten by ${p.generator.replace("browser-live-ai: ", "")}`));
  stage.replaceChildren(...children);
}

// ---------------------------------------------------------------------------
// Optional bring-your-own-model rewrite
// ---------------------------------------------------------------------------

async function sourceDoc() {
  const key = basePath();
  if (state.docCache.has(key)) return state.docCache.get(key);
  const res = await fetch(key, { headers: { Accept: "application/json" } });
  const json = await res.json();
  state.docCache.set(key, json.document);
  return json.document;
}

async function runAi() {
  const status = $("pm-ai-status");
  if (!state.edgePayload) {
    status.textContent = "Morph a page first.";
    return;
  }
  const provider = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="pm-provider"]:checked'))?.value || "chrome-ai";
  if (provider === "port-authority" && isFramed()) {
    status.textContent = "Port Authority can't run inside an embedded frame. Open PageMorph in its own tab, or choose another provider.";
    return;
  }
  const btn = $("pm-ai-run");
  btn.setAttribute("disabled", "");
  try {
    status.textContent = "Reading the original page\u2026";
    const doc = await sourceDoc().catch(() => null);
    const result = await rewritePayload(
      state.edgePayload,
      doc,
      {
        provider,
        ollamaUrl: /** @type {HTMLInputElement} */ ($("pm-ollama-url")).value,
        ollamaModel: /** @type {HTMLInputElement} */ ($("pm-ollama-model")).value,
      },
      (msg) => (status.textContent = msg)
    );
    state.currentPayload = result.payload;
    renderStage();
    $("pm-ai-revert").removeAttribute("disabled");
    status.textContent = `Rewrote ${result.changed} of ${result.total} text fields with ${result.label} in ${(result.ms / 1000).toFixed(1)} s. Model output can include details that are not in the original page.`;
  } catch (err) {
    status.textContent = `The model rewrite didn't work: ${err instanceof Error ? err.message : err}`;
  } finally {
    btn.removeAttribute("disabled");
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function init() {
  initEmbedMode();
  readLocation();
  if (state.source.kind === "remote") /** @type {HTMLInputElement} */ ($("pm-url")).value = state.source.url;
  renderTiles();
  loadFeatured();
  $("pm-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = /** @type {HTMLInputElement} */ ($("pm-url")).value.trim();
    if (!url) return;
    if (!/^https:\/\//i.test(url)) {
      $("pm-stage").replaceChildren(errorView("PageMorph only reads public https:// pages. Check the link starts with https://."));
      return;
    }
    state.source = { kind: "remote", slug: "", url, title: "" };
    morph();
  });
  $("pm-ai-run").addEventListener("click", runAi);
  $("pm-ai-revert").addEventListener("click", () => {
    if (!state.edgePayload) return;
    state.currentPayload = structuredClone(state.edgePayload);
    renderStage();
    $("pm-ai-revert").setAttribute("disabled", "");
    $("pm-ai-status").textContent = "Showing the original edge version again.";
  });
  detectChromeAi().then((r) => {
    $("pm-chrome-status").textContent = `(${r.label})`;
    if (!r.available) {
      const radio = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="pm-provider"][value="ollama"]'));
      if (radio) radio.checked = true;
    }
  });
  morph();
}

init();
