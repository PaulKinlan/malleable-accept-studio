/**
 * Malleable Accept Studio: browser renderers for faux media type payloads.
 *
 * Each export takes a JSON payload produced by the edge Worker (see src/transforms.ts)
 * and returns one root HTMLElement. DOM is built with createElement / createElementNS /
 * textContent / append only. Every listener is bound to elements inside the returned
 * root, so discarding the root discards its listeners. The podcast renderer is the one
 * exception that touches a browser-wide object (speechSynthesis); it cancels its own
 * speech when its root is detached from the document.
 *
 * ctx = { requestAi(): void, announce(text: string): void }
 */

const SVG_NS = "http://www.w3.org/2000/svg";
let uid = 0;

// ---------------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------------

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs, cls) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (cls) node.setAttribute("class", cls);
  return node;
}

function btn(label, cls, onClick, attrs) {
  const b = el("button", cls ? `r-btn ${cls}` : "r-btn", label);
  b.type = "button";
  if (attrs) for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, String(v));
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

function str(v, fallback = "") {
  if (typeof v === "string") return v;
  if (v === undefined || v === null) return fallback;
  return String(v);
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function slug(v) {
  return str(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
}

function safeCtx(ctx) {
  return {
    requestAi: typeof ctx?.requestAi === "function" ? () => ctx.requestAi() : () => {},
    announce: typeof ctx?.announce === "function" ? (t) => ctx.announce(t) : () => {},
  };
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function makeRoot(kind, payload, label) {
  const root = el("section", `r-root r-${kind}`);
  root.setAttribute("aria-label", label);
  root.dataset.mediaType = str(payload?.mediaType);
  return root;
}

function header(payload, kicker, extra) {
  const head = el("header", "r-head");
  const left = el("div", "r-head-text");
  left.append(el("p", "r-kicker", kicker), el("h2", "r-title", str(payload?.title, "Untitled")));
  head.append(left);
  if (extra) head.append(extra);
  return head;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Append text to parent, wrapping each case-insensitive match of words in <mark>. */
function appendMarked(parent, text, words) {
  const list = arr(words).map((w) => str(w).trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) {
    parent.append(text);
    return;
  }
  const re = new RegExp(`(${list.map(escapeRe).join("|")})`, "gi");
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    parent.append(el("mark", "r-mark", m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isTypingTarget(t) {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

// ---------------------------------------------------------------------------
// deck/slides
// ---------------------------------------------------------------------------

const DECK_LABELS = { cover: "Cover", thesis: "Thesis", visual: "Section", quote: "Quote", takeaways: "Takeaways" };

function deckVisual(visual) {
  const kind = str(visual?.kind);
  const items = arr(visual?.items).map((i) => str(i));
  const fig = el("figure", `r-visual r-visual-${slug(kind)}`);
  if (kind === "flow") {
    const ol = el("ol", "r-flow");
    items.forEach((item, i) => {
      const li = el("li", "r-flow-step");
      li.append(el("span", "r-flow-num", String(i + 1)), el("span", "r-flow-text", item));
      ol.append(li);
    });
    fig.append(ol);
    fig.setAttribute("aria-label", "Process flow");
  } else if (kind === "code") {
    const term = el("div", "r-term");
    const bar = el("div", "r-term-bar");
    bar.setAttribute("aria-hidden", "true");
    bar.append(el("span", "r-term-dot"), el("span", "r-term-dot"), el("span", "r-term-dot"));
    const pre = el("pre", "r-term-body");
    const code = el("code");
    items.forEach((line, i) => {
      const ln = el("span", "r-term-line");
      ln.append(el("span", "r-term-gutter", String(i + 1)), line || " ");
      code.append(ln);
      if (i < items.length - 1) code.append("\n");
    });
    pre.append(code);
    term.append(bar, pre);
    fig.append(term);
    fig.setAttribute("aria-label", "Code excerpt");
  } else if (kind === "contrast") {
    const wrap = el("div", "r-contrast");
    const a = el("div", "r-contrast-side r-contrast-a");
    a.append(el("span", "r-contrast-tag", "A"), el("p", null, items[0] ?? ""));
    const vs = el("span", "r-contrast-vs", "vs");
    vs.setAttribute("aria-hidden", "true");
    const b = el("div", "r-contrast-side r-contrast-b");
    b.append(el("span", "r-contrast-tag", "B"), el("p", null, items[1] ?? ""));
    wrap.append(a, vs, b);
    fig.append(wrap);
    fig.setAttribute("aria-label", "Contrast");
  } else {
    const uniq = [...new Set(items.filter(Boolean))].slice(0, 5);
    const list = el("ul", "r-bars");
    uniq.forEach((item, i) => {
      const li = el("li", "r-bar");
      const pct = Math.round(100 - i * (60 / Math.max(1, uniq.length - 1 || 1)));
      li.style.setProperty("--bar", `${pct}%`);
      li.style.setProperty("--delay", `${i * 90}ms`);
      const track = el("span", "r-bar-track");
      track.append(el("span", "r-bar-fill"));
      li.append(el("span", "r-bar-label", item), track);
      list.append(li);
    });
    fig.append(list, el("figcaption", "r-visual-cap", "Top keywords in this section, by rank"));
  }
  return fig;
}

function deckSlide(slide, index, total, payload) {
  const type = DECK_LABELS[slide?.type] ? slide.type : "visual";
  const title = str(slide?.title);
  const body = arr(slide?.body).map((b) => str(b)).filter(Boolean);
  const art = el("article", `r-slide r-slide-${type}`);
  art.setAttribute("aria-roledescription", "slide");
  art.setAttribute("aria-label", `${index + 1} of ${total}: ${title}`);
  art.hidden = index !== 0;
  const inner = el("div", "r-slide-inner");

  if (type === "cover") {
    const deco = el("div", "r-cover-deco");
    deco.setAttribute("aria-hidden", "true");
    deco.append(el("span", "r-cover-orb r-orb-1"), el("span", "r-cover-orb r-orb-2"), el("span", "r-cover-grid"));
    inner.append(deco, el("p", "r-slide-kicker", str(payload?.mediaType, "deck/slides")), el("h3", "r-slide-title", title));
    if (body[0]) inner.append(el("p", "r-slide-lede", body[0]));
    if (body[1]) inner.append(el("p", "r-slide-byline", body[1]));
  } else if (type === "thesis") {
    inner.append(el("p", "r-slide-kicker", title));
    const stmt = el("p", "r-thesis-text", body[0] ?? title);
    inner.append(stmt);
  } else if (type === "quote") {
    const mark = el("span", "r-quote-mark", "\u201c");
    mark.setAttribute("aria-hidden", "true");
    const bq = el("blockquote", "r-quote-text", body[0] ?? "");
    inner.append(mark, bq, el("p", "r-quote-cite", `\u2014 ${str(payload?.source?.title, str(payload?.title))}`));
  } else if (type === "takeaways") {
    inner.append(el("h3", "r-slide-title", title));
    const ol = el("ol", "r-takeaways");
    body.forEach((b, i) => {
      const li = el("li", "r-takeaway");
      li.append(el("span", "r-takeaway-num", String(i + 1).padStart(2, "0")), el("span", "r-takeaway-text", b));
      ol.append(li);
    });
    inner.append(ol);
  } else {
    inner.append(el("h3", "r-slide-title", title));
    const grid = el("div", "r-slide-grid");
    const ul = el("ul", "r-slide-bullets");
    body.forEach((b) => ul.append(el("li", null, b)));
    grid.append(ul);
    if (slide?.visual) grid.append(deckVisual(slide.visual));
    else grid.classList.add("r-slide-grid-solo");
    inner.append(grid);
  }

  const foot = el("footer", "r-slide-foot");
  foot.setAttribute("aria-hidden", "true");
  foot.append(el("span", null, hostOf(payload?.source?.url) || str(payload?.title)), el("span", null, `${index + 1} / ${total}`));
  art.append(inner, foot);
  return art;
}

export function renderDeck(payload, ctx) {
  const c = safeCtx(ctx);
  const slides = arr(payload?.slides);
  const total = slides.length;
  const root = makeRoot("deck", payload, `Slide deck: ${str(payload?.title)}`);
  const ratio = payload?.ratio === "4x3" ? "4x3" : "16x9";

  const stage = el("div", `r-deck-stage r-ratio-${ratio}`);
  stage.tabIndex = 0;
  stage.setAttribute("role", "region");
  stage.setAttribute("aria-roledescription", "slide deck");
  stage.setAttribute("aria-label", `${str(payload?.title)}. Use Left and Right arrow keys to change slides.`);
  const slideEls = slides.map((s, i) => deckSlide(s, i, total, payload));
  if (!total) stage.append(el("p", "r-empty", "This payload has no slides."));
  stage.append(...slideEls);
  const progress = el("div", "r-deck-progress");
  progress.setAttribute("aria-hidden", "true");
  const progressFill = el("span", "r-deck-progress-fill");
  progress.append(progressFill);
  stage.append(progress);

  const counter = el("span", "r-deck-counter");
  counter.setAttribute("aria-live", "polite");
  const prev = btn("\u2190 Prev", "r-deck-prev", () => go(current - 1), { "aria-label": "Previous slide" });
  const next = btn("Next \u2192", "r-deck-next r-btn-primary", () => go(current + 1), { "aria-label": "Next slide" });
  const notesBtn = btn("Speaker notes", "r-deck-notes-btn", () => toggleNotes(), { "aria-expanded": "false" });
  const fsBtn = btn("Fullscreen", "r-deck-fs-btn", () => {
    if (document.fullscreenElement === stage) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
    stage.focus();
  });
  if (!stage.requestFullscreen) fsBtn.hidden = true;

  const dots = el("div", "r-deck-dots");
  dots.setAttribute("role", "group");
  dots.setAttribute("aria-label", "Jump to slide");
  const dotEls = slides.map((s, i) => {
    const d = btn("", `r-deck-dot r-dot-${slug(s?.type)}`, () => go(i), { "aria-label": `Slide ${i + 1}: ${str(s?.title)}` });
    dots.append(d);
    return d;
  });

  const controls = el("div", "r-deck-controls");
  const nav = el("div", "r-deck-nav");
  nav.append(prev, counter, next);
  const tools = el("div", "r-deck-tools");
  tools.append(notesBtn, fsBtn);
  controls.append(nav, dots, tools);

  const notesId = `r-notes-${++uid}`;
  const notes = el("aside", "r-deck-notes");
  notes.id = notesId;
  notes.hidden = true;
  notesBtn.setAttribute("aria-controls", notesId);
  const notesLabel = el("p", "r-deck-notes-label", "Speaker notes");
  const notesText = el("p", "r-deck-notes-text");
  notes.append(notesLabel, notesText);

  let current = 0;
  function go(i, quiet) {
    if (!total) return;
    const n = Math.max(0, Math.min(total - 1, i));
    const dir = n >= current ? "fwd" : "back";
    slideEls.forEach((s, k) => {
      s.hidden = k !== n;
      s.classList.toggle("r-active", k === n);
      s.dataset.dir = dir;
    });
    dotEls.forEach((d, k) => {
      d.classList.toggle("r-current", k === n);
      if (k === n) d.setAttribute("aria-current", "step");
      else d.removeAttribute("aria-current");
    });
    current = n;
    counter.textContent = `${n + 1} / ${total}`;
    progressFill.style.setProperty("--progress", `${((n + 1) / total) * 100}%`);
    prev.disabled = n === 0;
    next.disabled = n === total - 1;
    notesText.textContent = str(slides[n]?.notes, "No notes for this slide.");
    if (!quiet) c.announce(`Slide ${n + 1} of ${total}: ${str(slides[n]?.title)}`);
  }
  function toggleNotes(force) {
    const open = typeof force === "boolean" ? force : notes.hidden;
    notes.hidden = !open;
    notesBtn.setAttribute("aria-expanded", String(open));
    notesBtn.classList.toggle("r-on", open);
  }

  stage.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === "ArrowRight" || k === "PageDown" || k === " ") go(current + 1);
    else if (k === "ArrowLeft" || k === "PageUp") go(current - 1);
    else if (k === "Home") go(0);
    else if (k === "End") go(total - 1);
    else if (k === "n" || k === "N") toggleNotes();
    else if (k === "f" || k === "F") fsBtn.click();
    else return;
    e.preventDefault();
  });
  // Click the right/left third of the stage to advance/go back.
  stage.addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest("a,button,pre")) return;
    const rect = stage.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x > rect.width * 0.66) go(current + 1);
    else if (x < rect.width * 0.33) go(current - 1);
  });

  const hint = el("p", "r-hint", "Focus the slide and use \u2190 \u2192 to navigate, N for notes, F for fullscreen.");
  root.append(header(payload, `${str(payload?.mediaType, "deck/slides")} \u00b7 ${total} slides \u00b7 ${ratio.replace("x", ":")}`), stage, controls, notes, hint);
  go(0, true);
  return root;
}

// ---------------------------------------------------------------------------
// audio/podcast
// ---------------------------------------------------------------------------

const PITCH = [1.0, 0.78, 1.28];
const RATE = [1.0, 0.94, 1.07];
let speechOwner = null;

function pickVoices(count) {
  const synth = globalThis.speechSynthesis;
  const all = synth ? synth.getVoices() : [];
  if (!all.length) return [];
  const lang = (navigator.language || "en").slice(0, 2).toLowerCase();
  let pool = all.filter((v) => str(v.lang).toLowerCase().startsWith(lang));
  if (pool.length < 2) pool = all.filter((v) => str(v.lang).toLowerCase().startsWith("en"));
  if (pool.length < 1) pool = all;
  // Prefer local voices; skip novelty voices that make a demo hard to follow.
  const novelty = /bells|boing|bubbles|cellos|whisper|zarvox|trinoids|organ|bad news|good news|jester|superstar|wobble|albert|hysterical/i;
  const ranked = pool.filter((v) => !novelty.test(v.name));
  const usable = (ranked.length ? ranked : pool).slice().sort((a, b) => Number(b.localService) - Number(a.localService));
  const out = [];
  const used = new Set();
  // Spread picks across the list so adjacent near-identical variants are less likely.
  for (let i = 0; i < count; i++) {
    const idx = Math.floor((i * usable.length) / Math.max(1, count));
    let v = usable[idx];
    for (let j = 0; v && used.has(v.name) && j < usable.length; j++) v = usable[(idx + j) % usable.length];
    if (v && !used.has(v.name)) {
      used.add(v.name);
      out.push(v);
    } else out.push(usable[0]);
  }
  return out;
}

export function renderPodcast(payload, ctx) {
  const c = safeCtx(ctx);
  const turns = arr(payload?.turns);
  const chapters = arr(payload?.chapters);
  const hostsRaw = arr(payload?.hosts);
  const hosts = (hostsRaw.length ? hostsRaw : [{ name: "Host A", voice: 0 }, { name: "Host B", voice: 1 }]).slice(0, 3);
  const pace = num(payload?.paceWpm, 155);
  const root = makeRoot("podcast", payload, `Podcast studio: ${str(payload?.title)}`);
  const synth = globalThis.speechSynthesis;
  const Utter = globalThis.SpeechSynthesisUtterance;
  const canSpeak = Boolean(synth && Utter);

  const airBadge = el("span", "r-onair", "On air");
  airBadge.setAttribute("aria-hidden", "true");
  root.append(header(payload, `${str(payload?.mediaType, "audio/podcast")} \u00b7 ~${str(payload?.durationEstimate, "--:--")} \u00b7 ${pace} wpm`, airBadge));

  // Host cards
  const hostRow = el("div", "r-hosts");
  const hostCards = hosts.map((h, i) => {
    const card = el("div", `r-host r-host-${i}`);
    const avatar = el("span", "r-host-avatar", str(h?.name, `Host ${i + 1}`).replace(/^Host\s+/i, "").slice(0, 2).toUpperCase());
    avatar.setAttribute("aria-hidden", "true");
    const meta = el("div", "r-host-meta");
    const voiceLabel = el("span", "r-host-voice", canSpeak ? "Voice: loading\u2026" : "Voice: unavailable");
    meta.append(el("span", "r-host-name", str(h?.name, `Host ${i + 1}`)), voiceLabel);
    const meter = el("span", "r-meter");
    meter.setAttribute("aria-hidden", "true");
    for (let b = 0; b < 7; b++) {
      const bar = el("span", "r-meter-bar");
      bar.style.setProperty("--i", String(b));
      meter.append(bar);
    }
    card.append(avatar, meta, meter);
    hostRow.append(card);
    return { card, voiceLabel };
  });

  // Controls
  const controls = el("div", "r-pod-controls");
  const playBtn = btn("\u25b6 Play Podcast (Web Speech)", "r-btn-primary r-pod-play", () => play(activeTurn >= 0 ? activeTurn : 0));
  const stopBtn = btn("\u25a0 Stop", "r-pod-stop", () => stop(true));
  stopBtn.disabled = true;
  const status = el("p", "r-pod-status");
  status.setAttribute("aria-live", "polite");
  controls.append(playBtn, stopBtn, status);
  if (!canSpeak) {
    playBtn.disabled = true;
    status.textContent = "This browser does not provide Web Speech synthesis (speechSynthesis), so playback is off. The transcript below is complete.";
    status.classList.add("r-warn");
  } else {
    status.textContent = "Uses your browser's built-in speech voices. Nothing is uploaded.";
  }

  // Chapters + transcript
  const body = el("div", "r-pod-body");
  const chapNav = el("nav", "r-chapters");
  chapNav.setAttribute("aria-label", "Chapters");
  chapNav.append(el("h3", "r-sub", "Chapters"));
  const chapList = el("ol", "r-chapter-list");
  const chapBtns = new Map();
  chapters.forEach((ch) => {
    const li = el("li");
    const b = btn("", "r-chapter", () => {
      const idx = turns.findIndex((t) => num(t?.chapter, -1) === num(ch?.number, -2));
      if (idx < 0) return;
      if (playing) play(idx);
      else {
        setActive(idx);
        turnEls[idx]?.focus();
      }
    });
    b.append(el("span", "r-chapter-time", str(ch?.start, "00:00")), el("span", "r-chapter-title", str(ch?.title)));
    li.append(b);
    chapList.append(li);
    chapBtns.set(num(ch?.number, -1), b);
  });
  chapNav.append(chapList);

  const tWrap = el("div", "r-transcript-wrap");
  tWrap.append(el("h3", "r-sub", "Transcript"));
  const transcript = el("ol", "r-transcript");
  transcript.tabIndex = 0;
  transcript.setAttribute("aria-label", "Transcript. Select a line to play from there.");
  let lastChapter = null;
  const turnEls = turns.map((t, i) => {
    const ch = num(t?.chapter, 0);
    if (ch !== lastChapter) {
      lastChapter = ch;
      const chap = chapters.find((x) => num(x?.number, -1) === ch);
      const sep = el("li", "r-turn-chapter", chap ? `Chapter ${ch}: ${str(chap.title)}` : `Chapter ${ch}`);
      sep.setAttribute("aria-hidden", "true");
      transcript.append(sep);
    }
    const v = Math.max(0, Math.min(2, num(t?.voice, 0)));
    const li = el("li", `r-turn r-voice-${v}`);
    li.tabIndex = -1;
    li.dataset.index = String(i);
    const meta = el("div", "r-turn-meta");
    meta.append(el("span", "r-turn-time", str(t?.timestamp, "")), el("span", "r-turn-speaker", str(t?.speaker, `Host ${v + 1}`)));
    const p = el("p", "r-turn-text");
    appendMarked(p, str(t?.text), t?.emphasis);
    li.append(meta, p);
    li.addEventListener("click", () => (canSpeak ? play(i) : setActive(i)));
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (canSpeak) play(i);
        else setActive(i);
      }
    });
    transcript.append(li);
    return li;
  });
  tWrap.append(transcript);
  body.append(chapNav, tWrap);
  root.append(hostRow, controls, body);

  // Playback state
  let voices = [];
  let playing = false;
  let activeTurn = -1;
  let token = 0;
  let watchdog = 0;

  function describeVoices() {
    hostCards.forEach((h, i) => {
      const v = voices[i];
      h.voiceLabel.textContent = v ? `Voice: ${v.name} (${v.lang}), pitch ${PITCH[i]}` : `Voice: default, pitch ${PITCH[i]}`;
    });
  }
  function loadVoices() {
    voices = pickVoices(hosts.length);
    describeVoices();
    return voices.length > 0;
  }
  if (canSpeak) {
    if (!loadVoices()) {
      // Voice lists load asynchronously in Chromium. Retry a few times instead of
      // attaching a listener to the global speechSynthesis object.
      let tries = 0;
      const retry = setInterval(() => {
        tries += 1;
        if (loadVoices() || tries > 20) clearInterval(retry);
      }, 250);
    }
  }

  function setActive(i) {
    activeTurn = i;
    turnEls.forEach((li, k) => {
      const on = k === i;
      li.classList.toggle("r-active", on);
      if (on) li.setAttribute("aria-current", "true");
      else li.removeAttribute("aria-current");
    });
    const t = turns[i];
    const v = t ? Math.max(0, Math.min(2, num(t.voice, 0))) : -1;
    hostCards.forEach((h, k) => h.card.classList.toggle("r-speaking", playing && k === v));
    const ch = t ? num(t.chapter, -1) : -1;
    chapBtns.forEach((b, n) => b.classList.toggle("r-current", n === ch));
    const li = turnEls[i];
    if (li) {
      // Scroll inside the transcript box only, never the page.
      const top = li.offsetTop - transcript.clientHeight / 2 + li.clientHeight / 2;
      transcript.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }

  function speak(i, myToken) {
    if (myToken !== token || !playing) return;
    if (!root.isConnected) {
      stop(false);
      return;
    }
    if (i >= turns.length) {
      stop(false);
      status.textContent = "Episode finished.";
      c.announce("Podcast finished");
      return;
    }
    const t = turns[i];
    const v = Math.max(0, Math.min(2, num(t?.voice, 0)));
    setActive(i);
    const u = new Utter(str(t?.text));
    if (voices[v]) {
      u.voice = voices[v];
      u.lang = voices[v].lang;
    }
    u.pitch = PITCH[v] ?? 1;
    u.rate = Math.max(0.6, Math.min(1.6, (RATE[v] ?? 1) * (pace / 155)));
    status.textContent = `Speaking: ${str(t?.speaker)} \u00b7 line ${i + 1} of ${turns.length}`;
    const advance = () => {
      if (myToken === token) setTimeout(() => speak(i + 1, myToken), 220);
    };
    u.addEventListener("end", advance);
    u.addEventListener("error", (e) => {
      if (myToken !== token) return;
      if (e.error === "interrupted" || e.error === "canceled") return;
      status.textContent = `Speech error (${str(e.error, "unknown")}). Skipping to the next line.`;
      advance();
    });
    synth.speak(u);
  }

  function play(from) {
    if (!canSpeak || !turns.length) return;
    if (!voices.length) loadVoices();
    token += 1;
    const myToken = token;
    synth.cancel();
    speechOwner = root;
    playing = true;
    root.classList.add("r-playing");
    playBtn.textContent = "\u21bb Restart from line";
    stopBtn.disabled = false;
    clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (!root.isConnected) stop(false);
      // Chromium pauses long queues in background tabs; nudge it.
      else if (playing && synth.paused) synth.resume();
    }, 1000);
    c.announce("Podcast playing");
    // Chromium can drop a speak() issued in the same tick as cancel().
    setTimeout(() => speak(Math.max(0, from), myToken), 60);
  }

  function stop(userAction) {
    token += 1;
    playing = false;
    clearInterval(watchdog);
    if (speechOwner === root && synth) {
      synth.cancel();
      speechOwner = null;
    }
    root.classList.remove("r-playing");
    hostCards.forEach((h) => h.card.classList.remove("r-speaking"));
    playBtn.textContent = activeTurn > 0 ? "\u25b6 Resume Podcast (Web Speech)" : "\u25b6 Play Podcast (Web Speech)";
    stopBtn.disabled = true;
    if (userAction) {
      status.textContent = "Stopped.";
      c.announce("Podcast stopped");
    }
  }

  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && playing) {
      e.preventDefault();
      stop(true);
    }
  });

  return root;
}

