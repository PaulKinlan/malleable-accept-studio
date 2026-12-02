import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest, STUDIO_CSP } from "../src/worker.ts";

const env = {
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/index.html") {
        return new Response("<!DOCTYPE html><html><title>studio</title></html>", { headers: { "Content-Type": "text/html" } });
      }
      if (u.pathname === "/app/index.html") return new Response(null, { status: 307, headers: { Location: "/app/" } });
      if (u.pathname === "/app/") return new Response("<!DOCTYPE html><html><title>PageMorph</title></html>", { headers: { "Content-Type": "text/html" } });
      if (u.pathname === "/app/pagemorph.js") return new Response("export {};", { headers: { "Content-Type": "text/javascript" } });
      if (u.pathname === "/app.js") return new Response("export {};", { headers: { "Content-Type": "text/javascript" } });
      return new Response("Not found", { status: 404 });
    },
  },
};

const PAGE = "https://studio.test/pages/hyper-content-negotiation";

async function get(url, accept, fetcher) {
  const res = await handleRequest(new Request(url, { headers: accept ? { Accept: accept } : {} }), env, fetcher);
  const text = await res.text();
  return { res, text, h: (k) => res.headers.get(k) };
}

function assertProtocolHeaders(h, { mediaType, mode, cacheRisk }) {
  assert.ok(h("content-type").startsWith(mediaType), `content-type ${h("content-type")} should start with ${mediaType}`);
  assert.equal(h("vary"), "Accept");
  assert.ok(h("content-location").startsWith("/pages/hyper-content-negotiation?type="));
  assert.match(h("link"), /rel="alternate"; type="comic\/manga"/);
  assert.match(h("link"), /rel="canonical"/);
  assert.equal(h("x-syntax-valid-rfc9110"), "true");
  assert.equal(h("x-media-type-mode"), mode);
  assert.equal(h("x-cache-risk"), cacheRisk);
  assert.ok(Number(h("x-source-bytes")) > 0);
  assert.equal(h("x-extraction-parser"), "builtin-structured");
  assert.ok(h("x-iana-registered") === "false" || h("x-iana-registered") === "true");
}

test("GET / serves the studio with the exact CSP and no-cache", async () => {
  const { res, text, h } = await get("https://studio.test/");
  assert.equal(res.status, 200);
  assert.match(text, /studio/);
  assert.equal(h("content-security-policy"), STUDIO_CSP);
  assert.equal(h("cache-control"), "no-cache");
  assert.equal(h("x-frame-options"), null);
  assert.equal(
    STUDIO_CSP,
    "default-src 'self'; script-src 'self' https://llmchannel.dev; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; frame-src 'self' https://llmchannel.dev; connect-src 'self' http://localhost:11434 http://127.0.0.1:11434; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self' https://aifoc.us https://*.aifoc.us http://localhost:* http://127.0.0.1:*"
  );
  const embed = await get("https://studio.test/?embed=1");
  assert.equal(embed.res.status, 200);
});

test("/app and /app/ serve PageMorph with 200, the strict CSP, and no-cache (never a redirect)", async () => {
  for (const path of ["/app", "/app/", "/app/index.html"]) {
    const { res, text, h } = await get(`https://studio.test${path}`);
    assert.equal(res.status, 200, path);
    assert.match(text, /PageMorph/, path);
    assert.equal(h("content-security-policy"), STUDIO_CSP, path);
    assert.equal(h("cache-control"), "no-cache", path);
    assert.equal(h("content-type"), "text/html; charset=utf-8", path);
  }
  const js = await get("https://studio.test/app/pagemorph.js");
  assert.equal(js.res.status, 200);
  assert.equal(js.h("cache-control"), "no-cache");
});

