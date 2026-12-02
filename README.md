# malleable accept studio

One canonical URL, many representations, selected only by the HTTP `Accept` header.

**Live:** https://malleable-accept-studio.kinlan-test.workers.dev

```sh
curl -i https://malleable-accept-studio.kinlan-test.workers.dev/pages/hyper-content-negotiation \
  -H 'Accept: comic/manga; reading=ltr; panels=6; tone=noir'
```

An edge Worker parses a page once and compiles it into one of six experimental, unregistered media types, plus an open handler for any other well-formed `type/subtype`:

| Accept | Alias | Output |
| --- | --- | --- |
| `comic/manga` | `application/vnd.aifocus.comic+json` | 4-6 panel manga script (`panels[]` with `sceneType`, `layoutSpan`, `caption`, `dialogue[]`, `sfx`, `visualCue`, `readingOrder`). `?export=svg` returns `image/svg+xml`. Params: `reading=rtl\|ltr`, `panels=4-6`, `tone=shonen\|shojo\|seinen\|noir` |
| `deck/slides` | `application/x-slide-deck` | Cover, thesis, numbered visual slides, pull quote, takeaways, speaker notes. Params: `slides`, `ratio` |
| `audio/podcast` | `text/x-podcast-script` | Host A / Host B turns with chapters, timestamps, emphasis. Params: `hosts=1-3`, `pace` |
| `study/flashcards` | `application/x-flashcards` | Q&A cards with hints and section anchors. Param: `cards` |
| `visual/zine` | `application/x-risograph-zine` | 8-page single-sheet zine with imposition grid and two ink layers. Param: `inks` |
| `code/spec-tree` | `application/x-architecture-blueprint` | Entities, edges, node coordinates, RFC-style assertions. Param: `depth` |
| any other `type/subtype` | | `X-Media-Type-Mode: custom-synthesized` adaptive blocks + AI prompt template; `406` with `?strict=1` |

`text/html`, `*/*`, and browser default `Accept` values get a semantic HTML article with `<link rel="alternate">` entries for every type.

## Routes

- `GET /` – the studio: editable `Accept:` workbench, wire inspector, IANA/RFC 9110 reality matrix (`?embed=1` for iframe height bridging)
- `GET /app` – **PageMorph**, the consumer front end: paste a URL or pick an essay, tap Manga / Slide Deck / 2-Host Podcast / Flashcards / Riso Zine
- `GET /pages/:slug` – `hyper-content-negotiation`, `browser-delivered-vms`, `zero-trust-agent-boundary`
- `GET /transform?url=https://…` – live HTTPS proxy with streaming `HTMLRewriter` extraction (HTTPS only, private/loopback/metadata addresses blocked on every redirect hop, 512 KiB cap, 5 s timeout)
- `GET /api/negotiate?accept=…` – shows how an `Accept` value parses and which representation wins
- `GET /api/types` – the registry

Query overrides: `?type=<media type>` (used by `Content-Location` and `Link`), `?strict=1`, `?export=svg`, `&download=1`.

## Response headers

`Content-Type` echoes the negotiated type with the parameters that were applied. Every representation also carries `Vary: Accept`, `Content-Location`, `Link` alternates, `X-IANA-Registered`, `X-IANA-Top-Level`, `X-Syntax-Valid-RFC9110`, `X-Cache-Risk` (`bounded-6-types` or `unbounded-custom-cardinality`), `X-Source-Bytes`, `X-Extraction-Parser`, `X-Accept-Params-Applied`, and `X-Accept-Params-Ignored`.

## Layout

- `src/negotiate.ts` – RFC 9110 `Accept` parsing (quoted params, q-values, token grammar), registry, SSRF guard
- `src/docs.ts` – built-in pages and `HTMLRewriter` / fallback extraction
- `src/transforms.ts` – deterministic compilers and SVG serialization
- `src/worker.ts` – routing and headers
- `public/comic-art.js` – DOM-free panel scene graph shared by the browser renderer and `?export=svg`
- `public/app.js`, `public/renderers.js` – studio UI, built with `createElement` / `createElementNS` only
- `public/app/` – PageMorph (`index.html`, `pagemorph.js`, `pagemorph.css`)
- `public/lib/` – modules shared by both pages: `dom.js`, `comic-view.js`, `comic.css`, `live-ai.js`
- Optional live AI rewrite in the browser via Port Authority (`https://llmchannel.dev/router.js`), Chrome's `LanguageModel`, or local Ollama

## Develop

```sh
npm install
npm run check   # tsc, node --test, wrangler deploy --dry-run
npx wrangler dev
```