// ---------------------------------------------------------------------------
// study/flashcards
// ---------------------------------------------------------------------------

export function renderFlashcards(payload, ctx) {
  const c = safeCtx(ctx);
  const cards = arr(payload?.cards);
  const root = makeRoot("flashcards", payload, `Flashcards: ${str(payload?.title)}`);
  const sourceUrl = str(payload?.source?.url);

  const tally = el("div", "r-tally");
  tally.setAttribute("aria-live", "polite");
  const tKnow = el("span", "r-tally-know");
  const tReview = el("span", "r-tally-review");
  const tLeft = el("span", "r-tally-left");
  const meter = el("div", "r-tally-meter");
  meter.setAttribute("aria-hidden", "true");
  const mKnow = el("span", "r-tally-meter-know");
  const mReview = el("span", "r-tally-meter-review");
  meter.append(mKnow, mReview);
  const reset = btn("Reset", "r-btn-ghost r-tally-reset", () => {
    state.clear();
    items.forEach((it) => applyState(it));
    update();
    c.announce("Tally reset");
  });
  const counts = el("div", "r-tally-counts");
  counts.append(tKnow, tReview, tLeft);
  tally.append(counts, meter, reset);

  root.append(header(payload, `${str(payload?.mediaType, "study/flashcards")} \u00b7 ${cards.length} cards`), tally);

  const grid = el("ol", "r-cards");
  const state = new Map();
  const reduced = prefersReducedMotion();

  function applyState(it) {
    const s = state.get(it.id);
    it.li.classList.toggle("r-is-know", s === "know");
    it.li.classList.toggle("r-is-review", s === "review");
    it.knowBtn.setAttribute("aria-pressed", String(s === "know"));
    it.reviewBtn.setAttribute("aria-pressed", String(s === "review"));
  }
  function update() {
    let k = 0;
    let r = 0;
    state.forEach((v) => (v === "know" ? (k += 1) : (r += 1)));
    const left = cards.length - k - r;
    tKnow.textContent = `Know ${k}`;
    tReview.textContent = `Review ${r}`;
    tLeft.textContent = `Unmarked ${left}`;
    const n = Math.max(1, cards.length);
    mKnow.style.setProperty("--w", `${(k / n) * 100}%`);
    mReview.style.setProperty("--w", `${(r / n) * 100}%`);
  }

  const items = cards.map((card, i) => {
    const id = str(card?.id, `c${i + 1}`);
    const kind = slug(card?.kind || "card");
    const li = el("li", `r-card-item r-kind-${kind}`);
    const scene = el("div", "r-card-scene");
    const flip = el("div", "r-card");
    flip.tabIndex = 0;
    flip.setAttribute("role", "button");
    flip.setAttribute("aria-pressed", "false");
    flip.setAttribute("aria-label", `Card ${i + 1} of ${cards.length}. Press Space or click to flip.`);
    if (reduced) flip.classList.add("r-no-motion");

    const front = el("div", "r-card-face r-card-front");
    const fHead = el("div", "r-card-head");
    fHead.append(el("span", "r-card-kind", str(card?.kind, "card")), el("span", "r-card-num", `${i + 1}/${cards.length}`));
    front.append(fHead, el("p", "r-card-q", str(card?.front)));
    if (card?.code) {
      const pre = el("pre", "r-card-code");
      pre.append(el("code", null, str(card.code)));
      front.append(pre);
    }
    front.append(el("span", "r-card-cta", "Flip \u21bb"));

    const back = el("div", "r-card-face r-card-back");
    const bHead = el("div", "r-card-head");
    bHead.append(el("span", "r-card-kind", "Answer"), el("span", "r-card-num", `${i + 1}/${cards.length}`));
    back.append(bHead, el("p", "r-card-a", str(card?.back)));
    back.setAttribute("aria-hidden", "true");
    flip.append(front, back);
    scene.append(flip);

    const toggle = () => {
      const on = !flip.classList.contains("r-flipped");
      flip.classList.toggle("r-flipped", on);
      flip.setAttribute("aria-pressed", String(on));
      back.setAttribute("aria-hidden", String(!on));
      front.setAttribute("aria-hidden", String(on));
      if (on) c.announce(`Answer: ${str(card?.back)}`);
    };
    flip.addEventListener("click", toggle);
    flip.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        toggle();
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        mark("know");
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        mark("review");
      }
    });

    const actions = el("div", "r-card-actions");
    const hint = el("p", "r-card-hint", str(card?.hint, "No hint for this card."));
    hint.hidden = true;
    const hintBtn = btn("Hint", "r-btn-ghost r-card-hint-btn", () => {
      hint.hidden = !hint.hidden;
      hintBtn.setAttribute("aria-expanded", String(!hint.hidden));
      hintBtn.textContent = hint.hidden ? "Hint" : "Hide hint";
    }, { "aria-expanded": "false" });
    const knowBtn = btn("\u2713 Know", "r-card-know", () => mark("know"), { "aria-pressed": "false" });
    const reviewBtn = btn("\u21ba Review", "r-card-review", () => mark("review"), { "aria-pressed": "false" });
    actions.append(hintBtn, knowBtn, reviewBtn);

    const anchor = str(card?.anchor);
    const link = el("a", "r-card-anchor", anchor || "source");
    try {
      link.href = new URL(anchor || "", sourceUrl || location.href).href;
    } catch {
      link.href = anchor || "#";
    }
    link.target = "_blank";
    link.rel = "noopener";
    link.setAttribute("aria-label", `Open source section ${anchor}`);

    const it = { id, li, knowBtn, reviewBtn };
    function mark(kindOfMark) {
      if (state.get(id) === kindOfMark) state.delete(id);
      else state.set(id, kindOfMark);
      applyState(it);
      update();
      const s = state.get(id);
      c.announce(s ? `Card ${i + 1} marked ${s}` : `Card ${i + 1} unmarked`);
    }

    const foot = el("div", "r-card-foot");
    foot.append(link);
    li.append(scene, actions, hint, foot);
    grid.append(li);
    return it;
  });

  if (!cards.length) root.append(el("p", "r-empty", "This payload has no cards."));
  root.append(grid, el("p", "r-hint", "Focus a card: Space flips it, K marks Know, R marks Review."));
  update();
  return root;
}

