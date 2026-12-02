import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BANNED_WORDS = new RegExp("\\b(" + ["thinks", "believes", "knows", "understands", "wants", "learns", "remembers"].join("|") + ")\\b", "i");

function files(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(rel, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(rel);
  }
  return out;
}

const publicFiles = files("public", [".js", ".html", ".css"]);
const sourceFiles = [...files("src", [".ts"]), ...publicFiles, "README.md"].filter((f) => fs.existsSync(path.join(root, f)));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("public assets avoid unsafe DOM sinks and dynamic code", () => {
  const sinks = [/\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new\s+Function\s*\(/, /setAttribute\(\s*["']style["']/];
  for (const f of publicFiles.filter((x) => x.endsWith(".js"))) {
    const src = read(f);
    for (const re of sinks) assert.equal(re.test(src), false, `${f} matches ${re}`);
  }
});

test("index.html has no inline scripts, inline styles, or inline handlers", () => {
  const html = read("public/index.html");
  const scripts = html.match(/<script\b[^>]*>/gi) || [];
  assert.ok(scripts.length >= 1);
  for (const tag of scripts) assert.match(tag, /\ssrc="\/[a-z-]+\.js"/, `inline script: ${tag}`);
  assert.equal(/<script\b[^>]*>[^<]+<\/script>/i.test(html), false);
  assert.equal(/\sstyle\s*=/i.test(html), false, "inline style attribute");
  assert.equal(/<style\b/i.test(html), false, "inline <style>");
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, "inline on* handler");
});

test("index.html includes the wire inspector, reality matrix in .table-wrap, strict toggle, blueprint, and glossary links", () => {
  const html = read("public/index.html");
  assert.match(html, /HTTP wire inspector/);
  assert.match(html, /IANA &amp; RFC 9110 reality matrix/);
  assert.match(html, /<div class="table-wrap">\s*<table class="matrix">/);
  assert.match(html, /id="strict-toggle"/);
  assert.match(html, /How this is set up/);
  const glossary = html.slice(html.indexOf('class="glossary-panel"'));
  const links = glossary.match(/<a href="https:\/\/[^"]+" target="_blank" rel="noopener noreferrer">/g) || [];
  assert.ok(links.length >= 6, `glossary has ${links.length} external links`);
  const allExternal = html.match(/<a href="https:\/\/[^"]+"[^>]*>/g) || [];
  for (const a of allExternal) assert.match(a, /target="_blank" rel="noopener noreferrer"/, a);
});

test("CSS avoids aggressive word breaking and keeps th nowrap", () => {
  for (const f of publicFiles.filter((x) => x.endsWith(".css"))) {
    const css = read(f);
    assert.equal(/overflow-wrap:\s*anywhere/.test(css), false, f);
    assert.equal(/word-break:\s*break-all/.test(css), false, f);
  }
  assert.match(read("public/styles.css"), /\.matrix th \{[^}]*white-space: nowrap/);
  assert.match(read("public/styles.css"), /prefers-color-scheme: dark/);
});

test("copy avoids anthropomorphic terms", () => {
  for (const f of sourceFiles) {
    const m = read(f).match(BANNED_WORDS);
    assert.equal(m, null, `${f} contains "${m && m[0]}"`);
  }
});

test("app.js implements embed height bridge, live AI providers, and comic renderer", () => {
  const app = read("public/app.js");
  assert.match(app, /aifocus:lab-height/);
  assert.match(app, /https:\/\/llmchannel\.dev\/router\.js/);
  assert.match(app, /LanguageModel/);
  assert.match(app, /localhost:11434/);
  assert.match(app, /export=svg/);
  assert.match(app, /createElementNS/);
  assert.match(app, /"comic\/manga"/);
});

test("wrangler.jsonc runs the worker first for studio and representation routes", () => {
  const cfg = read("wrangler.jsonc");
  assert.match(cfg, /"name": "malleable-accept-studio"/);
  assert.match(cfg, /"workers_dev": true/);
  assert.match(cfg, /"run_worker_first": \["\/", "\/index.html", "\/styles.css", "\/app.js", "\/pages", "\/pages\/\*", "\/transform", "\/api\/\*"\]/);
  assert.match(read("public/_headers"), /Cache-Control: no-cache/);
  assert.equal((read("package-lock.json").match(/airlock-proxy/g) || []).length, 0);
});
