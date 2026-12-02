// Shared comic/manga page renderer used by the studio (/) and PageMorph (/app).

import { buildPanelArt, OVERLAY_SLOTS } from "/comic-art.js";
import { el, sceneToDom } from "/lib/dom.js";

let renderCount = 0;

/**
 * @param {any} p comic/manga payload from the Worker
 * @param {{ onReading?: (dir: "rtl" | "ltr") => void, onExport?: () => void, showScript?: boolean, compactMeta?: boolean }} [opts]
 * @returns {HTMLElement}
 */
export function renderComicPage(p, opts = {}) {
  renderCount += 1;
  const rtl = p.reading === "rtl";
  const root = el("div", { class: `manga-root tone-${p.tone}` });
  const meta = opts.compactMeta
    ? `${p.panels.length} panels · read ${rtl ? "right to left" : "left to right"} · starring ${p.cast.map((c) => c.name).join(" & ")}`
    : `${p.mediaType} · ${p.panels.length} panels · tone=${p.tone} · cast: ${p.cast.map((c) => `${c.name} (${c.role})`).join(", ")}`;
  const controls = el("div", { class: "manga-controls" });
  if (opts.onReading) {
    controls.append(
      el(
        "div",
        { class: "segmented", role: "group", "aria-label": "Reading direction" },
        el("button", { type: "button", class: rtl ? "is-on" : "", "aria-pressed": String(rtl), onclick: () => opts.onReading?.("rtl") }, "\u2190 RTL"),
        el("button", { type: "button", class: rtl ? "" : "is-on", "aria-pressed": String(!rtl), onclick: () => opts.onReading?.("ltr") }, "LTR \u2192")
      )
    );
  }
  if (opts.onExport) controls.append(el("button", { type: "button", class: "btn btn-ink", onclick: () => opts.onExport?.() }, "Download Comic SVG"));
  root.append(
    el(
      "div",
      { class: "manga-toolbar" },
      el("div", { class: "manga-title-block" }, el("h2", { class: "manga-title", text: p.title }), el("p", { class: "manga-sub" }, meta)),
      controls
    )
  );
  const page = el("div", { class: "manga-page", dir: rtl ? "rtl" : "ltr" });
  const grid = el("div", { class: "manga-grid" });
  p.panels.forEach((panel, i) => {
    const cols = panel.layoutSpan?.cols || 3;
    const rows = panel.layoutSpan?.rows || 1;
    const slot = OVERLAY_SLOTS[panel.sceneType] || { sfx: "bottom-left", bubbles: "split" };
    const fig = el("figure", {
      class: `manga-panel span-c${cols} span-r${rows} scene-${panel.sceneType} bubbles-${slot.bubbles} sfx-${slot.sfx}`,
      dir: "ltr",
      "aria-label": `Panel ${panel.readingOrder}: ${panel.sceneType}`,
    });
    fig.append(el("div", { class: "panel-art-wrap" }, sceneToDom(buildPanelArt(panel, p.cast, cols * 170, rows * 240, `m${renderCount}-${i}`))));
    const overlay = el("div", { class: `panel-overlay ${rtl ? "is-rtl" : ""}` });
    if (panel.caption) overlay.append(el("p", { class: "caption" }, panel.caption));
    const bubbles = el("div", { class: "bubbles" });
    (panel.dialogue || []).forEach((d, di) => {
      let side = di % 2 === 0 !== rtl ? "left" : "right";
      if (slot.bubbles === "speaker") side = d.castId === "a" ? "left" : "right";
      if (slot.bubbles === "right") side = "right";
      bubbles.append(el("p", { class: `bubble bubble-${d.bubble} side-${side}`, title: d.speaker }, el("span", { class: "speaker" }, d.speaker), el("span", { class: "line" }, d.text)));
    });
    overlay.append(bubbles);
    if (panel.sfx) overlay.append(el("span", { class: "sfx", "aria-label": `Sound effect: ${panel.sfx}` }, panel.sfx));
    overlay.append(el("span", { class: "panel-no" }, String(panel.readingOrder)));
    fig.append(overlay);
    grid.append(fig);
  });
  page.append(grid);
  root.append(page);
  if (opts.showScript) {
    const rowsEls = p.panels.map((panel) =>
      el(
        "tr",
        {},
        el("td", { text: String(panel.panelNumber) }),
        el("td", {}, el("code", { text: panel.sceneType })),
        el("td", { text: `${panel.layoutSpan.cols}\u00d7${panel.layoutSpan.rows} ${panel.layoutSpan.label}` }),
        el("td", { text: panel.sourceSection }),
        el("td", { text: panel.visualCue.motif })
      )
    );
    root.append(
      el(
        "details",
        { class: "comic-script" },
        el("summary", {}, "Panel script (what the edge compiled)"),
        el(
          "div",
          { class: "table-wrap" },
          el(
            "table",
            { class: "matrix" },
            el("thead", {}, el("tr", {}, ...["#", "sceneType", "layoutSpan", "source section", "visual motif"].map((t) => el("th", { scope: "col", text: t })))),
            el("tbody", {}, ...rowsEls)
          )
        )
      )
    );
  }
  return root;
}

/**
 * Fetches the SVG export for the same request and triggers a download.
 * @param {string} path request path (may include a query string)
 * @param {string} accept Accept header value
 * @param {string} filename
 * @returns {Promise<number>} downloaded byte count
 */
export async function downloadComicSvg(path, accept, filename) {
  const url = path + (path.includes("?") ? "&" : "?") + "export=svg";
  const res = await fetch(url, { headers: { Accept: accept } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = el("a", { href, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
  return blob.size;
}