// ---------------------------------------------------------------------------
// visual/zine
// ---------------------------------------------------------------------------

function zinePage(page, payload) {
  const inks = arr(payload?.inks);
  const keyName = str(inks[0]?.name);
  const accentName = str(inks[1]?.name);
  const layerRaw = str(page?.inkLayer);
  const layer = layerRaw === "overprint" ? "overprint" : layerRaw === accentName ? "accent" : layerRaw === keyName ? "key" : "overprint";
  const ht = ["dots", "lines", "grain"].includes(page?.halftone) ? page.halftone : "dots";
  const role = slug(page?.role || "page");
  const pg = el("div", `r-zine-page r-zine-role-${role} r-ht-${ht} r-layer-${layer}`);
  pg.dataset.page = str(page?.pageNumber);
  const mx = Math.max(-4, Math.min(4, num(page?.misregistration?.x, 0)));
  const my = Math.max(-4, Math.min(4, num(page?.misregistration?.y, 0)));
  pg.style.setProperty("--mis-x", `${mx * 1.5}px`);
  pg.style.setProperty("--mis-y", `${my * 1.5}px`);
  pg.setAttribute("aria-label", `Page ${str(page?.pageNumber)}: ${str(page?.headline)}`);
  pg.setAttribute("role", "group");

  const tone = el("div", "r-zine-tone");
  tone.setAttribute("aria-hidden", "true");
  const big = el("div", "r-zine-big", str(page?.bigWord));
  big.dataset.word = str(page?.bigWord);
  big.setAttribute("aria-hidden", "true");
  const content = el("div", "r-zine-content");
  content.append(el("h3", "r-zine-headline", str(page?.headline)), el("p", "r-zine-body", str(page?.body)));
  const folio = el("span", "r-zine-folio", str(page?.pageNumber));
  const crops = ["tl", "tr", "bl", "br"].map((p) => {
    const s = el("span", `r-crop r-crop-${p}`);
    s.setAttribute("aria-hidden", "true");
    return s;
  });
  const meta = el("span", "r-zine-meta", `${ht} \u00b7 ${layer}`);
  meta.setAttribute("aria-hidden", "true");
  pg.append(tone, big, content, folio, meta, ...crops);
  return pg;
}

