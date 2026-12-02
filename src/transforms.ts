/**
 * Deterministic edge compilers: SourceDoc -> faux media type payloads.
 *
 * Every compiler only rearranges sentences, headings, quotes, lists, and code that the
 * source document already contains. No model inference runs at the edge; browser-side
 * live AI rewriting is a separate, optional step in the studio UI.
 */

import type { SourceDoc, DocSection } from "./docs.ts";
import type { FauxKind } from "./negotiate.ts";
import { OVERLAY_SLOTS, buildPanelArt, layoutPage, wrapText, hashString, INK, PAPER, ACCENT, LETTERING_FONT, SFX_FONT } from "../public/comic-art.js";

// ---------------------------------------------------------------------------
// Text signals
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  (
    "a an the and or but if then than so of to in on for with without by from at as is are was were be been being it its this that these those " +
    "there their they them you your we our us i me my he she his her not no can could would should will just only also into over under about " +
    "more most less very much many some any every each one two three all what which who whom when where why how do does did done has have had " +
    "using use used make makes made get gets like same other another such own while because through between before after again new old way ways " +
    "per via up down out off still even may might must need needs needed lot thing things page pages"
  ).split(" ")
);

export function sentences(text: string): string[] {
  const parts = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?][\u201d"')\]]?)\s+(?=[A-Z0-9\u201c"\u2018(\[])/);
  return parts.map((s) => s.trim()).filter((s) => s.length > 2);
}

