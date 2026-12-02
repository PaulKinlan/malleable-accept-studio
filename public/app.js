// Malleable Accept Studio: client shell.
// DOM is built only with createElement / createElementNS / textContent.

import { el, initEmbedMode, isFramed } from "/lib/dom.js";
import { renderComicPage, downloadComicSvg as fetchComicSvg } from "/lib/comic-view.js";
import { connectPortAuthority as paConnect, detectChromeAi as detectLm, rewritePayload } from "/lib/live-ai.js";
import { renderDeck, renderPodcast, renderFlashcards, renderZine, renderSpecTree, renderCustom } from "/renderers.js";

const AIFOCUS_URL = "https://aifoc.us/hyper-content-negotiation/";

const PRESETS = [
  { label: "comic/manga", accept: "comic/manga", kind: "comic", group: "faux" },
  { label: "deck/slides", accept: "deck/slides", kind: "deck", group: "faux" },
  { label: "audio/podcast", accept: "audio/podcast", kind: "podcast", group: "faux" },
  { label: "study/flashcards", accept: "study/flashcards", kind: "flashcards", group: "faux" },
  { label: "visual/zine", accept: "visual/zine", kind: "zine", group: "faux" },
  { label: "code/spec-tree", accept: "code/spec-tree", kind: "spec-tree", group: "faux" },
  { label: "theater/stage-play", accept: "theater/stage-play", kind: "custom", group: "custom" },
  { label: "comic/noir; reading=ltr", accept: "comic/noir; reading=ltr", kind: "custom", group: "custom" },
  { label: "cli/man-page", accept: "cli/man-page", kind: "custom", group: "custom" },
  { label: "recipe/steps", accept: "recipe/steps", kind: "custom", group: "custom" },
];

const MATRIX = [
  ["text/html", "valid", "registered (text)", "registered", "HTML", "bounded", "200"],
  ["application/json", "valid", "registered (application)", "registered", "JSON", "bounded", "200"],
  ["comic/manga", "valid", "unregistered (comic)", "unregistered", "JSON panel script", "bounded (6 faux)", "200"],
  ["application/vnd.aifocus.comic+json", "valid", "registered (application)", "vendor tree, not registered", "JSON panel script", "bounded (6 faux)", "200"],
  ["image/svg+xml (?export=svg)", "valid", "registered (image)", "registered", "SVG comic page", "bounded", "200"],
  ["deck/slides", "valid", "unregistered (deck)", "unregistered", "JSON slides", "bounded (6 faux)", "200"],
  ["audio/podcast", "valid", "registered (audio)", "unregistered subtype", "JSON script (not audio bytes)", "bounded (6 faux)", "200"],
  ["text/x-podcast-script", "valid", "registered (text)", "x- prefix, discouraged by RFC 6838 §3.4", "plain text", "bounded (6 faux)", "200"],
  ["study/flashcards", "valid", "unregistered (study)", "unregistered", "JSON cards", "bounded (6 faux)", "200"],
  ["visual/zine", "valid", "unregistered (visual)", "unregistered", "JSON pages", "bounded (6 faux)", "200"],
  ["code/spec-tree", "valid", "unregistered (code)", "unregistered", "JSON graph", "bounded (6 faux)", "200"],
  ["theater/stage-play (any custom)", "valid", "unregistered (theater)", "unregistered", "JSON adaptive blocks", "unbounded", "406"],
  ["comic manga (no slash)", "invalid", "n/a", "n/a", "falls back to text/html", "n/a", "406"],
];

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const state = {
  source: { kind: "builtin", slug: "hyper-content-negotiation", url: "" },
  accept: "comic/manga",
  strict: false,
  edgePayload: null,
  currentPayload: null,
  lastResponse: null,
  sourceDocCache: new Map(),
  requestSeq: 0,
  chromeAiAvailable: false,
  speaking: false,
};

// ---------------------------------------------------------------------------
// Accept header helpers
// ---------------------------------------------------------------------------