function spreadLabel(spread, total, idx) {
  if (idx === 0 && spread.length === 1) return "Cover";
  if (idx === total - 1 && spread.length === 1) return "Back";
  return `pp. ${spread.join("\u2013")}`;
}

export function renderZine(payload, ctx) {
  const c = safeCtx(ctx);
  const root = makeRoot("zine", payload, `Risograph zine: ${str(payload?.title)}`);
  const inks = arr(payload?.inks);
  const pages = arr(payload?.pages);
  const pageByNum = new Map(pages.map((p) => [num(p?.pageNumber, -1), p]));
  let spreads = arr(payload?.spreads).map((s) => arr(s).map((n) => num(n, -1)).filter((n) => pageByNum.has(n))).filter((s) => s.length);
  if (!spreads.length) spreads = pages.map((p) => [num(p?.pageNumber, -1)]);

  const hex = (v, d) => (/^#[0-9a-f]{3,8}$/i.test(str(v)) ? str(v) : d);
  root.style.setProperty("--zine-key", hex(inks[0]?.hex, "#0078bf"));
  root.style.setProperty("--zine-accent", hex(inks[1]?.hex, "#ff665e"));
  root.style.setProperty("--zine-paper", hex(payload?.paper?.hex, "#f4ecd8"));

  // Ink legend
  const legend = el("ul", "r-zine-inks");
  legend.setAttribute("aria-label", "Inks and paper");
  inks.slice(0, 2).forEach((ink, i) => {
    const li = el("li", `r-zine-ink r-zine-ink-${i === 0 ? "key" : "accent"}`);
    li.append(el("span", "r-swatch"), el("span", "r-ink-name", str(ink?.name)), el("span", "r-ink-approx", `${str(ink?.approx)} \u00b7 ${str(ink?.hex)}`));
    legend.append(li);
  });
  const paperLi = el("li", "r-zine-ink r-zine-ink-paper");
  paperLi.append(el("span", "r-swatch"), el("span", "r-ink-name", `${str(payload?.paper?.name, "paper")} paper`), el("span", "r-ink-approx", str(payload?.paper?.hex)));
  legend.append(paperLi);

  root.append(header(payload, `${str(payload?.mediaType, "visual/zine")} \u00b7 8-page mini zine \u00b7 two-colour Riso`, legend));

  // Stage
  const stage = el("div", "r-zine-stage");
  stage.tabIndex = 0;
  stage.setAttribute("role", "region");
  stage.setAttribute("aria-roledescription", "zine");
  stage.setAttribute("aria-label", "Zine spreads. Use Left and Right arrow keys to turn pages.");
  const desk = el("div", "r-zine-desk");
  const spreadEls = spreads.map((s, i) => {
    const sp = el("div", `r-zine-spread ${s.length === 1 ? "r-zine-single" : "r-zine-double"}`);
    sp.hidden = i !== 0;
    s.forEach((n, k) => {
      sp.append(zinePage(pageByNum.get(n), payload));
      if (k === 0 && s.length > 1) {
        const fold = el("span", "r-zine-fold");
        fold.setAttribute("aria-hidden", "true");
        sp.append(fold);
      }
    });
    desk.append(sp);
    return sp;
  });
  stage.append(desk);

  // Navigator
  const navBar = el("div", "r-zine-nav");
  const prev = btn("\u2190", "r-zine-prev", () => go(current - 1), { "aria-label": "Previous spread" });
  const next = btn("\u2192", "r-zine-next", () => go(current + 1), { "aria-label": "Next spread" });
  const tabs = el("div", "r-zine-tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Spreads");
  const tabEls = spreads.map((s, i) => {
    const t = btn(spreadLabel(s, spreads.length, i), "r-zine-tab", () => go(i), { "aria-pressed": "false" });
    tabs.append(t);
    return t;
  });
  navBar.append(prev, tabs, next);

  // Imposition diagram
  const imp = payload?.imposition ?? {};
  const grid = arr(imp.grid);
  const rotatedRow = num(imp.rotatedRow, 0);
  const fig = el("figure", "r-zine-imposition");
  const sheet = el("div", "r-imp-sheet");
  sheet.setAttribute("role", "img");
  sheet.setAttribute("aria-label", `Imposition: ${grid.map((row) => arr(row).join(" ")).join(" / ")}; row ${rotatedRow + 1} printed upside down.`);
  const cellEls = new Map();
  grid.forEach((row, r) => {
    arr(row).forEach((n, col) => {
      const cell = el("span", `r-imp-cell${r === rotatedRow ? " r-imp-rot" : ""}`);
      const label = el("span", "r-imp-num", String(n));
      cell.append(label);
      cell.style.setProperty("--row", String(r + 1));
      cell.style.setProperty("--col", String(col + 1));
      sheet.append(cell);
      cellEls.set(num(n, -1), cell);
    });
  });
  const cols = Math.max(1, ...grid.map((r) => arr(r).length));
  sheet.style.setProperty("--cols", String(cols));
  sheet.style.setProperty("--rows", String(Math.max(1, grid.length)));
  const slit = el("span", "r-imp-slit");
  slit.setAttribute("aria-hidden", "true");
  sheet.append(slit);
  const cap = el("figcaption", "r-imp-cap");
  cap.append(
    el("strong", null, "Imposition"),
    el("span", null, `${str(imp.sheet, "One sheet")}, ${num(imp.folds, 3)} folds.`),
    el("span", null, `Cut: ${str(imp.cut, "centre slit")}.`),
    el("span", null, "Top row prints upside down so every page reads upright once folded."),
  );
  fig.append(sheet, cap);

  let current = 0;
  function go(i, quiet) {
    if (!spreads.length) return;
    const n = Math.max(0, Math.min(spreads.length - 1, i));
    spreadEls.forEach((s, k) => {
      s.hidden = k !== n;
      s.classList.toggle("r-active", k === n);
    });
    tabEls.forEach((t, k) => {
      t.setAttribute("aria-pressed", String(k === n));
      t.classList.toggle("r-current", k === n);
    });
    cellEls.forEach((cell, pnum) => cell.classList.toggle("r-current", spreads[n].includes(pnum)));
    prev.disabled = n === 0;
    next.disabled = n === spreads.length - 1;
    current = n;
    if (!quiet) c.announce(`Zine ${spreadLabel(spreads[n], spreads.length, n)}`);
  }
  stage.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") go(current + 1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") go(current - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(spreads.length - 1);
    else return;
    e.preventDefault();
  });

  const lower = el("div", "r-zine-lower");
  lower.append(fig);
  root.append(stage, navBar, lower);
  go(0, true);
  return root;
}