export function shorten(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[,;:\-\u2014]+$/, "")}\u2026`;
}

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "section";
}

function titleCase(word: string): string {
  return word
    .split(/[-\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

function sectionText(s: DocSection): string {
  return [s.heading, ...s.paragraphs, ...s.quotes, ...s.list].join(" ");
}

export function docText(doc: SourceDoc): string {
  return [doc.title, doc.summary, ...doc.sections.map(sectionText)].join(" ");
}

export function topKeywords(doc: SourceDoc, count = 8): string[] {
  const freq = new Map<string, number>();
  const words = docText(doc).toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  for (const w of words) {
    const word = w.replace(/-+$/, "");
    if (STOPWORDS.has(word) || word.length < 4) continue;
    freq.set(word, (freq.get(word) ?? 0) + 1);
  }
  for (const tag of doc.tags) {
    const t = tag.toLowerCase();
    if (t.length > 2) freq.set(t, (freq.get(t) ?? 0) + 3);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, count)
    .map(([w]) => w);
}

const CONTRAST_RE = /\b(but|instead of|instead|rather than|whereas|while|versus|vs\.?)\b/i;

export interface Contrast {
  before: string;
  after: string;
  sentence: string;
  section: string;
}

export function findContrasts(doc: SourceDoc): Contrast[] {
  const out: Contrast[] = [];
  for (const s of doc.sections) {
    for (const p of s.paragraphs) {
      for (const sent of sentences(p)) {
        const m = sent.match(CONTRAST_RE);
        if (!m || m.index === undefined) continue;
        let before = sent.slice(0, m.index).replace(/[,;:\s]+$/, "").trim();
        let after = sent.slice(m.index + m[0].length).replace(/^[,;:\s]+/, "").trim();
        if (/^instead/i.test(m[0]) && m.index < 3) {
          const comma = after.indexOf(",");
          if (comma > 0) {
            before = after.slice(0, comma);
            after = after.slice(comma + 1).trim();
          }
        }
        if (before.length > 8 && after.length > 8) out.push({ before, after, sentence: sent, section: s.heading });
      }
    }
  }
  return out;
}

function findQuestions(doc: SourceDoc): string[] {
  const out: string[] = [];
  for (const s of doc.sections) for (const p of s.paragraphs) for (const sent of sentences(p)) if (sent.endsWith("?")) out.push(sent);
  return out;
}

function allQuotes(doc: SourceDoc): string[] {
  return doc.sections.flatMap((s) => s.quotes);
}

function firstSentence(text: string): string {
  return sentences(text)[0] ?? text;
}

function keywordIn(text: string, keywords: string[]): string {
  const lower = text.toLowerCase();
  return keywords.find((k) => lower.includes(k)) ?? "";
}

function phraseLabel(text: string): string {
  const words = text.replace(/[^A-Za-z0-9/\s-]/g, " ").split(/\s+/).filter((w) => w && !STOPWORDS.has(w.toLowerCase()));
  return words.slice(0, 3).join(" ") || text.split(/\s+/).slice(0, 3).join(" ");
}

function intParam(params: Record<string, string>, key: string, def: number, min: number, max: number, applied: Record<string, string>): number {
  const raw = params[key];
  if (raw === undefined) return def;
  const v = Number.parseInt(raw, 10);
  if (!Number.isFinite(v)) return def;
  const clamped = Math.min(max, Math.max(min, v));
  applied[key] = String(clamped);
  return clamped;
}

function enumParam<T extends string>(params: Record<string, string>, key: string, allowed: readonly T[], def: T, applied: Record<string, string>): T {
  const raw = (params[key] ?? "").toLowerCase() as T;
  if (allowed.includes(raw)) {
    applied[key] = raw;
    return raw;
  }
  return def;
}

function ignoredParams(params: Record<string, string>, applied: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (!(k in applied)) out[k] = v;
  return out;
}

export interface Envelope {
  mediaType: string;
  kind: FauxKind | "custom";
  generator: "edge-deterministic";
  source: { title: string; url: string; parser: string; sourceBytes: number; sections: number };
  params: { applied: Record<string, string>; ignored: Record<string, string> };
}

function envelope(doc: SourceDoc, mediaType: string, kind: Envelope["kind"], params: Record<string, string>, applied: Record<string, string>): Envelope {
  return {
    mediaType,
    kind,
    generator: "edge-deterministic",
    source: { title: doc.title, url: doc.url, parser: doc.parser, sourceBytes: doc.sourceBytes, sections: doc.sections.length },
    params: { applied, ignored: ignoredParams(params, applied) },
  };
}

// ---------------------------------------------------------------------------
// comic/manga
// ---------------------------------------------------------------------------

export type SceneType = "hero-splash" | "dialogue-debate" | "diagram-action" | "cliffhanger" | "code-terminal" | "epilogue";

export interface ComicDialogue {
  speaker: string;
  castId: "a" | "b";
  text: string;
  bubble: "speech" | "shout" | "thought" | "whisper";
}

export interface ComicPanel {
  panelNumber: number;
  readingOrder: number;
  layoutSpan: { cols: number; rows: number; label: "splash" | "wide" | "tall" | "half" | "strip" };
  sceneType: SceneType;
  caption: string;
  dialogue: ComicDialogue[];
  sfx: string;
  visualCue: { motif: string; focus: string; labels: string[]; code?: string; mood: string };
  sourceSection: string;
}

export interface ComicPayload extends Envelope {
  title: string;
  reading: "rtl" | "ltr";
  tone: "shonen" | "shojo" | "seinen" | "noir";
  cast: { id: "a" | "b"; name: string; role: string; look: "spiky" | "sensei" | "rival" }[];
  panels: ComicPanel[];
  exportSvg: string;
}

const SFX: Record<ComicPayload["tone"], Record<SceneType, string>> = {
  shonen: {
    "hero-splash": "DON! ドン",
    "dialogue-debate": "BACHI! バチッ",
    "diagram-action": "KA-CHUNK!",
    "code-terminal": "TAK TAK TAK",
    cliffhanger: "GOGOGO ゴゴゴ",
    epilogue: "FWOOSH",
  },
  shojo: {
    "hero-splash": "KIRA KIRA キラキラ",
    "dialogue-debate": "DOKI! ドキッ",
    "diagram-action": "PAAA",
    "code-terminal": "PIKO PIKO",
    cliffhanger: "ZAWA ザワ",
    epilogue: "FUWA ふわ",
  },
  seinen: {
    "hero-splash": "ZUN ズン",
    "dialogue-debate": "...",
    "diagram-action": "KACHI",
    "code-terminal": "KATA KATA",
    cliffhanger: "SHIIN シーン",
    epilogue: "HYUU",
  },
  noir: {
    "hero-splash": "BLAM",
    "dialogue-debate": "CLICK",
    "diagram-action": "TICK TICK",
    "code-terminal": "CLACK CLACK",
    cliffhanger: "DRIP...",
    epilogue: "HISS",
  },
};

const LAYOUTS: Record<number, { scene: SceneType; span: ComicPanel["layoutSpan"] }[]> = {
  4: [
    { scene: "hero-splash", span: { cols: 6, rows: 2, label: "splash" } },
    { scene: "dialogue-debate", span: { cols: 3, rows: 1, label: "half" } },
    { scene: "code-terminal", span: { cols: 3, rows: 1, label: "half" } },
    { scene: "epilogue", span: { cols: 6, rows: 1, label: "strip" } },
  ],
  5: [
    { scene: "hero-splash", span: { cols: 6, rows: 2, label: "splash" } },
    { scene: "dialogue-debate", span: { cols: 4, rows: 1, label: "wide" } },
    { scene: "diagram-action", span: { cols: 2, rows: 2, label: "tall" } },
    { scene: "code-terminal", span: { cols: 4, rows: 1, label: "wide" } },
    { scene: "epilogue", span: { cols: 6, rows: 1, label: "strip" } },
  ],
  6: [
    { scene: "hero-splash", span: { cols: 6, rows: 2, label: "splash" } },
    { scene: "dialogue-debate", span: { cols: 4, rows: 1, label: "wide" } },
    { scene: "diagram-action", span: { cols: 2, rows: 2, label: "tall" } },
    { scene: "code-terminal", span: { cols: 4, rows: 1, label: "wide" } },
    { scene: "cliffhanger", span: { cols: 3, rows: 1, label: "half" } },
    { scene: "epilogue", span: { cols: 3, rows: 1, label: "half" } },
  ],
};

export function compileComic(doc: SourceDoc, mediaType: string, params: Record<string, string>, selfUrl: string): ComicPayload {
  const applied: Record<string, string> = {};
  const defaultReading = mediaType === "comic/manga" ? "rtl" : "ltr";
  const reading = enumParam(params, "reading", ["rtl", "ltr"] as const, defaultReading, applied);
  const panelCount = intParam(params, "panels", 6, 4, 6, applied);
  const tone = enumParam(params, "tone", ["shonen", "shojo", "seinen", "noir"] as const, "shonen", applied);

  const keywords = topKeywords(doc, 10);
  const mentorWord = titleCase(keywords[0] ?? "edge");
  const cast: ComicPayload["cast"] = [
    { id: "a", name: tone === "noir" ? "Detective Kai" : "Kai", role: "curious developer", look: "spiky" },
    { id: "b", name: `${mentorWord} Sensei`, role: `personified ${keywords[0] ?? "edge"}`, look: "sensei" },
  ];
  const A = cast[0].name;
  const B = cast[1].name;
  const contrasts = findContrasts(doc);
  const questions = findQuestions(doc);
  const quotes = allQuotes(doc);
  const listSection = doc.sections.find((s) => s.list.length >= 2);
  const codeSection = doc.sections.find((s) => s.code.length > 0);
  const lastSection = doc.sections[doc.sections.length - 1];
  const sfx = SFX[tone];
  const narr = (text: string) => (tone === "noir" ? `It was ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text);

  const used = new Set<string>();
  const take = (cands: string[], fallback: string): string => {
    const fresh = cands.filter((c) => c && !used.has(c));
    const pick = fresh.find((c) => c.length >= 40 && c.length <= 240) ?? fresh[0] ?? fallback;
    used.add(pick);
    return pick;
  };

  const scenes: Record<SceneType, () => Omit<ComicPanel, "panelNumber" | "readingOrder" | "layoutSpan" | "sceneType">> = {
    "hero-splash": () => {
      const first = doc.sections[0];
      const caption = take([firstSentence(doc.summary)], doc.title);
      const hook = take([...(first?.paragraphs.flatMap(sentences) ?? []), ...sentences(doc.summary)], doc.summary);
      return {
        caption: shorten(narr(caption), 150),
        dialogue: [
          { speaker: A, castId: "a", text: shorten(`${doc.title}${tone === "seinen" ? "..." : "!?"}`, 60), bubble: tone === "seinen" ? "thought" : "shout" },
          { speaker: B, castId: "b", text: shorten(hook, 110), bubble: "speech" },
        ],
        sfx: sfx["hero-splash"],
        visualCue: { motif: "speed-lines", focus: doc.title, labels: [keywords[0] ?? doc.title], mood: "revelation" },
        sourceSection: first?.heading ?? "summary",
      };
    },
    "dialogue-debate": () => {
      const c = contrasts.find((x) => !used.has(x.sentence));
      if (c) {
        used.add(c.sentence);
        return {
          caption: shorten(c.section, 80),
          dialogue: [
            { speaker: A, castId: "a", text: shorten(c.before.replace(/^[a-z]/, (ch) => ch.toUpperCase()) + "...", 110), bubble: "shout" },
            { speaker: B, castId: "b", text: shorten(`But ${c.after.replace(/[.!?]+$/, "")}.`, 120), bubble: "speech" },
          ],
          sfx: sfx["dialogue-debate"],
          visualCue: { motif: "split-confrontation", focus: c.sentence, labels: [phraseLabel(c.before), phraseLabel(c.after)], mood: "tension" },
          sourceSection: c.section,
        };
      }
      const s = doc.sections[1] ?? doc.sections[0];
      const sents = s.paragraphs.flatMap(sentences).filter((x) => !used.has(x));
      sents.slice(0, 2).forEach((x) => used.add(x));
      return {
        caption: shorten(s.heading, 80),
        dialogue: [
          { speaker: A, castId: "a", text: shorten(`Wait, ${(sents[0] ?? s.heading).replace(/^[A-Z]/, (ch) => ch.toLowerCase())}`, 110), bubble: "shout" },
          { speaker: B, castId: "b", text: shorten(sents[1] ?? sents[0] ?? doc.summary, 120), bubble: "speech" },
        ],
        sfx: sfx["dialogue-debate"],
        visualCue: { motif: "split-confrontation", focus: s.heading, labels: [phraseLabel(sents[0] ?? s.heading), keywords[1] ?? "next"], mood: "tension" },
        sourceSection: s.heading,
      };
    },
    "diagram-action": () => {
      const s = listSection ?? doc.sections[Math.min(2, doc.sections.length - 1)];
      const items = (listSection ? s.list : keywords.slice(1, 5).map(titleCase)).slice(0, 4);
      return {
        caption: shorten(s.heading, 70),
        dialogue: [{ speaker: B, castId: "b", text: shorten(`Watch closely: ${items.map((i) => (listSection ? phraseLabel(i) : i)).join(" \u2192 ")}.`, 110), bubble: "speech" }],
        sfx: sfx["diagram-action"],
        visualCue: { motif: "flow-diagram", focus: s.heading, labels: items.map((i) => shorten(i, 40)), mood: "explanation" },
        sourceSection: s.heading,
      };
    },
    "code-terminal": () => {
      const code = codeSection?.code[0] ?? `curl -H "Accept: ${mediaType}" ${selfUrl}`;
      const ctx = take(codeSection ? codeSection.paragraphs.flatMap(sentences) : [], "One header changes the whole representation.");
      return {
        caption: shorten(codeSection?.heading ?? "The request", 70),
        dialogue: [
          { speaker: A, castId: "a", text: shorten(ctx, 100), bubble: "shout" },
          { speaker: B, castId: "b", text: "Read the wire. Every byte is honest.", bubble: "whisper" },
        ],
        sfx: sfx["code-terminal"],
        visualCue: { motif: "terminal", focus: code.split("\n")[0], labels: [], code, mood: "focus" },
        sourceSection: codeSection?.heading ?? "synthesized request",
      };
    },
    cliffhanger: () => {
      const q = questions[questions.length - 1] ?? firstSentence(lastSection.paragraphs[lastSection.paragraphs.length - 1] ?? lastSection.heading);
      return {
        caption: tone === "noir" ? "The case was not closed." : "But one question remained...",
        dialogue: [{ speaker: A, castId: "a", text: shorten(q, 120), bubble: "thought" }],
        sfx: sfx.cliffhanger,
        visualCue: { motif: "eyes-closeup", focus: q, labels: [keywordIn(q, keywords) || "?"], mood: "suspense" },
        sourceSection: lastSection.heading,
      };
    },
    epilogue: () => {
      const quote = quotes[0];
      const takeaway = take([...lastSection.paragraphs.flatMap(sentences), ...sentences(doc.summary)], doc.summary);
      return {
        caption: shorten(narr(takeaway), 140),
        dialogue: [
          { speaker: B, castId: "b", text: shorten(quote ?? take([...lastSection.paragraphs.flatMap(sentences), ...doc.sections.flatMap((x) => x.paragraphs.flatMap(sentences)).reverse()], doc.summary), 120), bubble: "speech" },
          { speaker: A, castId: "a", text: shorten(`Next stop: ${keywords[1] ?? keywords[0] ?? "the wire"}.`, 50), bubble: "speech" },
        ],
        sfx: sfx.epilogue,
        visualCue: { motif: "sunrise-skyline", focus: takeaway, labels: keywords.slice(0, 3), mood: "resolve" },
        sourceSection: quote ? "pull quote" : lastSection.heading,
      };
    },
  };

  const layout = LAYOUTS[panelCount];
  const panels: ComicPanel[] = layout.map((slot, i) => ({
    panelNumber: i + 1,
    readingOrder: i + 1,
    layoutSpan: slot.span,
    sceneType: slot.scene,
    ...scenes[slot.scene](),
  }));

  const svgUrl = new URL(selfUrl);
  svgUrl.searchParams.set("export", "svg");
  return {
    ...envelope(doc, mediaType, "comic", params, applied),
    title: doc.title,
    reading,
    tone,
    cast,
    panels,
    exportSvg: svgUrl.pathname + svgUrl.search,
  };
}

