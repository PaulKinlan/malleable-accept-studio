// Shared browser-side live AI rewrite: Port Authority AI Router, Chrome LanguageModel, local Ollama.
// Nothing here talks to the Worker except the optional application/json source fetch done by callers.

import { isFramed } from "/lib/dom.js";

const REWRITE_KEYS = {
  comic: ["caption", "text", "sfx"],
  deck: ["title", "body", "notes"],
  podcast: ["text"],
  flashcards: ["front", "back", "hint"],
  zine: ["headline", "body"],
  "spec-tree": ["text"],
};

const SKIP_ROOTS = new Set(["source", "params", "cast", "inks", "paper", "imposition", "entities", "edges", "chapters", "hosts", "canvas", "mediaType", "kind", "generator", "exportSvg"]);

/** Collects rewritable text leaves as { path, text }. */
export function collectFields(payload, max = 48) {
  const keys = new Set(REWRITE_KEYS[payload.kind] || []);
  const out = [];
  const walk = (val, path, key) => {
    if (out.length >= max) return;
    if (typeof val === "string") {
      if (keys.has(key) && val.trim().length > 1) out.push({ path: path.join("."), text: val.slice(0, 320) });
      return;
    }
    if (Array.isArray(val)) {
      val.forEach((v, i) => walk(v, [...path, String(i)], key));
      return;
    }
    if (val && typeof val === "object") {
      for (const [k, v] of Object.entries(val)) {
        if (path.length === 0 && SKIP_ROOTS.has(k)) continue;
        walk(v, [...path, k], k);
      }
    }
  };
  walk(payload, [], "");
  return out;
}

export function setPath(obj, path, value) {
  const parts = path.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null) return false;
    cur = cur[parts[i]];
  }
  const last = parts[parts.length - 1];
  if (cur == null || typeof cur[last] !== "string") return false;
  cur[last] = value;
  return true;
}

export function styleHint(p) {
  const params = p.params?.applied || {};
  switch (p.kind) {
    case "comic":
      return `Punchy manga lettering in a ${params.tone || p.tone} tone. Captions are narrator boxes, dialogue lines are short speech bubbles (under 110 characters), sfx are onomatopoeia (romaji, optional katakana).`;
    case "deck":
      return "Concise slide copy: short titles, bullet fragments, speaker notes in full sentences.";
    case "podcast":
      return "Natural spoken conversation between hosts, with contractions and quick back-and-forth.";
    case "flashcards":
      return "Clear study questions and precise answers; hints must not reveal the answer.";
    case "zine":
      return "Punk zine voice: bold headlines, compact body copy.";
    case "spec-tree":
      return "RFC 2119 style testable assertions.";
    default:
      return "Match the media type.";
  }
}

export function excerpt(doc) {
  if (!doc) return "";
  const parts = [`TITLE: ${doc.title}`, `SUMMARY: ${doc.summary}`];
  for (const s of doc.sections || []) {
    parts.push(`## ${s.heading}\n${(s.paragraphs || []).join(" ")}${s.quotes?.length ? `\nQUOTE: ${s.quotes.join(" | ")}` : ""}${s.list?.length ? `\nLIST: ${s.list.join("; ")}` : ""}`);
  }
  return parts.join("\n").slice(0, 3500);
}