function splitTopLevel(str, sep) {
  const out = [];
  let cur = "";
  let q = false;
  for (const ch of str) {
    if (ch === '"') q = !q;
    if (ch === sep && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseFirstRange(accept) {
  const first = splitTopLevel(accept, ",")[0] || "";
  const parts = splitTopLevel(first, ";").map((s) => s.trim());
  const essence = (parts.shift() || "").toLowerCase();
  const params = new Map();
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i > 0) params.set(p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim());
  }
  return { essence, params, rest: splitTopLevel(accept, ",").slice(1).map((s) => s.trim()).filter(Boolean) };
}

function setAcceptParam(key, value) {
  const { essence, params, rest } = parseFirstRange(state.accept);
  if (value === null) params.delete(key);
  else params.set(key, value);
  const first = [essence, ...[...params].map(([k, v]) => `${k}=${v}`)].join("; ");
  state.accept = [first, ...rest].join(", ");
  $("accept-input").value = state.accept;
}

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------

function requestPath() {
  let path;
  if (state.source.kind === "remote") {
    path = `/transform?url=${encodeURIComponent(state.source.url)}`;
  } else {
    path = `/pages/${state.source.slug}`;
  }
  if (state.strict) path += (path.includes("?") ? "&" : "?") + "strict=1";
  return path;
}

function syncLocation() {
  const params = new URLSearchParams(location.search);
  params.set("accept", state.accept);
  if (state.source.kind === "remote") {
    params.set("url", state.source.url);
    params.delete("page");
  } else {
    params.set("page", state.source.slug);
    params.delete("url");
  }
  if (state.strict) params.set("strict", "1");
  else params.delete("strict");
  history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
}

function readLocation() {
  const params = new URLSearchParams(location.search);
  const accept = params.get("accept");
  if (accept) state.accept = accept.slice(0, 400);
  const url = params.get("url");
  const page = params.get("page");
  if (url && /^https:\/\//i.test(url)) state.source = { kind: "remote", slug: "", url };
  else if (page && /^[a-z0-9-]+$/.test(page)) state.source = { kind: "builtin", slug: page, url: "" };
  state.strict = params.get("strict") === "1";
}

// ---------------------------------------------------------------------------
// Request + render
// ---------------------------------------------------------------------------

function chip(text, cls = "") {
  return el("span", { class: `chip ${cls}` }, text);
}

async function sendRequest() {
  const seq = ++state.requestSeq;
  const path = requestPath();
  const accept = state.accept;
  syncLocation();
  updatePresetState();
  renderParamControls();
  const stage = $("stage");
  stage.classList.add("is-loading");
  $("stage-status").replaceChildren(chip("Requesting…", "chip-muted"), chip(`Accept: ${accept}`, "chip-mono"));
  const t0 = performance.now();
  let res;
  let bodyText = "";
  try {
    res = await fetch(path, { headers: { Accept: accept } });
    bodyText = await res.text();
  } catch (err) {
    if (seq !== state.requestSeq) return;
    stage.classList.remove("is-loading");
    stage.replaceChildren(errorCard("Network error", String(err instanceof Error ? err.message : err)));
    return;
  }
  if (seq !== state.requestSeq) return;
  const ms = Math.round(performance.now() - t0);
  const headers = [...res.headers.entries()];
  const h = (k) => res.headers.get(k) || "";
  state.lastResponse = { path, accept, status: res.status, statusText: res.statusText, headers, bodyText, ms, h };
  renderWire();
  let payload = null;
  const syntax = h("x-body-syntax") || (h("content-type").includes("json") ? "json" : "text");
  if (syntax === "json") {
    try {
      payload = JSON.parse(bodyText);
    } catch {
      payload = null;
    }
  }
  state.edgePayload = payload;
  state.currentPayload = payload ? structuredClone(payload) : null;
  $("ai-revert").setAttribute("disabled", "");
  $("ai-compare").hidden = true;
  $("ai-status").textContent = "Idle. The stage shows the edge-deterministic output.";
  renderStatus();
  renderStage();
  stage.classList.remove("is-loading");
}

function renderStatus() {
  const r = state.lastResponse;
  if (!r) return;
  const mode = r.h("x-media-type-mode");
  const items = [
    chip(`${r.status} ${r.statusText || (r.status === 406 ? "Not Acceptable" : "")}`.trim(), r.status >= 400 ? "chip-bad" : "chip-ok"),
    chip(`Content-Type: ${r.h("content-type")}`, "chip-mono"),
  ];
  if (mode) items.push(chip(mode, mode === "custom-synthesized" ? "chip-warn" : mode === "not-acceptable" ? "chip-bad" : "chip-info"));
  if (r.h("x-iana-registered")) items.push(chip(`IANA registered: ${r.h("x-iana-registered")}`, r.h("x-iana-registered") === "true" ? "chip-ok" : "chip-warn"));
  if (r.h("x-cache-risk")) items.push(chip(`cache: ${r.h("x-cache-risk")}`, r.h("x-cache-risk").startsWith("unbounded") ? "chip-warn" : "chip-muted"));
  if (r.h("x-body-bytes")) items.push(chip(`${Number(r.h("x-body-bytes")).toLocaleString()} B body / ${Number(r.h("x-source-bytes")).toLocaleString()} B source`, "chip-muted"));
  if (r.h("x-extraction-parser")) items.push(chip(r.h("x-extraction-parser"), "chip-muted"));
  items.push(chip(`${r.ms} ms`, "chip-muted"));
  $("stage-status").replaceChildren(...items);
}

function errorCard(title, message, extra) {
  return el("div", { class: "error-card" }, el("h2", { text: title }), el("p", { text: message }), extra || null);
}

function renderStage() {
  const r = state.lastResponse;
  const stage = $("stage");
  if (!r) return;
  if (r.status === 406) {
    let body = {};
    try {
      body = JSON.parse(r.bodyText);
    } catch {}
    const alts = el("div", { class: "alt-list" });
    for (const t of body.available || []) {
      alts.append(
        el("button", {
          type: "button",
          class: "btn btn-ghost btn-small",
          onclick: () => {
            state.accept = t;
            $("accept-input").value = t;
            sendRequest();
          },
        }, t)
      );
    }
    stage.replaceChildren(
      errorCard(
        "406 Not Acceptable",
        `Strict mode only serves the bounded registry. "${r.accept}" is well-formed but not in it, so the server refuses instead of synthesizing a representation. The Link header lists the alternates:`,
        alts
      )
    );
    return;
  }
  if (r.status >= 400) {
    let msg = r.bodyText;
    try {
      const b = JSON.parse(r.bodyText);
      msg = `${b.code || ""} ${b.error || ""}`.trim();
    } catch {}
    stage.replaceChildren(errorCard(`HTTP ${r.status}`, msg));
    return;
  }
  const p = state.currentPayload;
  const ctx = {
    requestAi: () => runLiveAi(),
    announce: (text) => {
      $("ai-status").textContent = text;
    },
  };
  let node;
  try {
    if (!p) node = rawView(r);
    else if (p.kind === "comic") node = renderComic(p);
    else if (p.kind === "deck") node = renderDeck(p, ctx);
    else if (p.kind === "podcast") node = renderPodcast(p, ctx);
    else if (p.kind === "flashcards") node = renderFlashcards(p, ctx);
    else if (p.kind === "zine") node = renderZine(p, ctx);
    else if (p.kind === "spec-tree") node = renderSpecTree(p, ctx);
    else if (p.kind === "custom") node = renderCustom(p, ctx);
    else node = rawView(r);
  } catch (err) {
    node = errorCard("Renderer error", String(err instanceof Error ? err.stack || err.message : err));
  }
  const badge = p && p.generator && p.generator !== "edge-deterministic" ? el("div", { class: "gen-badge gen-ai" }, `Rewritten by ${p.generator}`) : p ? el("div", { class: "gen-badge" }, "edge-deterministic compile, no model inference") : null;
  stage.replaceChildren(...[badge, node].filter(Boolean));
}

function rawView(r) {
  const kind = r.h("x-body-syntax") || "text";
  return el(
    "div",
    { class: "raw-view" },
    el("p", { class: "hint" }, `Standard ${r.h("content-type")} representation (${kind}). Pick a faux type above to see a compiled stage.`),
    el("pre", { class: "wire", tabindex: "0" }, el("code", { text: r.bodyText.slice(0, 12000) }))
  );
}

// ---------------------------------------------------------------------------
// comic/manga renderer
// ---------------------------------------------------------------------------

function renderComic(p) {
  return renderComicPage(p, { onReading: (dir) => switchParam("reading", dir), onExport: downloadComicSvg, showScript: true });
}

function switchParam(key, value) {
  setAcceptParam(key, value);
  sendRequest();
}

async function downloadComicSvg() {
  const status = $("ai-status");
  try {
    const bytes = await fetchComicSvg(requestPath(), state.accept, `${state.source.slug || "page"}-manga.svg`);
    status.textContent = `Downloaded ${bytes.toLocaleString()} bytes of image/svg+xml (?export=svg).`;
  } catch (err) {
    status.textContent = `SVG export failed: ${err instanceof Error ? err.message : err}`;
  }
}

// ---------------------------------------------------------------------------
// Presets + parameter controls
// ---------------------------------------------------------------------------

function renderPresets() {
  const strip = $("preset-strip");
  const faux = el("div", { class: "preset-group" }, el("span", { class: "preset-label" }, "faux types"));
  const custom = el("div", { class: "preset-group" }, el("span", { class: "preset-label" }, "custom"));
  for (const p of PRESETS) {
    const b = el(
      "button",
      {
        type: "button",
        class: `preset preset-${p.kind}`,
        dataset: { accept: p.accept },
        onclick: () => {
          state.accept = p.accept;
          $("accept-input").value = p.accept;
          sendRequest();
        },
      },
      p.label
    );
    (p.group === "faux" ? faux : custom).append(b);
  }
  strip.replaceChildren(faux, custom);
}

function updatePresetState() {
  const essence = parseFirstRange(state.accept).essence;
  for (const b of document.querySelectorAll(".preset")) {
    const be = parseFirstRange(b.getAttribute("data-accept") || "").essence;
    b.classList.toggle("is-active", be === essence);
    b.setAttribute("aria-pressed", String(be === essence));
  }
}

function renderParamControls() {
  const box = $("param-controls");
  const { essence, params } = parseFirstRange(state.accept);
  const select = (key, label, options, def) => {
    const s = el("select", { "aria-label": label });
    for (const o of options) s.append(el("option", { value: o, selected: (params.get(key) || def) === o }, o));
    s.addEventListener("change", () => switchParam(key, s.value));
    return el("label", { class: "param" }, el("code", { text: `${key}=` }), s);
  };
  const controls = [];
  if (essence === "comic/manga" || essence === "application/vnd.aifocus.comic+json") {
    controls.push(select("reading", "Reading direction", ["rtl", "ltr"], essence === "comic/manga" ? "rtl" : "ltr"));
    controls.push(select("panels", "Panel count", ["4", "5", "6"], "6"));
    controls.push(select("tone", "Tone", ["shonen", "shojo", "seinen", "noir"], "shonen"));
  } else if (essence === "deck/slides" || essence === "application/x-slide-deck") {
    controls.push(select("slides", "Slides", ["4", "6", "8", "10", "12"], "8"));
    controls.push(select("ratio", "Aspect ratio", ["16x9", "4x3"], "16x9"));
  } else if (essence === "audio/podcast" || essence === "text/x-podcast-script") {
    controls.push(select("hosts", "Hosts", ["1", "2", "3"], "2"));
    controls.push(select("pace", "Pace (wpm)", ["130", "155", "180"], "155"));
  } else if (essence === "study/flashcards" || essence === "application/x-flashcards") {
    controls.push(select("cards", "Cards", ["4", "8", "12", "16"], "8"));
  } else if (essence === "visual/zine" || essence === "application/x-risograph-zine") {
    controls.push(select("inks", "Inks", ["cobalt+coral", "fluoro-pink+teal"], "cobalt+coral"));
  } else if (essence === "code/spec-tree" || essence === "application/x-architecture-blueprint") {
    controls.push(select("depth", "Depth", ["1", "2"], "2"));
  }
  if (controls.length) box.replaceChildren(el("span", { class: "preset-label" }, "parameters"), ...controls);
  else box.replaceChildren();
}

// ---------------------------------------------------------------------------
// Wire inspector
// ---------------------------------------------------------------------------

const KEY_HEADERS = new Set([
  "content-type",
  "vary",
  "content-location",
  "link",
  "x-iana-registered",
  "x-iana-top-level",
  "x-syntax-valid-rfc9110",
  "x-cache-risk",
  "x-source-bytes",
  "x-extraction-parser",
  "x-media-type-mode",
  "x-accept-params-applied",
  "x-accept-params-ignored",
]);

function renderWire() {
  const r = state.lastResponse;
  if (!r) return;
  const full = new URL(r.path, location.origin).toString();
  $("wire-request").replaceChildren(
    el("span", { class: "w-method" }, "GET "),
    `${r.path} HTTP/1.1\n`,
    el("span", { class: "w-key" }, "Host: "),
    `${location.host}\n`,
    el("span", { class: "w-key w-hot" }, "Accept: "),
    el("span", { class: "w-hot" }, r.accept)
  );
  $("wire-curl").textContent = `curl -i ${shellQuote(full)} \\\n  -H ${shellQuote(`Accept: ${r.accept}`)}`;
  const lines = [el("span", { class: r.status >= 400 ? "w-bad" : "w-ok" }, `HTTP/1.1 ${r.status} ${r.statusText}\n`)];
  const sorted = [...r.headers].sort((a, b) => Number(KEY_HEADERS.has(b[0])) - Number(KEY_HEADERS.has(a[0])) || a[0].localeCompare(b[0]));
  for (const [k, v] of sorted) {
    const hot = KEY_HEADERS.has(k);
    lines.push(el("span", { class: hot ? "w-key w-hot" : "w-key" }, `${k}: `));
    if (k === "link") lines.push(v.split(", <").join(",\n  <") + "\n");
    else lines.push(`${v}\n`);
  }
  $("wire-response").replaceChildren(...lines);
  const bytes = new TextEncoder().encode(r.bodyText).byteLength;
  $("wire-body-meta").textContent = `(${bytes.toLocaleString()} bytes${bytes > 6000 ? ", first 6,000 chars shown" : ""})`;
  $("wire-body").textContent = r.bodyText.slice(0, 6000);
}

// ---------------------------------------------------------------------------
// Reality matrix + falsification
// ---------------------------------------------------------------------------

function renderMatrix() {
  $("matrix-body").replaceChildren(
    ...MATRIX.map((row) =>
      el(
        "tr",
        {},
        el("th", { scope: "row" }, el("code", { text: row[0] })),
        ...row.slice(1).map((cell, i) => {
          const cls = /^unregistered|^invalid|^unbounded|^406|x- prefix|not registered|unregistered subtype/.test(cell) ? "cell-warn" : /^registered|^valid|^bounded|^200/.test(cell) ? "cell-ok" : "";
          return el("td", { class: cls, dataset: { col: String(i) } }, cell);
        })
      )
    )
  );
}

async function runFalsification() {
  const base = state.source.kind === "remote" ? `/transform?url=${encodeURIComponent(state.source.url)}` : `/pages/${state.source.slug}`;
  const sep = base.includes("?") ? "&" : "?";
  const checks = [
    { accept: "theater/stage-play", query: "", expect: 200, mode: "custom-synthesized" },
    { accept: "theater/stage-play", query: "strict=1", expect: 406, mode: "not-acceptable" },
    { accept: "comic/manga", query: "strict=1", expect: 200, mode: "faux-builtin" },
    { accept: "comic manga", query: "strict=1", expect: 406, mode: "not-acceptable" },
  ];
  const body = $("falsify-body");
  body.replaceChildren(el("tr", {}, el("td", { colspan: "6" }, "Running…")));
  const rows = [];
  for (const c of checks) {
    const url = base + (c.query ? sep + c.query : "");
    let status = 0;
    let mode = "";
    try {
      const res = await fetch(url, { headers: { Accept: c.accept } });
      status = res.status;
      mode = res.headers.get("x-media-type-mode") || "";
      await res.body?.cancel();
    } catch (err) {
      mode = String(err);
    }
    const pass = status === c.expect && mode === c.mode;
    rows.push(
      el(
        "tr",
        {},
        el("td", {}, el("code", { text: c.accept })),
        el("td", {}, el("code", { text: c.query || "(none)" })),
        el("td", { text: `${c.expect} ${c.mode}` }),
        el("td", { text: String(status) }),
        el("td", {}, el("code", { text: mode })),
        el("td", { class: pass ? "cell-ok" : "cell-warn", text: pass ? "holds" : "falsified" })
      )
    );
  }
  body.replaceChildren(...rows);
}

// ---------------------------------------------------------------------------
// Live AI (Port Authority / Chrome LanguageModel / Ollama)
// ---------------------------------------------------------------------------

async function getSourceDoc() {
  const key = state.source.kind === "remote" ? state.source.url : state.source.slug;
  if (state.sourceDocCache.has(key)) return state.sourceDocCache.get(key);
  const base = state.source.kind === "remote" ? `/transform?url=${encodeURIComponent(state.source.url)}` : `/pages/${state.source.slug}`;
  const res = await fetch(base, { headers: { Accept: "application/json" } });
  const json = await res.json();
  state.sourceDocCache.set(key, json.document);
  return json.document;
}

function aiConfig() {
  const r = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="ai-provider"]:checked'));
  return {
    provider: r ? r.value : "port-authority",
    ollamaUrl: /** @type {HTMLInputElement} */ ($("ollama-url")).value,
    ollamaModel: /** @type {HTMLInputElement} */ ($("ollama-model")).value,
  };
}

async function detectChromeAi() {
  const res = await detectLm();
  state.chromeAiAvailable = res.available;
  $("chrome-ai-status").textContent = `(${res.label})`;
}

async function connectPortAuthority() {
  const status = $("ai-status");
  try {
    status.textContent = "Loading Port Authority router…";
    const label = await paConnect();
    status.textContent = `${label} connected.`;
    const radio = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="ai-provider"][value="port-authority"]'));
    if (radio) radio.checked = true;
  } catch (err) {
    if (isFramed()) $("pa-iframe-notice").hidden = false;
    status.textContent = `Port Authority: ${err instanceof Error ? err.message : err}`;
  }
}