// --- SVG serialization -------------------------------------------------------

interface SceneNode {
  t: string;
  a?: Record<string, string | number>;
  c?: SceneNode[];
  x?: string;
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function serializeNode(node: SceneNode): string {
  const attrs = Object.entries(node.a ?? {})
    .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
    .join("");
  const children = (node.c ?? []).map(serializeNode).join("");
  const text = node.x !== undefined ? escapeXml(node.x) : "";
  if (!children && !text) return `<${node.t}${attrs}/>`;
  return `<${node.t}${attrs}>${text}${children}</${node.t}>`;
}

function svgTextBlock(lines: string[], x: number, y: number, size: number, anchor: string, font: string, weight = 400): SceneNode {
  return {
    t: "text",
    a: { x, y, "font-family": font, "font-size": size, "font-weight": weight, fill: INK, "text-anchor": anchor },
    c: lines.map((ln, i) => ({ t: "tspan", a: { x, dy: i === 0 ? 0 : Math.round(size * 1.22) }, x: ln })),
  };
}

export function comicToSvg(comic: ComicPayload): string {
  const pageW = 1000;
  const gutter = 16;
  const rowH = 230;
  const header = 74;
  const rtl = comic.reading === "rtl";
  const rects = layoutPage(comic.panels, pageW, gutter, rowH, rtl);
  const bodyH = Math.max(...rects.map((r: { y: number; h: number }) => r.y + r.h)) + gutter;
  const pageH = header + bodyH + 40;
  const children: SceneNode[] = [
    { t: "rect", a: { x: 0, y: 0, width: pageW, height: pageH, fill: PAPER } },
    { t: "text", a: { x: gutter, y: 44, "font-family": SFX_FONT, "font-size": 34, fill: INK, "letter-spacing": 1 }, x: shorten(comic.title.toUpperCase(), 44) },
    {
      t: "text",
      a: { x: pageW - gutter, y: 44, "font-family": LETTERING_FONT, "font-size": 14, fill: INK, "text-anchor": "end" },
      x: `${comic.mediaType} \u00b7 ${comic.tone} \u00b7 read ${rtl ? "right-to-left \u2190" : "left-to-right \u2192"}`,
    },
    { t: "rect", a: { x: gutter, y: 56, width: pageW - gutter * 2, height: 6, fill: INK } },
  ];
  comic.panels.forEach((p, i) => {
    const r = rects[i];
    const art = buildPanelArt(p, comic.cast, Math.round(r.w), Math.round(r.h), `p${i + 1}`) as SceneNode;
    const g: SceneNode[] = [];
    const artAttrs: Record<string, string | number> = { ...(art.a ?? {}), x: 0, y: 0 };
    delete artAttrs.xmlns;
    g.push({ ...art, a: artAttrs });
    // caption box
    const capLines = wrapText(p.caption, Math.max(18, Math.floor(r.w / 9.5))).slice(0, 3);
    const capW = Math.min(r.w - 20, Math.max(...capLines.map((l: string) => l.length)) * 7.6 + 20);
    const capX = rtl ? r.w - capW - 8 : 8;
    g.push({ t: "rect", a: { x: capX, y: 8, width: capW, height: capLines.length * 16 + 12, fill: "#fffbe6", stroke: INK, "stroke-width": 2 } });
    g.push(svgTextBlock(capLines, capX + 10, 24, 12.5, "start", LETTERING_FONT, 700));
    // bubbles
    const slot = (OVERLAY_SLOTS as Record<string, { sfx: string; bubbles: string }>)[p.sceneType] ?? { sfx: "bottom-left", bubbles: "split" };
    let by = 20 + capLines.length * 16 + 12;
    p.dialogue.slice(0, 2).forEach((d, di) => {
      const maxW = slot.bubbles === "right" ? r.w * 0.4 : r.w * 0.6;
      const lines = wrapText(d.text, Math.max(14, Math.floor(maxW / 7.6) - 3)).slice(0, 4);
      const bw = Math.min(maxW, Math.max(...lines.map((l: string) => l.length)) * 7.4 + 30);
      const bh = lines.length * 16 + 22;
      const leftSide = slot.bubbles === "right" ? false : slot.bubbles === "speaker" ? d.castId === "a" : (di % 2 === 0) !== rtl;
      const bx = leftSide ? 14 : r.w - bw - 14;
      if (slot.bubbles === "top" && di === 1) by = 20 + capLines.length * 16 + 12 + 26;
      if (by + bh > r.h - 10) by = Math.max(8, r.h - bh - 10);
      const tailX = bx + bw / 2;
      const shape: SceneNode =
        d.bubble === "thought"
          ? { t: "ellipse", a: { cx: bx + bw / 2, cy: by + bh / 2, rx: bw / 2, ry: bh / 2, fill: "#ffffff", stroke: INK, "stroke-width": 2.5, "stroke-dasharray": "2 4" } }
          : d.bubble === "shout"
            ? { t: "rect", a: { x: bx, y: by, width: bw, height: bh, rx: 4, fill: "#ffffff", stroke: INK, "stroke-width": 3.5 } }
            : { t: "rect", a: { x: bx, y: by, width: bw, height: bh, rx: bh / 2, fill: "#ffffff", stroke: INK, "stroke-width": 2.5, "stroke-dasharray": d.bubble === "whisper" ? "6 4" : "none" } };
      g.push({ t: "path", a: { d: `M ${tailX - 9} ${by + bh - 2} L ${tailX + (leftSide ? 18 : -18)} ${by + bh + 18} L ${tailX + 9} ${by + bh - 2} Z`, fill: "#ffffff", stroke: INK, "stroke-width": 2.5, "stroke-linejoin": "round" } });
      g.push(shape);
      g.push(svgTextBlock(lines, bx + bw / 2, by + 20, 12.5, "middle", LETTERING_FONT, d.bubble === "shout" ? 700 : 400));
      if (slot.bubbles !== "top") by += bh + 14;
    });
    // SFX stamp
    const sfxSize = Math.min(46, Math.max(24, r.w / 12));
    const mid = slot.sfx.endsWith("middle");
    const top = slot.sfx.startsWith("top");
    const right = slot.sfx.endsWith("right");
    const sx = mid ? r.w / 2 : right ? r.w - 20 : 20;
    const sy = slot.sfx === "middle" ? r.h / 2 : top ? 40 + capLines.length * 16 : r.h - 30;
    g.push({
      t: "text",
      a: {
        x: sx,
        y: sy,
        "font-family": SFX_FONT,
        "font-size": sfxSize,
        fill: ACCENT,
        stroke: INK,
        "stroke-width": 2,
        "paint-order": "stroke",
        "text-anchor": mid ? "middle" : right ? "end" : "start",
        transform: `rotate(-10 ${sx} ${sy})`,
      },
      x: p.sfx,
    });
    g.push({ t: "text", a: { x: rtl ? r.w - 8 : 8, y: r.h - 8, "font-family": SFX_FONT, "font-size": 12, fill: "#ffffff", stroke: INK, "stroke-width": 3, "paint-order": "stroke", "text-anchor": rtl ? "end" : "start" }, x: String(p.panelNumber) });
    g.push({ t: "rect", a: { x: 0, y: 0, width: r.w, height: r.h, fill: "none", stroke: INK, "stroke-width": 4 } });
    children.push({ t: "svg", a: { x: r.x, y: header + r.y, width: r.w, height: r.h, viewBox: `0 0 ${r.w} ${r.h}`, overflow: "hidden" }, c: g });
  });
  children.push({
    t: "text",
    a: { x: gutter, y: pageH - 16, "font-family": LETTERING_FONT, "font-size": 12, fill: INK },
    x: `Compiled at the edge from ${comic.source.url} (${comic.source.parser}, ${comic.source.sourceBytes} source bytes). Deterministic transform, no model inference.`,
  });
  const root: SceneNode = {
    t: "svg",
    a: { xmlns: "http://www.w3.org/2000/svg", width: pageW, height: pageH, viewBox: `0 0 ${pageW} ${pageH}`, role: "img", "aria-label": `Manga page: ${comic.title}` },
    c: [{ t: "title", x: `${comic.title} (${comic.mediaType})` }, ...children],
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializeNode(root)}\n`;
}

// ---------------------------------------------------------------------------
// deck/slides
// ---------------------------------------------------------------------------

export interface Slide {
  number: number;
  type: "cover" | "thesis" | "visual" | "quote" | "takeaways";
  title: string;
  body: string[];
  visual?: { kind: "flow" | "code" | "bars" | "contrast"; items: string[] };
  notes: string;
}

export function compileDeck(doc: SourceDoc, mediaType: string, params: Record<string, string>) {
  const applied: Record<string, string> = {};
  const total = intParam(params, "slides", 8, 4, 12, applied);
  const ratio = enumParam(params, "ratio", ["16x9", "4x3"] as const, "16x9", applied);
  const keywords = topKeywords(doc, 8);
  const contrasts = findContrasts(doc);
  const quote = allQuotes(doc)[0] ?? sentences(doc.summary)[0] ?? doc.title;
  const visualCount = Math.max(0, total - 4);
  const sections = doc.sections.slice(0, visualCount);
  const slides: Slide[] = [];
  slides.push({
    number: 1,
    type: "cover",
    title: doc.title,
    body: [shorten(doc.summary, 140), doc.author ? `by ${doc.author}` : new URL(doc.url).hostname],
    notes: `Open with the core claim: ${shorten(doc.summary, 220)}`,
  });
  slides.push({
    number: 2,
    type: "thesis",
    title: "The claim",
    body: [shorten(firstSentence(doc.summary), 160)],
    notes: `State the thesis plainly, then preview the ${sections.length} sections that follow.`,
  });
  sections.forEach((s, i) => {
    const sents = s.paragraphs.flatMap(sentences);
    const contrast = contrasts.find((c) => c.section === s.heading);
    const visual: Slide["visual"] = s.code.length
      ? { kind: "code", items: s.code[0].split("\n").slice(0, 6) }
      : s.list.length
        ? { kind: "flow", items: s.list.slice(0, 5).map((l) => shorten(l, 46)) }
        : contrast
          ? { kind: "contrast", items: [shorten(contrast.before, 60), shorten(contrast.after, 60)] }
          : { kind: "bars", items: keywords.filter((k) => sectionText(s).toLowerCase().includes(k)).slice(0, 4).concat(keywords.slice(0, 2)).slice(0, 4) };
    slides.push({
      number: slides.length + 1,
      type: "visual",
      title: s.heading,
      body: sents.slice(0, 3).map((t) => shorten(t, 120)),
      visual,
      notes: shorten(s.paragraphs.join(" "), 420),
    });
  });
  slides.push({
    number: slides.length + 1,
    type: "quote",
    title: "Pull quote",
    body: [shorten(quote, 180)],
    notes: "Pause on the quote. Let it land before the takeaways.",
  });
  slides.push({
    number: slides.length + 1,
    type: "takeaways",
    title: "Takeaways",
    body: doc.sections.slice(0, 4).map((s) => shorten(firstSentence(s.paragraphs[0] ?? s.heading), 100)),
    notes: `Close by pointing back to the canonical source: ${doc.url}`,
  });
  return { ...envelope(doc, mediaType, "deck", params, applied), title: doc.title, ratio, slides };
}

// ---------------------------------------------------------------------------
// audio/podcast
// ---------------------------------------------------------------------------

export interface PodcastTurn {
  speaker: string;
  voice: number;
  text: string;
  emphasis: string[];
  chapter: number;
  timestamp: string;
}

function mmss(seconds: number): string {
  const s = Math.round(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function compilePodcast(doc: SourceDoc, mediaType: string, params: Record<string, string>) {
  const applied: Record<string, string> = {};
  const hostCount = intParam(params, "hosts", 2, 1, 3, applied);
  const pace = intParam(params, "pace", 155, 120, 200, applied);
  const hosts = ["Host A", "Host B", "Host C"].slice(0, hostCount);
  const keywords = topKeywords(doc, 10);
  const turns: PodcastTurn[] = [];
  const chapters: { number: number; title: string; start: string }[] = [];
  let clock = 0;
  let speakerIdx = 0;
  const say = (text: string, chapter: number, forceSpeaker?: number) => {
    const idx = forceSpeaker !== undefined ? forceSpeaker % hostCount : speakerIdx % hostCount;
    const lower = text.toLowerCase();
    turns.push({
      speaker: hosts[idx],
      voice: idx,
      text,
      emphasis: keywords.filter((k) => lower.includes(k)).slice(0, 3),
      chapter,
      timestamp: mmss(clock),
    });
    clock += (text.split(/\s+/).length / pace) * 60 + 0.6;
    speakerIdx = idx + 1;
  };
  chapters.push({ number: 0, title: "Cold open", start: mmss(clock) });
  say(`Welcome in. Today's episode: ${doc.title}.`, 0, 0);
  say(shorten(doc.summary, 260), 0, 1);
  doc.sections.slice(0, 6).forEach((s, i) => {
    const ch = i + 1;
    chapters.push({ number: ch, title: s.heading, start: mmss(clock) });
    const sents = s.paragraphs.flatMap(sentences);
    say(`So, ${s.heading.replace(/[.?!]+$/, "").toLowerCase()}. Where does that start?`, ch, 0);
    if (sents[0]) say(sents[0], ch, 1);
    if (sents[1]) say(hostCount > 2 ? sents[1] : `Right, and ${sents[1].charAt(0).toLowerCase()}${sents[1].slice(1)}`, ch, hostCount > 2 ? 2 : 0);
    if (sents[2]) say(sents[2], ch, 1);
    if (s.quotes[0]) say(`There's a line here worth reading out: "${s.quotes[0]}"`, ch, 0);
    if (s.list.length) say(`The steps: ${s.list.slice(0, 4).join("; ")}.`, ch, 1);
  });
  chapters.push({ number: chapters.length, title: "Wrap-up", start: mmss(clock) });
  say(`That's the episode. The canonical page lives at ${doc.url}, and this script was compiled from it at the edge.`, chapters.length - 1, 0);
  if (hostCount > 1) say("Same URL, different Accept header. See you next time.", chapters.length - 1, 1);
  return {
    ...envelope(doc, mediaType, "podcast", params, applied),
    title: doc.title,
    hosts: hosts.map((h, i) => ({ name: h, voice: i })),
    paceWpm: pace,
    durationEstimate: mmss(clock),
    chapters,
    turns,
  };
}

export function podcastToText(p: ReturnType<typeof compilePodcast>): string {
  const lines = [`# ${p.title}`, `# media type: text/x-podcast-script (edge-deterministic)`, `# est. duration ${p.durationEstimate} at ${p.paceWpm} wpm`, ""];
  let chapter = -1;
  for (const t of p.turns) {
    if (t.chapter !== chapter) {
      chapter = t.chapter;
      const c = p.chapters.find((x) => x.number === chapter);
      lines.push("", `[${c?.start ?? t.timestamp}] CHAPTER ${chapter}: ${c?.title ?? ""}`);
    }
    lines.push(`${t.timestamp}  ${t.speaker.toUpperCase()}: ${t.text}`);
  }
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// study/flashcards
// ---------------------------------------------------------------------------

export function compileFlashcards(doc: SourceDoc, mediaType: string, params: Record<string, string>) {
  const applied: Record<string, string> = {};
  const max = intParam(params, "cards", 8, 3, 16, applied);
  const cards: { id: string; front: string; back: string; hint: string; anchor: string; kind: string; code?: string }[] = [];
  const seen = new Set<string>();
  const push = (c: (typeof cards)[number]) => {
    if (cards.length >= max || seen.has(c.front)) return;
    seen.add(c.front);
    cards.push(c);
  };
  const defRe = /^(?:An?|The)?\s*([A-Za-z][\w\s:/.-]{2,40}?)\s+(is|are|means|lets|gives|tells)\s+(.{12,})$/;
  for (const s of doc.sections) {
    const anchor = `#${slugify(s.heading)}`;
    const sents = s.paragraphs.flatMap(sentences);
    if (sents[0]) {
      push({
        id: `c${cards.length + 1}`,
        kind: "concept",
        front: `What is the key point of \u201c${s.heading}\u201d?`,
        back: shorten(sents[0], 220),
        hint: `Starts with: ${sents[0].split(/\s+/).slice(0, 3).join(" ")}\u2026`,
        anchor,
      });
    }
    for (const sent of sents.slice(1)) {
      const m = sent.match(defRe);
      if (m && !STOPWORDS.has(m[1].toLowerCase())) {
        push({
          id: `c${cards.length + 1}`,
          kind: "definition",
          front: `What ${m[2]} ${m[1].trim()}${m[2] === "is" || m[2] === "are" ? "" : "\u2026"}?`,
          back: shorten(sent, 220),
          hint: `Section: ${s.heading}`,
          anchor,
        });
        break;
      }
    }
  }
  for (const c of findContrasts(doc)) {
    push({
      id: `c${cards.length + 1}`,
      kind: "contrast",
      front: `Complete the contrast: \u201c${shorten(c.before, 90)}\u2026\u201d`,
      back: shorten(c.after, 200),
      hint: `Look for "but" / "instead" in ${c.section}`,
      anchor: `#${slugify(c.section)}`,
    });
  }
  for (const s of doc.sections) {
    if (!s.code.length) continue;
    push({
      id: `c${cards.length + 1}`,
      kind: "code",
      front: `Which section uses this snippet, and why?`,
      code: s.code[0].split("\n").slice(0, 5).join("\n"),
      back: `${s.heading}: ${shorten(firstSentence(s.paragraphs[0] ?? ""), 160)}`,
      hint: `It appears near \u201c${shorten(s.heading, 40)}\u201d`,
      anchor: `#${slugify(s.heading)}`,
    });
  }
  return { ...envelope(doc, mediaType, "flashcards", params, applied), title: doc.title, deckSize: cards.length, cards };
}

// ---------------------------------------------------------------------------
// visual/zine
// ---------------------------------------------------------------------------

export function compileZine(doc: SourceDoc, mediaType: string, params: Record<string, string>) {
  const applied: Record<string, string> = {};
  const inkSet = enumParam(params, "inks", ["cobalt+coral", "fluoro-pink+teal"] as const, "cobalt+coral", applied);
  const inks =
    inkSet === "cobalt+coral"
      ? [
          { name: "cobalt", hex: "#0078bf", layer: "key", approx: "Riso Blue" },
          { name: "coral", hex: "#ff665e", layer: "accent", approx: "Riso Coral/Bright Red" },
        ]
      : [
          { name: "fluoro-pink", hex: "#ff48b0", layer: "key", approx: "Riso Fluorescent Pink" },
          { name: "teal", hex: "#00838a", layer: "accent", approx: "Riso Teal" },
        ];
  const keywords = topKeywords(doc, 10);
  const seed = hashString(doc.url);
  const halftones = ["dots", "lines", "grain"] as const;
  const secs = doc.sections;
  const pick = (i: number) => secs[i % Math.max(1, secs.length)];
  const body = (s: DocSection | undefined, n = 2) => (s ? s.paragraphs.flatMap(sentences).slice(0, n).map((t) => shorten(t, 140)).join(" ") : "");
  const pages = [
    { pageNumber: 1, role: "front-cover", headline: doc.title, body: `Issue #${(seed % 90) + 10} \u00b7 ${new URL(doc.url).hostname}`, bigWord: (keywords[0] ?? "zine").toUpperCase() },
    { pageNumber: 2, role: "manifesto", headline: "Why this exists", body: shorten(doc.summary, 260), bigWord: (keywords[1] ?? "why").toUpperCase() },
    { pageNumber: 3, role: "feature", headline: pick(0)?.heading ?? "", body: body(pick(0)), bigWord: (keywords[2] ?? "one").toUpperCase() },
    { pageNumber: 4, role: "centre-left", headline: pick(1)?.heading ?? "", body: body(pick(1)), bigWord: (keywords[3] ?? "two").toUpperCase() },
    { pageNumber: 5, role: "centre-right", headline: pick(2)?.heading ?? "", body: (pick(2)?.list.length ? pick(2).list.slice(0, 4).map((l) => `\u2192 ${shorten(l, 60)}`).join(" ") : body(pick(2))), bigWord: (keywords[4] ?? "three").toUpperCase() },
    { pageNumber: 6, role: "feature", headline: pick(3)?.heading ?? "", body: body(pick(3)), bigWord: (keywords[5] ?? "four").toUpperCase() },
    { pageNumber: 7, role: "pull-quote", headline: "Overheard", body: shorten(allQuotes(doc)[0] ?? findQuestions(doc)[0] ?? doc.summary, 200), bigWord: "\u201c" },
    { pageNumber: 8, role: "back-cover", headline: "Fold, cut, share", body: `Source: ${doc.url}. Compiled at the edge with Accept: ${mediaType}.`, bigWord: (keywords[6] ?? "end").toUpperCase() },
  ].map((p, i) => ({
    ...p,
    inkLayer: i % 3 === 0 ? "overprint" : i % 2 ? inks[0].name : inks[1].name,
    halftone: halftones[(seed + i) % 3],
    misregistration: { x: ((seed >> (i * 2)) % 5) - 2, y: ((seed >> (i * 3)) % 5) - 2 },
  }));
  return {
    ...envelope(doc, mediaType, "zine", params, applied),
    title: doc.title,
    inks,
    paper: { name: "cream", hex: "#f4ecd8" },
    imposition: {
      sheet: "A4 or US Letter, landscape",
      folds: 3,
      cut: "single slit along the centre fold between pages 2-3 and 6-7",
      grid: [
        [5, 4, 3, 2],
        [6, 7, 8, 1],
      ],
      rotatedRow: 0,
    },
    spreads: [[1], [2, 3], [4, 5], [6, 7], [8]],
    pages,
  };
}

// ---------------------------------------------------------------------------
// code/spec-tree
// ---------------------------------------------------------------------------

export function compileSpecTree(doc: SourceDoc, mediaType: string, params: Record<string, string>) {
  const applied: Record<string, string> = {};
  const depth = intParam(params, "depth", 2, 1, 2, applied);
  const keywords = topKeywords(doc, 6);
  const W = 900;
  const H = 560;
  const cx = W / 2;
  const cy = H / 2;
  const secs = doc.sections.slice(0, 8);
  const entities: { id: string; label: string; kind: "resource" | "section" | "concept"; x: number; y: number }[] = [
    { id: "doc", label: shorten(doc.title, 36), kind: "resource", x: cx, y: cy },
  ];
  const edges: { from: string; to: string; rel: "contains" | "mentions" }[] = [];
  secs.forEach((s, i) => {
    const a = -Math.PI / 2 + (i / secs.length) * Math.PI * 2;
    entities.push({ id: `s${i + 1}`, label: shorten(s.heading, 28), kind: "section", x: Math.round(cx + Math.cos(a) * 170), y: Math.round(cy + Math.sin(a) * 150) });
    edges.push({ from: "doc", to: `s${i + 1}`, rel: "contains" });
  });
  if (depth >= 2) {
    const concepts = keywords
      .map((k) => {
        const linked = secs.map((s, i) => ({ i, hit: sectionText(s).toLowerCase().includes(k) })).filter((x) => x.hit);
        const avg = linked.length ? linked.reduce((acc, l) => acc + l.i, 0) / linked.length : 0;
        return { k, linked, avg };
      })
      .filter((c) => c.linked.length > 0)
      .sort((a, b) => a.avg - b.avg);
    concepts.forEach((c, j) => {
      const a = -Math.PI / 2 + ((j + 0.5) / concepts.length) * Math.PI * 2;
      entities.push({ id: `k${j + 1}`, label: c.k, kind: "concept", x: Math.round(cx + Math.cos(a) * 360), y: Math.round(cy + Math.sin(a) * 235) });
      for (const l of c.linked.slice(0, 3)) edges.push({ from: `s${l.i + 1}`, to: `k${j + 1}`, rel: "mentions" });
    });
  }
  const modal: [RegExp, string][] = [
    [/\b(must not|cannot|can't|never)\b/i, "MUST NOT"],
    [/\b(must|needs? to|need|requires?|only)\b/i, "MUST"],
    [/\b(should|ought)\b/i, "SHOULD"],
    [/\b(may|can)\b/i, "MAY"],
  ];
  const assertions: { id: string; level: string; text: string; section: string; test: string }[] = [];
  for (const s of doc.sections) {
    for (const sent of s.paragraphs.flatMap(sentences)) {
      if (assertions.length >= 8 || sent.endsWith("?")) continue;
      const hit = modal.find(([re]) => re.test(sent));
      if (!hit || hit[1] === "MAY") continue;
      assertions.push({
        id: `A${assertions.length + 1}`,
        level: hit[1],
        text: shorten(sent, 200),
        section: s.heading,
        test: `Given ${doc.url}#${slugify(s.heading)}, verify the ${hit[1]} condition holds.`,
      });
    }
  }
  for (const s of secs) {
    if (assertions.length >= 6) break;
    assertions.push({
      id: `A${assertions.length + 1}`,
      level: "MUST",
      text: `Every derived representation MUST retain section \u201c${shorten(s.heading, 60)}\u201d.`,
      section: s.heading,
      test: `Fetch each faux media type and check that "${shorten(s.heading, 40)}" is referenced.`,
    });
  }
  return { ...envelope(doc, mediaType, "spec-tree", params, applied), title: doc.title, canvas: { width: W, height: H }, depth, entities, edges, assertions };
}

// ---------------------------------------------------------------------------
// Custom type/subtype: adaptive synthesized blocks
// ---------------------------------------------------------------------------

export interface CustomBlock {
  kind: string;
  label: string;
  text?: string;
  items?: string[];
  lines?: { speaker: string; text: string }[];
}

const SHAPES: { shape: string; re: RegExp }[] = [
  { shape: "stage-play", re: /play|stage|theat|screenplay|script|drama/ },
  { shape: "man-page", re: /man-page|manpage|^man$|cli|manual|troff/ },
  { shape: "recipe", re: /recipe|steps|howto|how-to|cook/ },
  { shape: "noir-narration", re: /noir|detective|hardboiled/ },
  { shape: "verse", re: /haiku|poem|poetry|verse|sonnet|limerick/ },
  { shape: "thread", re: /thread|tweet|social|post|toot|skeet/ },
  { shape: "timeline", re: /timeline|changelog|history|chronicle/ },
];

export function detectShape(mediaType: string): string {
  const [type, subtype = ""] = mediaType.toLowerCase().split("/");
  for (const s of SHAPES) if (s.re.test(subtype)) return s.shape;
  for (const s of SHAPES) if (s.re.test(type)) return s.shape;
  return "outline";
}

export function compileCustom(doc: SourceDoc, mediaType: string, params: Record<string, string>, selfUrl: string) {
  const shape = detectShape(mediaType);
  const keywords = topKeywords(doc, 8);
  const secs = doc.sections.slice(0, 6);
  const blocks: CustomBlock[] = [];
  const sentOf = (s: DocSection) => s.paragraphs.flatMap(sentences);
  switch (shape) {
    case "stage-play":
      blocks.push({ kind: "title", label: doc.title.toUpperCase(), text: `A play in ${secs.length} scenes. Adapted from ${doc.url}.` });
      blocks.push({ kind: "cast", label: "Dramatis personae", items: ["THE CLIENT, who sends the request", "THE SERVER, who chooses the representation", `THE ${(keywords[0] ?? "cache").toUpperCase()}, who watches from the wings`] });
      secs.forEach((s, i) => {
        const sents = sentOf(s);
        blocks.push({
          kind: "scene",
          label: `Scene ${i + 1}: ${s.heading}`,
          text: `[Lights up. ${shorten(sents[0] ?? s.heading, 120)}]`,
          lines: sents.slice(1, 4).map((t, j) => ({ speaker: j % 2 ? "THE SERVER" : "THE CLIENT", text: shorten(t, 180) })),
        });
      });
      blocks.push({ kind: "direction", label: "Curtain", text: "[Blackout. The URL remains on the screen, unchanged.]" });
      break;
    case "man-page": {
      const name = slugify(doc.title);
      blocks.push({ kind: "section", label: "NAME", text: `${name} \u2014 ${shorten(firstSentence(doc.summary), 90)}` });
      blocks.push({ kind: "code", label: "SYNOPSIS", text: `curl -H "Accept: ${mediaType}" ${selfUrl}` });
      blocks.push({ kind: "section", label: "DESCRIPTION", text: shorten(doc.summary, 400) });
      blocks.push({ kind: "options", label: "SECTIONS", items: secs.map((s) => `--${slugify(s.heading)}  ${shorten(firstSentence(s.paragraphs[0] ?? s.heading), 90)}`) });
      blocks.push({ kind: "section", label: "SEE ALSO", items: [doc.url, "RFC 9110 section 12.5.1 (Accept)", "IANA media types registry"] });
      break;
    }
    case "recipe":
      blocks.push({ kind: "title", label: doc.title, text: `Serves: every client that sends Accept. Prep time: one round trip.` });
      blocks.push({ kind: "ingredients", label: "Ingredients", items: keywords.map((k) => `1 measure of ${k}`) });
      blocks.push({ kind: "steps", label: "Method", items: secs.map((s, i) => `${i + 1}. ${s.heading}: ${shorten(firstSentence(s.paragraphs[0] ?? ""), 120)}`) });
      blocks.push({ kind: "note", label: "Chef's note", text: shorten(allQuotes(doc)[0] ?? doc.summary, 200) });
      break;
    case "noir-narration":
      blocks.push({ kind: "title", label: `The case of ${doc.title.toLowerCase()}`, text: "A hardboiled reading." });
      secs.forEach((s) => {
        const sents = sentOf(s);
        blocks.push({ kind: "narration", label: s.heading, text: `It was ${sents[0] ? sents[0].charAt(0).toLowerCase() + sents[0].slice(1) : s.heading}` + (sents[1] ? ` ${sents[1]}` : "") });
      });
      break;
    case "verse":
      secs.forEach((s) => {
        const words = s.heading.split(/\s+/);
        const kw = keywordIn(sectionText(s), keywords) || keywords[0] || "web";
        blocks.push({ kind: "stanza", label: s.heading, items: [words.slice(0, 3).join(" ").toLowerCase(), `${kw} shifts its shape`, `one URL remains`] });
      });
      break;
    case "thread":
      secs.forEach((s, i) => {
        blocks.push({ kind: "post", label: `${i + 1}/${secs.length}`, text: shorten(`${s.heading}: ${sentOf(s).slice(0, 2).join(" ")}`, 270) });
      });
      break;
    case "timeline":
      secs.forEach((s, i) => blocks.push({ kind: "event", label: `T+${i}`, text: `${s.heading} \u2014 ${shorten(firstSentence(s.paragraphs[0] ?? ""), 140)}` }));
      break;
    default:
      blocks.push({ kind: "title", label: doc.title, text: shorten(doc.summary, 240) });
      secs.forEach((s) => blocks.push({ kind: "section", label: s.heading, items: sentOf(s).slice(0, 3).map((t) => shorten(t, 140)) }));
  }
  const paramText = Object.entries(params).map(([k, v]) => `${k}=${v}`).join(", ") || "none";
  const aiPromptTemplate = [
    `Rewrite the extracted page below as a "${mediaType}" representation.`,
    `Detected shape heuristic: ${shape}. Media type parameters: ${paramText}.`,
    `Use only facts present in the source. Keep every section heading recognisable.`,
    `Return JSON: {"blocks":[{"kind":string,"label":string,"text"?:string,"items"?:string[],"lines"?:[{"speaker":string,"text":string}]}]}.`,
    `SOURCE TITLE: ${doc.title}`,
    `SOURCE URL: ${doc.url}`,
    `SOURCE SECTIONS: ${secs.map((s) => s.heading).join(" | ")}`,
  ].join("\n");
  return {
    ...envelope(doc, mediaType, "custom", params, {}),
    mode: "custom-synthesized",
    title: doc.title,
    shape,
    note: `"${mediaType}" is syntactically valid under RFC 9110 but unknown to this server. The edge picked the "${shape}" heuristic from the subtype name; use Live AI for a richer rendering.`,
    blocks,
    aiPromptTemplate,
  };
}

// ---------------------------------------------------------------------------
// Standard representations
// ---------------------------------------------------------------------------

export function renderJsonDoc(doc: SourceDoc) {
  return { mediaType: "application/json", kind: "json", generator: "edge-deterministic", document: doc };
}

export function renderHtmlDoc(doc: SourceDoc, alternates: { type: string; href: string }[]): string {
  const e = escapeXml;
  const secs = doc.sections
    .map((s) => {
      const parts = [`<h2 id="${e(slugify(s.heading))}">${e(s.heading)}</h2>`];
      for (const p of s.paragraphs) parts.push(`<p>${e(p)}</p>`);
      for (const q of s.quotes) parts.push(`<blockquote>${e(q)}</blockquote>`);
      if (s.list.length) parts.push(`<ul>${s.list.map((l) => `<li>${e(l)}</li>`).join("")}</ul>`);
      for (const c of s.code) parts.push(`<pre><code>${e(c)}</code></pre>`);
      return `<section>${parts.join("\n")}</section>`;
    })
    .join("\n");
  const alts = alternates.map((a) => `<link rel="alternate" type="${e(a.type)}" href="${e(a.href)}">`).join("\n");
  const altList = alternates.map((a) => `<li><a href="${e(a.href)}"><code>${e(a.type)}</code></a></li>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(doc.title)}</title>
<meta name="description" content="${e(doc.summary)}">
<link rel="canonical" href="${e(doc.url)}">
${alts}
</head>
<body>
<main>
<article>
<h1>${e(doc.title)}</h1>
<p><em>${e(doc.summary)}</em></p>
${secs}
</article>
<nav aria-label="Alternate representations"><h2>Same URL, other Accept values</h2><ul>${altList}</ul>
<p><a href="/">Open the Malleable Accept Studio</a></p></nav>
</main>
</body>
</html>
`;
}
