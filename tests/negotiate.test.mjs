import assert from "node:assert/strict";
import test from "node:test";
import { negotiate, parseAcceptHeader, parseMediaRange, validateRemoteHttpsUrl, formatMediaType, isIanaTopLevel } from "../src/negotiate.ts";
import { BUILTIN_DOCS, extractDocFromHtmlFallback } from "../src/docs.ts";
import { compileComic, compileCustom, comicToSvg, detectShape, findContrasts, topKeywords } from "../src/transforms.ts";

test("parseMediaRange reads RFC 9110 parameters, quoted values, and q", () => {
  const r = parseMediaRange('comic/manga; reading=rtl; panels=6; tone="shonen"; q=0.8');
  assert.equal(r.essence, "comic/manga");
  assert.deepEqual(r.params, { reading: "rtl", panels: "6", tone: "shonen" });
  assert.equal(r.q, 0.8);
  assert.equal(r.syntaxValid, true);
});

test("parseAcceptHeader splits on commas outside quotes", () => {
  const ranges = parseAcceptHeader('theater/stage-play; title="a, b", deck/slides;q=0.5');
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].params.title, "a, b");
  assert.equal(ranges[1].q, 0.5);
});

test("syntax validation flags missing slash, bad tokens, and bad q-values", () => {
  assert.equal(parseMediaRange("comic manga").syntaxValid, false);
  assert.equal(parseMediaRange("comic/man(ga)").syntaxValid, false);
  assert.equal(parseMediaRange("*/manga").syntaxValid, false);
  assert.equal(parseMediaRange("comic/manga;q=1.5").syntaxValid, false);
  assert.equal(parseMediaRange("comic/manga;q=0.125").syntaxValid, true);
});

test("negotiate picks every faux type and its alias", () => {
  const cases = [
    ["comic/manga", "comic"],
    ["application/vnd.aifocus.comic+json", "comic"],
    ["deck/slides", "deck"],
    ["application/x-slide-deck", "deck"],
    ["audio/podcast", "podcast"],
    ["text/x-podcast-script", "podcast"],
    ["study/flashcards", "flashcards"],
    ["application/x-flashcards", "flashcards"],
    ["visual/zine", "zine"],
    ["application/x-risograph-zine", "zine"],
    ["code/spec-tree", "spec-tree"],
    ["application/x-architecture-blueprint", "spec-tree"],
  ];
  for (const [accept, kind] of cases) {
    const n = negotiate(accept);
    assert.equal(n.kind, kind, accept);
    assert.equal(n.mode, "faux-builtin", accept);
    assert.equal(n.mediaType, accept);
  }
});

test("q-values and specificity order the ranges", () => {
  assert.equal(negotiate("deck/slides;q=0.4, comic/manga").kind, "comic");
  assert.equal(negotiate("comic/*;q=0.9, audio/podcast;q=0.2").kind, "comic");
  assert.equal(negotiate("comic/manga;q=0, deck/slides").kind, "deck");
  assert.equal(negotiate("text/html,application/xhtml+xml,*/*;q=0.8").kind, "html");
  assert.equal(negotiate("*/*").kind, "html");
  assert.equal(negotiate("").kind, "html");
  assert.equal(negotiate("visual/*").mediaType, "visual/zine");
});

test("custom type/subtype: permissive synthesizes, strict refuses", () => {
  const permissive = negotiate("theater/stage-play");
  assert.equal(permissive.kind, "custom");
  assert.equal(permissive.mode, "custom-synthesized");
  assert.equal(permissive.ianaTopLevelRegistered, false);
  const strict = negotiate("theater/stage-play", { strict: true });
  assert.equal(strict.mode, "not-acceptable");
  assert.equal(negotiate("comic/manga", { strict: true }).mode, "faux-builtin");
  assert.equal(negotiate("theater/stage-play, deck/slides;q=0.1", { strict: true }).kind, "deck");
});

test("a higher-q custom type beats a lower-q faux type in permissive mode", () => {
  assert.equal(negotiate("cli/man-page, comic/manga;q=0.5").kind, "custom");
});

test("query ?type overrides the Accept header", () => {
  const n = negotiate("text/html", { queryType: "deck/slides" });
  assert.equal(n.kind, "deck");
  assert.equal(n.source, "query");
});

test("formatMediaType quotes non-token parameter values", () => {
  assert.equal(formatMediaType("comic/manga", { reading: "ltr", panels: "6" }), "comic/manga; reading=ltr; panels=6");
  assert.equal(formatMediaType("x/y", { title: "a b" }), 'x/y; title="a b"');
});

test("IANA top-level registry facts", () => {
  assert.equal(isIanaTopLevel("audio"), true);
  assert.equal(isIanaTopLevel("haptics"), true);
  for (const t of ["comic", "deck", "study", "visual", "code", "theater"]) assert.equal(isIanaTopLevel(t), false, t);
});