async function runLiveAi() {
  const status = $("ai-status");
  const base = state.edgePayload;
  if (!base || !base.kind) {
    status.textContent = "Nothing to rewrite: request a faux or custom media type first.";
    return;
  }
  const btn = $("ai-run");
  btn.setAttribute("disabled", "");
  try {
    status.textContent = "Fetching the source document (application/json) for grounding…";
    const doc = await getSourceDoc().catch(() => null);
    const result = await rewritePayload(base, doc, aiConfig(), (msg) => (status.textContent = msg));
    state.currentPayload = result.payload;
    renderStage();
    $("ai-revert").removeAttribute("disabled");
    const cmp = $("ai-compare");
    cmp.hidden = false;
    cmp.replaceChildren(
      el("div", { class: "cmp-col" }, el("h3", { text: "Edge transform" }), el("p", {}, `${state.lastResponse?.ms ?? "?"} ms round trip · deterministic · cacheable under Vary: Accept · reuses source sentences only`)),
      el("div", { class: "cmp-col cmp-ai" }, el("h3", { text: "Live AI rewrite" }), el("p", {}, `${result.ms} ms · ${result.label} · ${result.changed}/${result.total} ${base.kind === "custom" ? "blocks generated" : "fields rewritten"} · nondeterministic · check output against the source for hallucinated details`))
    );
    status.textContent = `Rewritten by ${result.label} in ${result.ms} ms. Use Revert to compare with the edge output.`;
  } catch (err) {
    status.textContent = `Live AI failed: ${err instanceof Error ? err.message : err}`;
  } finally {
    btn.removeAttribute("disabled");
  }
}