export function parseJsonLoose(text) {
  const cleaned = String(text).replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Model output contained no JSON object.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** @returns {Promise<{ available: boolean, label: string }>} */
export async function detectChromeAi() {
  const lm = globalThis.LanguageModel;
  if (!lm || typeof lm.create !== "function") return { available: false, label: "not available in this browser" };
  try {
    const avail = typeof lm.availability === "function" ? await lm.availability() : "available";
    return { available: avail !== "unavailable", label: String(avail) };
  } catch {
    return { available: true, label: "detected" };
  }
}

let portAuthority = null;

export function portAuthorityState() {
  return portAuthority;
}

/** Loads https://llmchannel.dev/router.js and asks the user to choose a model. */
export async function connectPortAuthority() {
  if (isFramed()) throw new Error("Port Authority refuses nested iframes. Open this page in its own tab, or choose Chrome built-in AI or Ollama.");
  const mod = await import("https://llmchannel.dev/router.js");
  if (!portAuthority) portAuthority = await mod.connect();
  if (!portAuthority.ready) await portAuthority.choose();
  if (!portAuthority.ready) throw new Error("Port Authority connection cancelled.");
  const m = portAuthority.model;
  return `Port Authority (${m?.name || m?.id || "model"})`;
}

/**
 * @param {{ role: string, content: string }[]} messages
 * @param {{ provider: string, ollamaUrl?: string, ollamaModel?: string }} cfg
 * @returns {Promise<{ text: string, label: string }>}
 */
export async function complete(messages, cfg) {
  if (cfg.provider === "port-authority") {
    if (!portAuthority?.ready) await connectPortAuthority();
    const res = await portAuthority.chat.completions.create({ messages, temperature: 0.7, max_tokens: 2200 });
    return { text: res?.choices?.[0]?.message?.content || "", label: `Port Authority (${portAuthority.model?.name || portAuthority.model?.id || "model"})` };
  }
  if (cfg.provider === "chrome-ai") {
    const lm = globalThis.LanguageModel;
    if (!lm || typeof lm.create !== "function") throw new Error("Chrome built-in AI (LanguageModel) is not available in this browser.");
    const system = messages.find((m) => m.role === "system")?.content || "";
    const user = messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n\n");
    const session = await lm.create(system ? { initialPrompts: [{ role: "system", content: system }] } : {});
    try {
      const text = await session.prompt(user);
      return { text: String(text ?? ""), label: "Chrome built-in LanguageModel" };
    } finally {
      session.destroy?.();
    }
  }
  const base = (cfg.ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
  const model = (cfg.ollamaModel || "qwen2.5:7b").trim();
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) throw new Error("Ollama URL must be http://localhost:<port> or http://127.0.0.1:<port> (CSP connect-src).");
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, temperature: 0.7, stream: false }),
  });
  if (!res.ok) throw new Error(`Ollama responded ${res.status}. Start it with OLLAMA_ORIGINS=${location.origin} ollama serve.`);
  const json = await res.json();
  return { text: json?.choices?.[0]?.message?.content || "", label: `Ollama (${model})` };
}

/**
 * Rewrites an edge payload with the chosen provider.
 * @param {any} payload edge-deterministic payload
 * @param {any} sourceDoc application/json document (for grounding), may be null
 * @param {{ provider: string, ollamaUrl?: string, ollamaModel?: string }} cfg
 * @param {(msg: string) => void} [onStatus]
 * @returns {Promise<{ payload: any, label: string, changed: number, total: number, ms: number }>}
 */
export async function rewritePayload(payload, sourceDoc, cfg, onStatus = () => {}) {
  const t0 = performance.now();
  const source = excerpt(sourceDoc);
  const next = structuredClone(payload);
  let changed = 0;
  let total = 0;
  let label = "";
  if (payload.kind === "custom") {
    onStatus("Asking the model for a full custom representation\u2026");
    const out = await complete(
      [
        { role: "system", content: "You produce structured document representations as strict JSON. Output JSON only, no prose." },
        { role: "user", content: `${payload.aiPromptTemplate}\n\nSOURCE EXCERPT:\n${source}` },
      ],
      cfg
    );
    label = out.label;
    const json = parseJsonLoose(out.text);
    if (!Array.isArray(json.blocks) || !json.blocks.length) throw new Error("Model JSON had no blocks array.");
    next.blocks = json.blocks.slice(0, 40).map((b) => ({
      kind: String(b?.kind || "section"),
      label: String(b?.label || ""),
      text: b?.text === undefined ? undefined : String(b.text),
      items: Array.isArray(b?.items) ? b.items.map(String) : undefined,
      lines: Array.isArray(b?.lines) ? b.lines.map((l) => ({ speaker: String(l?.speaker || ""), text: String(l?.text || "") })) : undefined,
    }));
    total = payload.blocks.length;
    changed = next.blocks.length;
  } else {
    const fields = collectFields(payload);
    total = fields.length;
    onStatus(`Asking the model to rewrite ${fields.length} text fields\u2026`);
    const out = await complete(
      [
        { role: "system", content: "You rewrite text fields of a structured document representation. Output strict JSON only." },
        {
          role: "user",
          content: [
            `Media type: ${payload.mediaType}. Style: ${styleHint(payload)}`,
            "Rewrite each field for this representation. Use only facts from the source excerpt. Keep each rewrite within 40% of the original length. Keep speaker names unchanged.",
            'Return {"rewrites":[{"path":"<same path>","text":"<new text>"}]} covering every path.',
            `SOURCE EXCERPT:\n${source}`,
            `FIELDS:\n${JSON.stringify(fields)}`,
          ].join("\n\n"),
        },
      ],
      cfg
    );
    label = out.label;
    const json = parseJsonLoose(out.text);
    const known = new Set(fields.map((f) => f.path));
    for (const rw of Array.isArray(json.rewrites) ? json.rewrites : []) {
      if (!rw || typeof rw.path !== "string" || typeof rw.text !== "string" || !known.has(rw.path)) continue;
      if (setPath(next, rw.path, rw.text.slice(0, 400))) changed += 1;
    }
    if (!changed) throw new Error("Model output did not match any field paths.");
  }
  next.generator = `browser-live-ai: ${label}`;
  return { payload: next, label, changed, total, ms: Math.round(performance.now() - t0) };
}