test("SSRF guard blocks non-HTTPS, credentials, ports, private, loopback, and metadata hosts", () => {
  const blocked = [
    "http://example.com/",
    "ftp://example.com/",
    "https://user:pw@example.com/",
    "https://example.com:8443/",
    "https://localhost/",
    "https://127.0.0.1/",
    "https://10.0.0.5/",
    "https://172.16.3.4/",
    "https://192.168.1.1/",
    "https://169.254.169.254/latest/meta-data/",
    "https://100.64.0.1/",
    "https://[::1]/",
    "https://[fd00::1]/",
    "https://[fe80::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://metadata.google.internal/",
    "https://2130706433/",
    "https://0x7f000001/",
    "https://intranet/",
    "https://printer.local/",
  ];
  for (const u of blocked) assert.equal(validateRemoteHttpsUrl(u).ok, false, u);
  assert.equal(validateRemoteHttpsUrl("https://aifoc.us/hyper-content-negotiation/").ok, true);
  assert.equal(validateRemoteHttpsUrl("not a url").ok, false);
});

test("comic/manga compiles 4-6 panels with the required scene fields", () => {
  const doc = BUILTIN_DOCS[0];
  for (const panels of [4, 5, 6]) {
    const c = compileComic(doc, "comic/manga", { panels: String(panels) }, "https://x.dev/pages/hyper-content-negotiation");
    assert.equal(c.panels.length, panels);
    assert.equal(c.reading, "rtl");
    for (const p of c.panels) {
      assert.ok(["hero-splash", "dialogue-debate", "diagram-action", "cliffhanger", "code-terminal", "epilogue"].includes(p.sceneType));
      assert.ok(p.layoutSpan.cols >= 1 && p.layoutSpan.cols <= 6);
      assert.equal(typeof p.caption, "string");
      assert.ok(Array.isArray(p.dialogue) && p.dialogue.length >= 1);
      assert.equal(typeof p.sfx, "string");
      assert.equal(typeof p.visualCue.motif, "string");
      assert.equal(p.readingOrder, p.panelNumber);
    }
    assert.equal(c.panels[0].sceneType, "hero-splash");
    assert.equal(c.panels[panels - 1].sceneType, "epilogue");
  }
});

test("comic dialogue reuses source sentences without repeating them across panels", () => {
  const c = compileComic(BUILTIN_DOCS[0], "comic/manga", {}, "https://x.dev/p");
  const lines = c.panels.flatMap((p) => p.dialogue.map((d) => d.text));
  assert.equal(new Set(lines).size, lines.length);
});

test("comicToSvg returns a well-formed SVG with every panel", () => {
  for (const doc of BUILTIN_DOCS) {
    const c = compileComic(doc, "comic/manga", { reading: "ltr", panels: "6" }, "https://x.dev/p");
    const svg = comicToSvg(c);
    assert.match(svg, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.ok(svg.trim().endsWith("</svg>"));
    assert.equal((svg.match(/<svg /g) || []).length, 1 + 6 * 2, "root + 6 panel viewports + 6 art layers");
    assert.equal(/<script|on[a-z]+="/i.test(svg), false);
    // Stack-based tag balance check (attribute values are XML-escaped, so ">" never appears inside them)
    const stack = [];
    for (const m of svg.matchAll(/<(\/?)([a-zA-Z][\w:-]*)[^>]*?(\/?)>/g)) {
      if (m[3] === "/") continue;
      if (m[1] === "/") assert.equal(stack.pop(), m[2]);
      else stack.push(m[2]);
    }
    assert.equal(stack.length, 0);
  }
});

test("custom shapes are chosen from the subtype name", () => {
  assert.equal(detectShape("theater/stage-play"), "stage-play");
  assert.equal(detectShape("cli/man-page"), "man-page");
  assert.equal(detectShape("recipe/steps"), "recipe");
  assert.equal(detectShape("comic/noir"), "noir-narration");
  assert.equal(detectShape("foo/bar"), "outline");
  const c = compileCustom(BUILTIN_DOCS[1], "theater/stage-play", {}, "https://x.dev/p");
  assert.equal(c.mode, "custom-synthesized");
  assert.ok(c.blocks.some((b) => b.kind === "scene" && b.lines && b.lines.length > 0));
  assert.match(c.aiPromptTemplate, /theater\/stage-play/);
});

test("signals: contrasts and keywords come from the document", () => {
  assert.ok(findContrasts(BUILTIN_DOCS[0]).length >= 1);
  assert.ok(topKeywords(BUILTIN_DOCS[0]).includes("accept"));
});

test("regex fallback extractor builds sections from remote HTML", () => {
  const html = `<html><head><title>T</title><meta name="description" content="Desc &amp; more"></head><body><nav><p>menu menu menu menu menu menu menu</p></nav><article><h1>Hello world</h1><p>Intro paragraph that is long enough to keep around for the test.</p><h2>First</h2><p>The first section paragraph is long enough to keep, but it has a contrast.</p><ul><li>one item</li><li>two item</li></ul><pre><code>curl -H "Accept: comic/manga"</code></pre><h2>Second</h2><blockquote>A quote here.</blockquote></article></body></html>`;
  const doc = extractDocFromHtmlFallback(html, "https://example.com/posts/hello");
  assert.equal(doc.title, "Hello world");
  assert.equal(doc.summary, "Desc & more");
  assert.equal(doc.parser, "regex-fallback");
  assert.deepEqual(doc.sections.map((s) => s.heading), ["Introduction", "First", "Second"]);
  assert.deepEqual(doc.sections[1].list, ["one item", "two item"]);
  assert.equal(doc.sections[1].code[0], 'curl -H "Accept: comic/manga"');
  assert.equal(doc.sections[2].quotes[0], "A quote here.");
});