// ---------------------------------------------------------------------------
// code/spec-tree
// ---------------------------------------------------------------------------

function nodeSize(e) {
  const label = str(e.label);
  if (e.kind === "resource") return { w: Math.max(150, label.length * 8.6 + 36), h: 52 };
  if (e.kind === "concept") return { w: Math.max(64, label.length * 7.4 + 28), h: 30 };
  return { w: Math.max(110, label.length * 7.2 + 26), h: 38 };
}

/** Push overlapping node boxes apart (the edge layout is radial and can collide). */
function relax(nodes, W, H) {
  const pad = 10;
  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const ox = (a.w + b.w) / 2 + pad - Math.abs(a.x - b.x);
        const oy = (a.h + b.h) / 2 + pad - Math.abs(a.y - b.y);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const fixedA = a.kind === "resource";
        const fixedB = b.kind === "resource";
        const shareA = fixedA ? 0 : fixedB ? 1 : 0.5;
        const shareB = 1 - shareA;
        if (oy < ox) {
          const dir = a.y < b.y || (a.y === b.y && i < j) ? -1 : 1;
          a.y += dir * oy * shareA;
          b.y -= dir * oy * shareB;
        } else {
          const dir = a.x < b.x || (a.x === b.x && i < j) ? -1 : 1;
          a.x += dir * ox * shareA;
          b.x -= dir * ox * shareB;
        }
      }
    }
    for (const n of nodes) {
      n.x = Math.max(n.w / 2 + 4, Math.min(W - n.w / 2 - 4, n.x));
      n.y = Math.max(n.h / 2 + 4, Math.min(H - n.h / 2 - 4, n.y));
    }
    if (!moved) break;
  }
}