test("Accept: comic/manga returns a manga panel script", async () => {
  const { res, text, h } = await get(PAGE, "comic/manga");
  assert.equal(res.status, 200);
  assertProtocolHeaders(h, { mediaType: "comic/manga", mode: "faux-builtin", cacheRisk: "bounded-6-types" });
  assert.equal(h("x-iana-registered"), "false");
  assert.equal(h("x-iana-top-level"), "unregistered (comic)");
  const body = JSON.parse(text);
  assert.equal(body.kind, "comic");
  assert.equal(body.reading, "rtl");
  assert.equal(body.panels.length, 6);
  assert.ok(body.panels.every((p) => p.sceneType && p.layoutSpan && Array.isArray(p.dialogue) && p.visualCue));
  assert.equal(body.generator, "edge-deterministic");
});

test("Accept: comic/manga; reading=ltr; panels=6 applies parameters and reports ignored ones", async () => {
  const { text, h } = await get(PAGE, "comic/manga; reading=ltr; panels=6; colour=sepia");
  assert.equal(h("content-type"), "comic/manga; reading=ltr; panels=6");
  assert.equal(h("x-accept-params-applied"), "reading=ltr; panels=6");
  assert.equal(h("x-accept-params-ignored"), "colour=sepia");
  assert.equal(h("content-location"), "/pages/hyper-content-negotiation?type=comic%2Fmanga%3B+reading%3Dltr%3B+panels%3D6");
  const body = JSON.parse(text);
  assert.equal(body.reading, "ltr");
  assert.equal(body.panels.length, 6);
  const four = JSON.parse((await get(PAGE, "comic/manga; panels=4")).text);
  assert.equal(four.panels.length, 4);
});

test("Accept: deck/slides returns a slide deck", async () => {
  const { res, text, h } = await get(PAGE, "deck/slides");
  assert.equal(res.status, 200);
  assertProtocolHeaders(h, { mediaType: "deck/slides", mode: "faux-builtin", cacheRisk: "bounded-6-types" });
  const body = JSON.parse(text);
  assert.equal(body.slides[0].type, "cover");
  assert.equal(body.slides[1].type, "thesis");
  assert.ok(body.slides.some((s) => s.type === "quote"));
  assert.equal(body.slides.at(-1).type, "takeaways");
  assert.ok(body.slides.every((s) => typeof s.notes === "string" && s.notes.length > 0));
});

test("Accept: audio/podcast returns alternating two-host turns with chapters", async () => {
  const { res, text, h } = await get(PAGE, "audio/podcast");
  assert.equal(res.status, 200);
  assertProtocolHeaders(h, { mediaType: "audio/podcast", mode: "faux-builtin", cacheRisk: "bounded-6-types" });
  assert.equal(h("x-iana-top-level"), "registered (audio)");
  const body = JSON.parse(text);
  assert.deepEqual(body.hosts.map((x) => x.name), ["Host A", "Host B"]);
  assert.ok(body.turns.length > 6);
  assert.ok(body.turns.every((t) => /^\d\d:\d\d$/.test(t.timestamp)));
  assert.ok(body.turns.some((t) => t.speaker === "Host A") && body.turns.some((t) => t.speaker === "Host B"));
  assert.ok(body.chapters.length >= 3);
  const three = JSON.parse((await get(PAGE, "audio/podcast; hosts=3")).text);
  assert.equal(three.hosts.length, 3);
  const plain = await get(PAGE, "text/x-podcast-script");
  assert.equal(plain.h("content-type"), "text/x-podcast-script; charset=utf-8");
  assert.match(plain.text, /HOST A:/);
});

test("Accept: study/flashcards returns cards with hints and anchors", async () => {
  const { text, h } = await get(PAGE, "study/flashcards");
  assertProtocolHeaders(h, { mediaType: "study/flashcards", mode: "faux-builtin", cacheRisk: "bounded-6-types" });
  const body = JSON.parse(text);
  assert.ok(body.cards.length >= 3);
  assert.ok(body.cards.every((c) => c.front && c.back && c.hint && c.anchor.startsWith("#")));
});

test("Accept: visual/zine returns an 8-page zine with ink layers", async () => {
  const { text, h } = await get(PAGE, "visual/zine");
  assertProtocolHeaders(h, { mediaType: "visual/zine", mode: "faux-builtin", cacheRisk: "bounded-6-types" });
  const body = JSON.parse(text);
  assert.equal(body.pages.length, 8);
  assert.deepEqual(body.inks.map((i) => i.name), ["cobalt", "coral"]);
  assert.deepEqual(body.imposition.grid, [[5, 4, 3, 2], [6, 7, 8, 1]]);
  assert.ok(body.pages.every((p) => p.inkLayer && p.halftone));
});