function revertAi() {
  if (!state.edgePayload) return;
  state.currentPayload = structuredClone(state.edgePayload);
  renderStage();
  $("ai-revert").setAttribute("disabled", "");
  $("ai-compare").hidden = true;
  $("ai-status").textContent = "Reverted to the edge-deterministic output.";
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function applySourceUi() {
  const select = /** @type {HTMLSelectElement} */ ($("page-select"));
  const input = /** @type {HTMLInputElement} */ ($("url-input"));
  if (state.source.kind === "remote") {
    select.value = "__remote";
    input.value = state.source.url;
  } else {
    select.value = state.source.slug;
  }
  /** @type {HTMLInputElement} */ ($("strict-toggle")).checked = state.strict;
  /** @type {HTMLInputElement} */ ($("accept-input")).value = state.accept;
}

function useRemote(url) {
  if (!/^https:\/\//i.test(url)) {
    $("stage").replaceChildren(errorCard("HTTPS only", "The /transform proxy only fetches public https:// URLs."));
    return;
  }
  state.source = { kind: "remote", slug: "", url };
  applySourceUi();
  sendRequest();
}

function init() {
  initEmbedMode();
  readLocation();
  renderPresets();
  renderMatrix();
  applySourceUi();

  $("page-select").addEventListener("change", (e) => {
    const v = /** @type {HTMLSelectElement} */ (e.target).value;
    if (v === "__remote") {
      $("url-input").focus();
      return;
    }
    state.source = { kind: "builtin", slug: v, url: "" };
    sendRequest();
  });
  $("source-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = /** @type {HTMLInputElement} */ ($("url-input")).value.trim();
    if (url) useRemote(url);
  });
  $("aifocus-btn").addEventListener("click", () => {
    /** @type {HTMLInputElement} */ ($("url-input")).value = AIFOCUS_URL;
    useRemote(AIFOCUS_URL);
  });
  $("accept-form").addEventListener("submit", (e) => {
    e.preventDefault();
    state.accept = /** @type {HTMLInputElement} */ ($("accept-input")).value.trim().slice(0, 400) || "*/*";
    sendRequest();
  });
  $("strict-toggle").addEventListener("change", (e) => {
    state.strict = /** @type {HTMLInputElement} */ (e.target).checked;
    sendRequest();
  });
  $("copy-curl").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("wire-curl").textContent || "");
      $("copy-curl").textContent = "Copied";
      setTimeout(() => ($("copy-curl").textContent = "Copy"), 1500);
    } catch {
      $("copy-curl").textContent = "Select + copy";
    }
  });
  $("falsify-run").addEventListener("click", runFalsification);
  $("pa-connect").addEventListener("click", connectPortAuthority);
  $("ai-run").addEventListener("click", runLiveAi);
  $("ai-revert").addEventListener("click", revertAi);
  if (isFramed()) $("pa-iframe-notice").hidden = false;
  detectChromeAi();
  sendRequest();
}

init();