export function renderSpecTree(payload, ctx) {
  const c = safeCtx(ctx);
  const root = makeRoot("spec-tree", payload, `Spec tree: ${str(payload?.title)}`);
  const W = num(payload?.canvas?.width, 900);
  const H = num(payload?.canvas?.height, 560);
  const entities = arr(payload?.entities).filter((e) => e && e.id !== undefined);
  const edges = arr(payload?.edges);
  const assertions = arr(payload?.assertions);

  root.append(header(payload, `${str(payload?.mediaType, "code/spec-tree")} \u00b7 ${entities.length} entities \u00b7 ${edges.length} edges \u00b7 ${assertions.length} assertions`));

  const nodes = entities.map((e) => ({ ...e, id: str(e.id), kind: ["resource", "section", "concept"].includes(e.kind) ? e.kind : "concept", x: num(e.x, W / 2), y: num(e.y, H / 2), ...nodeSize(e) }));
  relax(nodes, W, H);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const graphWrap = el("div", "r-graph-wrap");
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-labelledby": `r-graph-title-${++uid}` }, "r-graph");
  const titleEl = svgEl("title", { id: `r-graph-title-${uid}` });
  titleEl.textContent = `Concept graph for ${str(payload?.title)}: one resource, ${nodes.filter((n) => n.kind === "section").length} sections, ${nodes.filter((n) => n.kind === "concept").length} concepts.`;
  svg.append(titleEl);

  const markerId = `r-arrow-${uid}`;
  const defs = svgEl("defs");
  const marker = svgEl("marker", { id: markerId, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
  marker.append(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z" }, "r-arrowhead"));
  const gridPat = svgEl("pattern", { id: `r-grid-${uid}`, width: "30", height: "30", patternUnits: "userSpaceOnUse" });
  gridPat.append(svgEl("path", { d: "M 30 0 L 0 0 0 30", fill: "none" }, "r-grid-line"));
  defs.append(marker, gridPat);
  svg.append(defs, svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#r-grid-${uid})` }, "r-graph-bg"));

  // Clip an edge so it ends at the target box border, not its centre.
  const clip = (from, to) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const sx = dx === 0 ? Infinity : (to.w / 2 + 3) / Math.abs(dx);
    const sy = dy === 0 ? Infinity : (to.h / 2 + 3) / Math.abs(dy);
    const s = Math.min(sx, sy, 1);
    return { x: to.x - dx * s, y: to.y - dy * s };
  };

  const edgeLayer = svgEl("g", null, "r-edges");
  const labelLayer = svgEl("g", null, "r-edge-labels");
  const nodeLayer = svgEl("g", null, "r-nodes");
  const edgeEls = [];
  edges.forEach((ed) => {
    const a = byId.get(str(ed?.from));
    const b = byId.get(str(ed?.to));
    if (!a || !b) return;
    const rel = slug(ed?.rel || "rel");
    const end = clip(a, b);
    const line = svgEl("line", { x1: a.x.toFixed(1), y1: a.y.toFixed(1), x2: end.x.toFixed(1), y2: end.y.toFixed(1), "marker-end": `url(#${markerId})` }, `r-edge r-rel-${rel}`);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const label = svgEl("text", { x: mx.toFixed(1), y: (my - 4).toFixed(1), "text-anchor": "middle" }, `r-edge-label r-rel-${rel}`);
    label.textContent = str(ed?.rel);
    edgeLayer.append(line);
    labelLayer.append(label);
    edgeEls.push({ from: a.id, to: b.id, line, label });
  });

  const nodeEls = new Map();
  nodes.forEach((n) => {
    const g = svgEl("g", { transform: `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`, tabindex: "0", role: "button", "aria-label": `${n.kind}: ${str(n.label)}` }, `r-node r-node-${n.kind}`);
    const rx = n.kind === "concept" ? n.h / 2 : n.kind === "resource" ? 14 : 8;
    g.append(svgEl("rect", { x: (-n.w / 2).toFixed(1), y: (-n.h / 2).toFixed(1), width: n.w.toFixed(1), height: n.h.toFixed(1), rx }, "r-node-box"));
    if (n.kind === "resource") {
      const k = svgEl("text", { x: 0, y: -8, "text-anchor": "middle" }, "r-node-kicker");
      k.textContent = "RESOURCE";
      g.append(k);
    }
    const t = svgEl("text", { x: 0, y: n.kind === "resource" ? 12 : 4.5, "text-anchor": "middle" }, "r-node-label");
    t.textContent = str(n.label);
    g.append(t);
    nodeLayer.append(g);
    nodeEls.set(n.id, g);
  });
  svg.append(edgeLayer, labelLayer, nodeLayer);

  function highlight(ids) {
    const set = new Set(ids);
    if (!set.size) {
      svg.classList.remove("r-focusing");
      nodeEls.forEach((g) => g.classList.remove("r-lit"));
      edgeEls.forEach((e) => {
        e.line.classList.remove("r-lit");
        e.label.classList.remove("r-lit");
      });
      return;
    }
    svg.classList.add("r-focusing");
    const lit = new Set(set);
    edgeEls.forEach((e) => {
      const on = set.has(e.from) || set.has(e.to);
      e.line.classList.toggle("r-lit", on);
      e.label.classList.toggle("r-lit", on);
      if (on) {
        lit.add(e.from);
        lit.add(e.to);
      }
    });
    nodeEls.forEach((g, id) => g.classList.toggle("r-lit", lit.has(id)));
  }
  nodeEls.forEach((g, id) => {
    g.addEventListener("mouseenter", () => highlight([id]));
    g.addEventListener("mouseleave", () => highlight([]));
    g.addEventListener("focus", () => highlight([id]));
    g.addEventListener("blur", () => highlight([]));
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const n = byId.get(id);
        const links = edgeEls.filter((x) => x.from === id || x.to === id).length;
        c.announce(`${n.kind} ${str(n.label)}, ${links} connections`);
      }
    });
  });

  const legend = el("ul", "r-graph-legend");
  [["resource", "Resource"], ["section", "Section"], ["concept", "Concept"], ["contains", "contains"], ["mentions", "mentions"]].forEach(([k, label]) => {
    const li = el("li", `r-legend-${k}`);
    li.append(el("span", "r-legend-key"), el("span", null, label));
    legend.append(li);
  });
  graphWrap.append(svg, legend);

  // Assertions checklist
  const panel = el("section", "r-assertions");
  const pHead = el("div", "r-assertions-head");
  const progress = el("span", "r-assertions-progress");
  progress.setAttribute("aria-live", "polite");
  const copyBtn = btn("Copy as test plan", "r-btn-ghost r-copy", async () => {
    const text = assertions.map((a) => `[${boxes.get(str(a?.id))?.checked ? "x" : " "}] ${str(a?.id)} ${str(a?.level)}: ${str(a?.text)}\n    test: ${str(a?.test)}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = "Copied";
      c.announce("Test plan copied");
    } catch {
      copyBtn.textContent = "Copy failed";
    }
    setTimeout(() => (copyBtn.textContent = "Copy as test plan"), 1600);
  });
  if (!navigator.clipboard) copyBtn.hidden = true;
  pHead.append(el("h3", "r-sub", "RFC 2119 assertions"), progress, copyBtn);
  const list = el("ul", "r-assertion-list");
  const boxes = new Map();
  const sectionNodeFor = (heading) => {
    const h = str(heading).toLowerCase();
    const n = nodes.find((x) => x.kind === "section" && h.startsWith(str(x.label).replace(/\u2026$/, "").toLowerCase()));
    return n?.id;
  };
  function updateProgress() {
    let done = 0;
    boxes.forEach((b) => (done += b.checked ? 1 : 0));
    progress.textContent = `${done} of ${assertions.length} verified`;
  }
  assertions.forEach((a) => {
    const id = str(a?.id);
    const level = str(a?.level, "MUST");
    const li = el("li", `r-assertion r-level-${slug(level)}`);
    const label = el("label", "r-assertion-label");
    const box = el("input", "r-assertion-box");
    box.type = "checkbox";
    box.addEventListener("change", () => {
      li.classList.toggle("r-checked", box.checked);
      updateProgress();
    });
    boxes.set(id, box);
    const main = el("span", "r-assertion-main");
    const top = el("span", "r-assertion-top");
    top.append(el("span", "r-assertion-id", id), el("span", `r-badge r-badge-${slug(level)}`, level), el("span", "r-assertion-section", str(a?.section)));
    main.append(top, el("span", "r-assertion-text", str(a?.text)));
    const test = el("span", "r-assertion-test");
    test.append(el("span", "r-assertion-test-label", "Test"), el("code", null, str(a?.test)));
    main.append(test);
    label.append(box, main);
    li.append(label);
    const sid = sectionNodeFor(a?.section);
    if (sid) {
      li.addEventListener("mouseenter", () => highlight([sid]));
      li.addEventListener("mouseleave", () => highlight([]));
      box.addEventListener("focus", () => highlight([sid]));
      box.addEventListener("blur", () => highlight([]));
    }
    list.append(li);
  });
  if (!assertions.length) list.append(el("li", "r-empty", "No assertions in this payload."));
  panel.append(pHead, list);
  updateProgress();

  const layout = el("div", "r-spec-layout");
  layout.append(graphWrap, panel);
  root.append(layout, el("p", "r-hint", "Hover or focus a node to trace its edges. Hover an assertion to find its section."));
  return root;
}

// ---------------------------------------------------------------------------
// Custom type/subtype
// ---------------------------------------------------------------------------

function genericBlock(b) {
  const box = el("section", `r-block r-block-${slug(b?.kind || "block")}`);
  if (b?.label) box.append(el("h4", "r-block-label", str(b.label)));
  if (b?.text) box.append(el("p", "r-block-text", str(b.text)));
  const items = arr(b?.items);
  if (items.length) {
    const ul = el("ul", "r-block-items");
    items.forEach((i) => ul.append(el("li", null, str(i))));
    box.append(ul);
  }
  const lines = arr(b?.lines);
  if (lines.length) {
    const dl = el("div", "r-block-lines");
    lines.forEach((ln) => {
      const row = el("p", "r-block-line");
      row.append(el("strong", null, `${str(ln?.speaker)}: `), str(ln?.text));
      dl.append(row);
    });
    box.append(dl);
  }
  return box;
}

const CUSTOM_RENDER = {
  "stage-play"(blocks, page) {
    blocks.forEach((b) => {
      const kind = str(b?.kind);
      if (kind === "title") {
        const t = el("header", "r-play-title");
        t.append(el("h3", null, str(b.label)), el("p", "r-play-direction", str(b.text)));
        page.append(t);
      } else if (kind === "cast") {
        const s = el("section", "r-play-cast");
        s.append(el("h4", "r-play-scene", str(b.label).toUpperCase()));
        const ul = el("ul");
        arr(b.items).forEach((i) => {
          const [who, ...rest] = str(i).split(",");
          const li = el("li");
          li.append(el("span", "r-play-who", who.trim()), rest.length ? el("span", "r-play-role", rest.join(",").trim()) : "");
          ul.append(li);
        });
        s.append(ul);
        page.append(s);
      } else if (kind === "scene") {
        const s = el("section", "r-play-block");
        s.append(el("h4", "r-play-scene", str(b.label).toUpperCase()));
        if (b.text) s.append(el("p", "r-play-direction", str(b.text)));
        arr(b.lines).forEach((ln) => {
          const d = el("div", "r-play-line");
          d.append(el("p", "r-play-speaker", str(ln?.speaker).toUpperCase()), el("p", "r-play-dialogue", str(ln?.text)));
          s.append(d);
        });
        page.append(s);
      } else if (kind === "direction") {
        const s = el("section", "r-play-block r-play-end");
        s.append(el("h4", "r-play-scene", str(b.label).toUpperCase()), el("p", "r-play-direction", str(b.text)));
        page.append(s);
      } else page.append(genericBlock(b));
    });
  },
  "man-page"(blocks, page, payload) {
    const name = slug(payload?.title).toUpperCase();
    const top = el("div", "r-man-header");
    top.setAttribute("aria-hidden", "true");
    top.append(el("span", null, `${name}(7)`), el("span", null, "Faux Media Types Manual"), el("span", null, `${name}(7)`));
    page.append(top);
    blocks.forEach((b) => {
      const s = el("section", "r-man-section");
      s.append(el("h4", "r-man-label", str(b?.label).toUpperCase()));
      const indent = el("div", "r-man-indent");
      if (str(b?.kind) === "code") {
        const pre = el("pre", "r-man-code");
        pre.append(el("code", null, str(b.text)));
        indent.append(pre);
      } else if (b?.text) {
        const p = el("p");
        // Bold the leading command name, as troff .B would.
        const m = str(b.text).match(/^(\S+)(\s+\u2014\s+)(.*)$/);
        if (m) p.append(el("b", null, m[1]), m[2], m[3]);
        else p.append(str(b.text));
        indent.append(p);
      }
      const items = arr(b?.items);
      if (items.length && str(b?.kind) === "options") {
        const dl = el("dl", "r-man-options");
        items.forEach((i) => {
          const [term, ...desc] = str(i).split(/\s{2,}/);
          dl.append(el("dt", null, term), el("dd", null, desc.join(" ")));
        });
        indent.append(dl);
      } else if (items.length) {
        const ul = el("ul", "r-man-list");
        items.forEach((i) => ul.append(el("li", null, str(i))));
        indent.append(ul);
      }
      s.append(indent);
      page.append(s);
    });
    const foot = el("div", "r-man-footer");
    foot.setAttribute("aria-hidden", "true");
    foot.append(el("span", null, "malleable-accept"), el("span", null, hostOf(payload?.source?.url)), el("span", null, `${name}(7)`));
    page.append(foot);
  },
  recipe(blocks, page) {
    const cols = el("div", "r-recipe-cols");
    blocks.forEach((b) => {
      const kind = str(b?.kind);
      if (kind === "title") {
        const t = el("header", "r-recipe-title");
        t.append(el("h3", null, str(b.label)), el("p", null, str(b.text)));
        page.append(t);
      } else if (kind === "ingredients") {
        const s = el("section", "r-recipe-ingredients");
        s.append(el("h4", "r-block-label", str(b.label)));
        const ul = el("ul");
        arr(b.items).forEach((i) => {
          const li = el("li");
          const lab = el("label");
          const cb = el("input");
          cb.type = "checkbox";
          lab.append(cb, el("span", null, str(i)));
          li.append(lab);
          ul.append(li);
        });
        s.append(ul);
        cols.append(s);
      } else if (kind === "steps") {
        const s = el("section", "r-recipe-method");
        s.append(el("h4", "r-block-label", str(b.label)));
        const ol = el("ol");
        arr(b.items).forEach((i) => {
          const text = str(i).replace(/^\d+\.\s*/, "");
          const m = text.match(/^([^:]{2,80}):\s*(.*)$/);
          const li = el("li");
          if (m) li.append(el("strong", null, m[1]), el("span", null, m[2]));
          else li.append(text);
          ol.append(li);
        });
        s.append(ol);
        cols.append(s);
      } else if (kind === "note") {
        const n = el("aside", "r-recipe-note");
        n.append(el("h4", "r-block-label", str(b.label)), el("p", null, str(b.text)));
        if (!cols.parentNode) page.append(cols);
        page.append(n);
      } else page.append(genericBlock(b));
    });
    if (!cols.parentNode) page.append(cols);
  },
  "noir-narration"(blocks, page) {
    blocks.forEach((b) => {
      if (str(b?.kind) === "title") {
        const t = el("header", "r-noir-title");
        t.append(el("h3", null, str(b.label)), el("p", null, str(b.text)));
        page.append(t);
      } else {
        const s = el("section", "r-noir-block");
        s.append(el("h4", "r-noir-label", str(b?.label)), el("p", "r-noir-text", str(b?.text)));
        page.append(s);
      }
    });
  },
  verse(blocks, page) {
    blocks.forEach((b) => {
      const s = el("section", "r-verse-stanza");
      s.append(el("h4", "r-verse-label", str(b?.label)));
      const lines = arr(b?.items);
      if (lines.length) lines.forEach((l) => s.append(el("p", "r-verse-line", str(l))));
      else if (b?.text) s.append(el("p", "r-verse-line", str(b.text)));
      page.append(s);
    });
  },
  thread(blocks, page, payload) {
    const host = hostOf(payload?.source?.url) || "source";
    blocks.forEach((b) => {
      const post = el("article", "r-thread-post");
      const head = el("div", "r-thread-head");
      const av = el("span", "r-thread-avatar", host.slice(0, 1).toUpperCase());
      av.setAttribute("aria-hidden", "true");
      head.append(av, el("span", "r-thread-handle", `@${host}`), el("span", "r-thread-count", str(b?.label)));
      post.append(head, el("p", "r-thread-text", str(b?.text)));
      page.append(post);
    });
  },
  timeline(blocks, page) {
    const ol = el("ol", "r-timeline");
    blocks.forEach((b) => {
      const li = el("li", "r-timeline-event");
      li.append(el("span", "r-timeline-label", str(b?.label)), el("p", "r-timeline-text", str(b?.text)));
      ol.append(li);
    });
    page.append(ol);
  },
  outline(blocks, page) {
    blocks.forEach((b) => {
      if (str(b?.kind) === "title") {
        const t = el("header", "r-outline-title");
        t.append(el("h3", null, str(b.label)), el("p", null, str(b.text)));
        page.append(t);
      } else page.append(genericBlock(b));
    });
  },
};

export function renderCustom(payload, ctx) {
  const c = safeCtx(ctx);
  const shape = CUSTOM_RENDER[str(payload?.shape)] ? str(payload.shape) : "outline";
  const root = makeRoot("custom", payload, `Custom representation (${shape}): ${str(payload?.title)}`);
  root.classList.add(`r-shape-${shape}`);
  const blocks = arr(payload?.blocks);

  const badge = el("span", "r-shape-badge", `shape: ${shape}`);
  root.append(header(payload, `${str(payload?.mediaType, "custom")} \u00b7 ${str(payload?.mode, "custom-synthesized")}`, badge));

  const note = el("div", "r-custom-note");
  note.setAttribute("role", "note");
  const noteText = el("p", null, str(payload?.note, "This media type is unknown to the server; the edge produced a heuristic layout."));
  const aiBtn = btn("\u2728 Enhance with Live AI", "r-btn-primary r-ai-btn", () => {
    c.announce("Requesting Live AI rewrite");
    c.requestAi();
  });
  note.append(noteText, aiBtn);
  root.append(note);

  const page = el("div", `r-custom-page r-page-${shape}`);
  if (!blocks.length) page.append(el("p", "r-empty", "No blocks in this payload."));
  else CUSTOM_RENDER[shape](blocks, page, payload);
  root.append(page);

  if (payload?.aiPromptTemplate) {
    const det = el("details", "r-prompt");
    const sum = el("summary", null, "Prompt template sent to Live AI");
    const pre = el("pre", "r-prompt-text");
    pre.append(el("code", null, str(payload.aiPromptTemplate)));
    det.append(sum, pre);
    root.append(det);
  }
  return root;
}