test("Accept: code/spec-tree returns entities, edges, coordinates, and assertions", async () => {
  const { text, h } = await get(PAGE, "code/spec-tree");
  assertProtocolHeaders(h, { mediaType: "code/spec-tree", mode: "faux-builtin", cacheRisk: "bounded-6-types" });
  const body = JSON.parse(text);
  assert.ok(body.entities.length > 3);
  assert.ok(body.entities.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
  const ids = new Set(body.entities.map((e) => e.id));
  assert.ok(body.edges.every((e) => ids.has(e.from) && ids.has(e.to)));
  assert.ok(body.assertions.length >= 4);
  assert.ok(body.assertions.every((a) => /^(MUST|SHOULD|MUST NOT)$/.test(a.level)));
});

test("custom theater/stage-play is synthesized with unbounded cache risk", async () => {
  const { res, text, h } = await get(PAGE, "theater/stage-play");
  assert.equal(res.status, 200);
  assert.equal(h("content-type"), "theater/stage-play");
  assert.equal(h("x-media-type-mode"), "custom-synthesized");
  assert.equal(h("x-cache-risk"), "unbounded-custom-cardinality");
  assert.equal(h("x-iana-registered"), "false");
  assert.equal(h("x-shape-heuristic"), "stage-play");
  assert.equal(h("vary"), "Accept");
  const body = JSON.parse(text);
  assert.equal(body.mode, "custom-synthesized");
  assert.ok(body.blocks.length > 3);
  assert.match(body.aiPromptTemplate, /theater\/stage-play/);
});

test("?strict=1 with a custom type returns 406 with Link alternates", async () => {
  const { res, text, h } = await get(`${PAGE}?strict=1`, "theater/stage-play");
  assert.equal(res.status, 406);
  assert.equal(h("vary"), "Accept");
  assert.match(h("link"), /type="deck\/slides"/);
  assert.equal(h("x-media-type-mode"), "not-acceptable");
  const body = JSON.parse(text);
  assert.equal(body.code, "NOT_ACCEPTABLE");
  assert.ok(body.available.includes("comic/manga"));
  const ok = await get(`${PAGE}?strict=1`, "comic/manga");
  assert.equal(ok.res.status, 200);
  const malformed = await get(`${PAGE}?strict=1`, "comic manga");
  assert.equal(malformed.res.status, 406);
  assert.equal(malformed.h("x-syntax-valid-rfc9110"), "false");
});

test("?export=svg returns image/svg+xml", async () => {
  const { res, text, h } = await get(`${PAGE}?export=svg`, "comic/manga; reading=ltr");
  assert.equal(res.status, 200);
  assert.equal(h("content-type"), "image/svg+xml; charset=utf-8");
  assert.equal(h("x-iana-registered"), "true");
  assert.equal(h("vary"), "Accept");
  assert.match(h("content-location"), /export=svg/);
  assert.match(text, /<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(text, /read left-to-right/);
  const dl = await get(`${PAGE}?export=svg&download=1`, "comic/manga");
  assert.match(dl.h("content-disposition"), /attachment; filename="hyper-content-negotiation-manga.svg"/);
});

test("default and browser Accept values get text/html with alternate links", async () => {
  const { res, text, h } = await get(PAGE, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
  assert.equal(res.status, 200);
  assert.equal(h("content-type"), "text/html; charset=utf-8");
  assert.match(text, /<link rel="alternate" type="comic\/manga"/);
  assert.equal(/<script/i.test(text), false);
  const json = await get(PAGE, "application/json");
  assert.equal(JSON.parse(json.text).document.slug, "hyper-content-negotiation");
});

test("all three built-in pages compile every faux type", async () => {
  for (const slug of ["hyper-content-negotiation", "browser-delivered-vms", "zero-trust-agent-boundary"]) {
    for (const accept of ["comic/manga", "deck/slides", "audio/podcast", "study/flashcards", "visual/zine", "code/spec-tree", "recipe/steps", "cli/man-page"]) {
      const { res } = await get(`https://studio.test/pages/${slug}`, accept);
      assert.equal(res.status, 200, `${slug} ${accept}`);
    }
  }
  const missing = await get("https://studio.test/pages/nope", "comic/manga");
  assert.equal(missing.res.status, 404);
  const index = JSON.parse((await get("https://studio.test/pages")).text);
  assert.equal(index.pages.length, 3);
});

test("/transform SSRF guard blocks private targets and redirect hops before fetching", async () => {
  let calls = 0;
  const neverFetch = async () => {
    calls += 1;
    throw new Error("should not fetch");
  };
  for (const target of ["http://example.com/", "https://169.254.169.254/latest/meta-data/", "https://127.0.0.1/", "https://localhost/", "https://[::1]/"]) {
    const { res, text } = await get(`https://studio.test/transform?url=${encodeURIComponent(target)}`, "comic/manga", neverFetch);
    assert.equal(res.status, 400, target);
    assert.equal(JSON.parse(text).code, "SSRF_BLOCKED");
  }
  assert.equal(calls, 0);

  const redirectToMetadata = async () => new Response(null, { status: 302, headers: { Location: "https://169.254.169.254/latest/" } });
  const hop = await get(`https://studio.test/transform?url=${encodeURIComponent("https://example.com/a")}`, "comic/manga", redirectToMetadata);
  assert.equal(hop.res.status, 400);
  assert.match(JSON.parse(hop.text).error, /Redirect blocked by SSRF guard/);
});

test("/transform compiles a remote page and caps the body at 512 KiB", async () => {
  const article = `<html><head><title>Remote</title></head><body><article><h1>Remote post</h1><p>A canonical URL can serve many representations, but caches need Vary to keep them apart.</p><h2>Part one</h2><p>Servers mostly ignore Accept for documents. Instead of new URLs, negotiate on one.</p><h2>Part two</h2><p>Should clients ask for modes? That remains open.</p></article></body></html>`;
  const fetcher = async () => new Response(article, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  const { res, text, h } = await get(`https://studio.test/transform?url=${encodeURIComponent("https://example.com/post")}`, "comic/manga; panels=5", fetcher);
  assert.equal(res.status, 200);
  assert.equal(h("x-extraction-parser"), "regex-fallback");
  assert.equal(h("x-source-url"), "https://example.com/post");
  assert.match(h("content-location"), /^\/transform\?url=https%3A%2F%2Fexample.com%2Fpost&type=comic/);
  const body = JSON.parse(text);
  assert.equal(body.title, "Remote post");
  assert.equal(body.panels.length, 5);

  const huge = "<html><body><article><h1>Big</h1>" + "<p>padding paragraph that is long enough to keep around.</p>".repeat(20000) + "</article></body></html>";
  const big = await get(`https://studio.test/transform?url=${encodeURIComponent("https://example.com/big")}`, "deck/slides", async () => new Response(huge, { headers: { "Content-Type": "text/html" } }));
  assert.equal(big.res.status, 200);
  assert.equal(big.h("x-source-truncated"), "true");
  assert.equal(Number(big.h("x-source-bytes")), 512 * 1024);

  const pdf = await get(`https://studio.test/transform?url=${encodeURIComponent("https://example.com/f.pdf")}`, "deck/slides", async () => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } }));
  assert.equal(pdf.res.status, 415);
});

test("/api/negotiate explains a parameterized Accept header", async () => {
  const { text } = await get(`https://studio.test/api/negotiate?accept=${encodeURIComponent("comic/manga; reading=ltr; tone=noir;q=0.9, deck/slides;q=0.2")}`);
  const body = JSON.parse(text);
  assert.equal(body.result.kind, "comic");
  assert.deepEqual(body.result.params, { reading: "ltr", tone: "noir" });
  assert.equal(body.ranges.length, 2);
});
