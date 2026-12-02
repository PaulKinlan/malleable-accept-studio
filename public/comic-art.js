// Shared, DOM-free comic scene generator.
//
// Produces a small scene graph ({ t: tag, a: attrs, c: children, x: text }) for each
// manga panel. The browser turns it into nodes with document.createElementNS, and the
// Worker serializes the same graph to a string for `?export=svg`, so the on-screen page
// and the downloadable SVG share one drawing routine.

/** @typedef {{ t: string, a?: Record<string, string | number>, c?: SceneNode[], x?: string }} SceneNode */

export const INK = "#111111";
export const PAPER = "#fbf8f1";
export const TONE = "#c9c3b6";
export const ACCENT = "#e4362b";
export const LETTERING_FONT = "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', 'Marker Felt', sans-serif";
export const SFX_FONT = "Impact, 'Arial Black', 'Helvetica Neue', sans-serif";

/** @param {string} str */
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** @param {number} seed */
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {string} t
 * @param {Record<string, string | number>} [a]
 * @param {SceneNode[]} [c]
 * @param {string} [x]
 * @returns {SceneNode}
 */
export function n(t, a = {}, c = [], x) {
  /** @type {SceneNode} */
  const node = { t, a, c };
  if (x !== undefined) node.x = x;
  return node;
}

const r1 = (v) => Math.round(v * 10) / 10;

/** Wraps text into lines of at most `max` characters, breaking on spaces. */
export function wrapText(text, max) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (!line) line = w;
    else if ((line + " " + w).length <= max) line += " " + w;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function defs(prefix) {
  return n("defs", {}, [
    n("pattern", { id: `${prefix}-dots`, width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, [
      n("circle", { cx: 3.5, cy: 3.5, r: 1.5, fill: INK, "fill-opacity": 0.55 }),
    ]),
    n("pattern", { id: `${prefix}-fine`, width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(30)" }, [
      n("circle", { cx: 2, cy: 2, r: 0.8, fill: INK, "fill-opacity": 0.6 }),
    ]),
    n("pattern", { id: `${prefix}-hatch`, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(-35)" }, [
      n("line", { x1: 0, y1: 0, x2: 0, y2: 6, stroke: INK, "stroke-width": 1.4 }),
    ]),
    n("radialGradient", { id: `${prefix}-glow`, cx: "50%", cy: "50%", r: "60%" }, [
      n("stop", { offset: "0%", "stop-color": "#ffffff", "stop-opacity": 1 }),
      n("stop", { offset: "100%", "stop-color": "#ffffff", "stop-opacity": 0 }),
    ]),
  ]);
}

function speedLines(cx, cy, w, h, count, clear, rand, dark = false) {
  const lines = [];
  const R = Math.hypot(w, h);
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + rand() * 0.08;
    const inner = clear * (0.9 + rand() * 0.6);
    const spread = 0.012 + rand() * 0.02;
    const x1 = cx + Math.cos(ang - spread) * R;
    const y1 = cy + Math.sin(ang - spread) * R;
    const x2 = cx + Math.cos(ang + spread) * R;
    const y2 = cy + Math.sin(ang + spread) * R;
    const xi = cx + Math.cos(ang) * inner;
    const yi = cy + Math.sin(ang) * inner;
    lines.push(n("polygon", { points: `${r1(x1)},${r1(y1)} ${r1(x2)},${r1(y2)} ${r1(xi)},${r1(yi)}`, fill: dark ? "#ffffff" : INK, "fill-opacity": dark ? 0.8 : 0.9 }));
  }
  return n("g", { class: "art-speedlines" }, lines);
}

function hatchLines(x, y, w, h, count, rand) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const yy = y + rand() * h;
    const len = w * (0.2 + rand() * 0.5);
    const xx = x + rand() * (w - len);
    out.push(n("line", { x1: r1(xx), y1: r1(yy), x2: r1(xx + len), y2: r1(yy), stroke: INK, "stroke-width": 1, "stroke-opacity": 0.5 }));
  }
  return n("g", {}, out);
}

/**
 * Manga character bust. look: "spiky" (protagonist) | "sensei" (mentor) | "rival".
 * expression: "shout" | "calm" | "smirk" | "shock".
 */
export function character(x, y, s, look, facing, expression, prefix) {
  const flip = facing === "left" ? -1 : 1;
  const parts = [];
  // shoulders / jacket
  parts.push(n("path", { d: "M -70 140 Q -64 72 -30 62 L 30 62 Q 64 72 70 140 Z", fill: look === "sensei" ? INK : "#ffffff", stroke: INK, "stroke-width": 3, "stroke-linejoin": "round" }));
  if (look !== "sensei") parts.push(n("path", { d: "M -30 62 L 0 104 L 30 62", fill: "none", stroke: INK, "stroke-width": 3 }));
  if (look === "sensei") parts.push(n("path", { d: "M -12 62 L 0 96 L 12 62 Z", fill: "#ffffff", stroke: INK, "stroke-width": 2 }));
  if (look === "rival") parts.push(n("rect", { x: -70, y: 100, width: 140, height: 40, fill: `url(#${prefix}-dots)` }));
  // neck
  parts.push(n("path", { d: "M -12 40 L -12 64 L 12 64 L 12 40", fill: "#ffffff", stroke: INK, "stroke-width": 3 }));
  // face
  parts.push(n("path", { d: "M -38 -18 Q -40 30 -6 52 Q 0 56 6 52 Q 40 30 38 -18 Q 30 -50 0 -50 Q -30 -50 -38 -18 Z", fill: "#ffffff", stroke: INK, "stroke-width": 3 }));
  // hair
  if (look === "spiky") {
    parts.push(n("path", { d: "M -44 -6 L -56 -30 L -38 -34 L -48 -62 L -22 -50 L -18 -84 L 0 -58 L 14 -88 L 22 -54 L 48 -70 L 38 -38 L 58 -28 L 42 -8 Q 34 -36 0 -34 Q -32 -36 -44 -6 Z", fill: INK, stroke: INK, "stroke-width": 2, "stroke-linejoin": "miter" }));
  } else if (look === "sensei") {
    parts.push(n("path", { d: "M -42 -4 Q -50 -58 0 -58 Q 50 -58 42 -4 Q 36 -34 0 -38 Q -36 -34 -42 -4 Z", fill: INK }));
    parts.push(n("circle", { cx: 0, cy: -66, r: 14, fill: INK }));
  } else {
    parts.push(n("path", { d: "M -42 0 Q -54 -60 4 -60 Q 56 -56 44 4 L 34 -22 L 26 -6 L 18 -30 L -2 -24 L -16 -40 L -24 -16 L -34 -30 Z", fill: INK }));
  }
  // eyes
  const eyeY = -6;
  const eye = (ex) => {
    if (expression === "shock") {
      return n("g", {}, [
        n("ellipse", { cx: ex, cy: eyeY, rx: 9, ry: 12, fill: "#ffffff", stroke: INK, "stroke-width": 2.5 }),
        n("circle", { cx: ex, cy: eyeY, r: 2.5, fill: INK }),
      ]);
    }
    if (expression === "calm" && look === "sensei") {
      return n("path", { d: `M ${ex - 9} ${eyeY} Q ${ex} ${eyeY + 6} ${ex + 9} ${eyeY}`, fill: "none", stroke: INK, "stroke-width": 3, "stroke-linecap": "round" });
    }
    return n("g", {}, [
      n("ellipse", { cx: ex, cy: eyeY, rx: 8, ry: 11, fill: INK }),
      n("circle", { cx: ex + 3 * flip, cy: eyeY - 4, r: 3, fill: "#ffffff" }),
      n("circle", { cx: ex - 2 * flip, cy: eyeY + 4, r: 1.4, fill: "#ffffff" }),
    ]);
  };
  parts.push(eye(-15), eye(15));
  // brows
  const browTilt = expression === "shout" ? 7 : expression === "smirk" ? -3 : 2;
  parts.push(n("path", { d: `M -26 ${-22 - browTilt} L -6 ${-22 + browTilt}`, stroke: INK, "stroke-width": 4, "stroke-linecap": "round" }));
  parts.push(n("path", { d: `M 26 ${-22 - browTilt} L 6 ${-22 + browTilt}`, stroke: INK, "stroke-width": 4, "stroke-linecap": "round" }));
  if (look === "sensei") {
    parts.push(n("g", { fill: "none", stroke: INK, "stroke-width": 2.5 }, [
      n("rect", { x: -27, y: -16, width: 22, height: 17, rx: 4 }),
      n("rect", { x: 5, y: -16, width: 22, height: 17, rx: 4 }),
      n("line", { x1: -5, y1: -9, x2: 5, y2: -9 }),
    ]));
  }
  // mouth
  const mouths = {
    shout: n("path", { d: "M -14 22 Q 0 46 14 22 Z", fill: INK, stroke: INK, "stroke-width": 2 }),
    shock: n("ellipse", { cx: 0, cy: 30, rx: 6, ry: 8, fill: INK }),
    smirk: n("path", { d: "M -10 28 Q 4 34 14 22", fill: "none", stroke: INK, "stroke-width": 3, "stroke-linecap": "round" }),
    calm: n("path", { d: "M -8 28 L 8 28", fill: "none", stroke: INK, "stroke-width": 3, "stroke-linecap": "round" }),
  };
  parts.push(mouths[expression] || mouths.calm);
  if (expression === "shock" || expression === "shout") {
    parts.push(n("path", { d: "M 40 -30 Q 48 -16 42 -10 Q 34 -16 40 -30 Z", fill: "#ffffff", stroke: INK, "stroke-width": 2 }));
  }
  return n("g", { transform: `translate(${r1(x)} ${r1(y)}) scale(${r1(s * flip * 100) / 100} ${r1(s * 100) / 100})`, class: `art-char art-char--${look}` }, parts);
}

function plate(x, y, text, size = 15, invert = false) {
  const label = String(text || "").slice(0, 22).toUpperCase();
  const w = Math.max(60, label.length * size * 0.62 + 18);
  return n("g", { transform: `translate(${r1(x)} ${r1(y)})` }, [
    n("rect", { x: r1(-w / 2), y: -size, width: r1(w), height: size * 1.8, fill: invert ? INK : "#ffffff", stroke: INK, "stroke-width": 2.5 }),
    n("text", { x: 0, y: r1(size * 0.32), "text-anchor": "middle", "font-family": SFX_FONT, "font-size": size, fill: invert ? "#ffffff" : INK, "letter-spacing": 1 }, [], label),
  ]);
}

function heroSplash(w, h, panel, cast, prefix, rand) {
  const cx = w * 0.5;
  const cy = h * 0.52;
  const labels = panel.visualCue.labels || [];
  return [
    n("rect", { x: 0, y: 0, width: w, height: h, fill: `url(#${prefix}-dots)` }),
    speedLines(cx, cy, w, h, 64, Math.min(w, h) * 0.32, rand),
    n("circle", { cx, cy, r: Math.min(w, h) * 0.34, fill: `url(#${prefix}-glow)` }),
    character(cx, cy + h * 0.06, Math.min(w, h) / 290, cast[0]?.look || "spiky", "right", "shout", prefix),
    plate(cx, h - 26, labels[0] || panel.visualCue.focus, 18, true),
  ];
}

function debate(w, h, panel, cast, prefix, rand) {
  const labels = panel.visualCue.labels || [];
  const s = Math.min(w / 2, h) / 330;
  const zig = [];
  const steps = 7;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    zig.push(`${r1(w * 0.5 + (i % 2 ? 26 : -26) + (rand() - 0.5) * 10)},${r1(t * h)}`);
  }
  return [
    n("rect", { x: 0, y: 0, width: w / 2, height: h, fill: `url(#${prefix}-fine)` }),
    n("rect", { x: w / 2, y: 0, width: w / 2, height: h, fill: `url(#${prefix}-hatch)`, "fill-opacity": 0.35 }),
    n("polyline", { points: zig.join(" "), fill: "none", stroke: INK, "stroke-width": 8, "stroke-linejoin": "miter" }),
    n("polyline", { points: zig.join(" "), fill: "none", stroke: "#ffffff", "stroke-width": 3, "stroke-linejoin": "miter" }),
    character(w * 0.24, h - 140 * s, s, cast[0]?.look || "spiky", "right", "shout", prefix),
    character(w * 0.76, h - 140 * s, s, cast[1]?.look || "sensei", "left", "smirk", prefix),
    plate(w * 0.24, h - 20, labels[0] || "BEFORE", 14),
    plate(w * 0.76, h - 20, labels[1] || "AFTER", 14, true),
  ];
}

function diagram(w, h, panel, cast, prefix, rand) {
  const labels = (panel.visualCue.labels || []).slice(0, 4);
  if (!labels.length) labels.push("source", "edge", "client");
  const out = [n("rect", { x: 0, y: 0, width: w, height: h, fill: "#ffffff" }), hatchLines(0, 0, w, h, 14, rand)];
  if (h > w * 1.1) {
    const boxH = Math.min(64, (h * 0.58) / labels.length - 18);
    const bw = w * 0.74;
    const x0 = w * 0.08;
    labels.forEach((label, i) => {
      const y0 = h * 0.3 + i * (boxH + 18);
      const lines = wrapText(label, Math.max(10, Math.floor(bw / 8))).slice(0, 2);
      out.push(n("rect", { x: r1(x0 + 5), y: r1(y0 + 5), width: r1(bw), height: r1(boxH), fill: INK }));
      out.push(n("rect", { x: r1(x0), y: r1(y0), width: r1(bw), height: r1(boxH), fill: i % 2 ? `url(#${prefix}-dots)` : "#ffffff", stroke: INK, "stroke-width": 3 }));
      out.push(n("rect", { x: r1(x0 + 4), y: r1(y0 + 4), width: r1(bw - 8), height: r1(boxH - 8), fill: "#ffffff", "fill-opacity": i % 2 ? 0.85 : 0 }));
      out.push(n("text", { x: r1(x0 + 8), y: r1(y0 + 16), "font-family": SFX_FONT, "font-size": 13, fill: ACCENT }, [], String(i + 1)));
      lines.forEach((ln, li) => {
        out.push(n("text", { x: r1(x0 + bw / 2 + 6), y: r1(y0 + boxH / 2 + 4 + (li - (lines.length - 1) / 2) * 14), "text-anchor": "middle", "font-family": LETTERING_FONT, "font-size": 11.5, "font-weight": 700, fill: INK }, [], ln));
      });
      if (i < labels.length - 1) {
        const ax = x0 + bw / 2;
        out.push(n("path", { d: `M ${r1(ax)} ${r1(y0 + boxH + 2)} L ${r1(ax)} ${r1(y0 + boxH + 10)}`, stroke: INK, "stroke-width": 4 }));
        out.push(n("path", { d: `M ${r1(ax - 8)} ${r1(y0 + boxH + 8)} L ${r1(ax)} ${r1(y0 + boxH + 17)} L ${r1(ax + 8)} ${r1(y0 + boxH + 8)} Z`, fill: INK }));
      }
    });
    out.push(character(w * 0.84, h * 0.97, Math.min(w, h) / 380, cast[1]?.look || "sensei", "left", "calm", prefix));
    return out;
  }
  const cols = labels.length;
  const boxW = Math.min(150, (w - 40) / cols - 16);
  const gap = (w - cols * boxW) / (cols + 1);
  const y = h * 0.24;
  labels.forEach((label, i) => {
    const x = gap + i * (boxW + gap);
    const lines = wrapText(label, Math.max(8, Math.floor(boxW / 8.5))).slice(0, 3);
    out.push(n("rect", { x: r1(x + 5), y: r1(y + 5), width: r1(boxW), height: 66, fill: INK }));
    out.push(n("rect", { x: r1(x), y: r1(y), width: r1(boxW), height: 66, fill: i % 2 ? `url(#${prefix}-dots)` : "#ffffff", stroke: INK, "stroke-width": 3 }));
    out.push(n("rect", { x: r1(x + 4), y: r1(y + 4), width: r1(boxW - 8), height: 58, fill: "#ffffff", "fill-opacity": i % 2 ? 0.82 : 0 }));
    lines.forEach((ln, li) => {
      out.push(n("text", { x: r1(x + boxW / 2), y: r1(y + 22 + li * 15 - (lines.length - 1) * 4), "text-anchor": "middle", "font-family": LETTERING_FONT, "font-size": 12, "font-weight": 700, fill: INK }, [], ln));
    });
    out.push(n("text", { x: r1(x + 8), y: r1(y - 6), "font-family": SFX_FONT, "font-size": 14, fill: ACCENT }, [], String(i + 1)));
    if (i < cols - 1) {
      const ax = x + boxW + 4;
      const bx = x + boxW + gap - 4;
      out.push(n("path", { d: `M ${r1(ax)} ${r1(y + 33)} L ${r1(bx - 10)} ${r1(y + 33)}`, stroke: INK, "stroke-width": 4 }));
      out.push(n("path", { d: `M ${r1(bx - 12)} ${r1(y + 24)} L ${r1(bx)} ${r1(y + 33)} L ${r1(bx - 12)} ${r1(y + 42)} Z`, fill: INK }));
    }
  });
  out.push(character(w * 0.84, h * 0.86, Math.min(w, h) / 420, cast[1]?.look || "sensei", "left", "calm", prefix));
  return out;
}

function terminal(w, h, panel, cast, prefix) {
  const code = String(panel.visualCue.code || panel.visualCue.focus || "").split("\n").slice(0, 6);
  const x = w * 0.05;
  const y = h * 0.2;
  const tw = w * 0.56;
  const th = h * 0.62;
  const out = [
    n("rect", { x: 0, y: 0, width: w, height: h, fill: INK }),
    speedLines(w / 2, h / 2, w, h, 40, Math.min(w, h) * 0.45, rng(hashString(prefix)), true),
    n("rect", { x: r1(x + 6), y: r1(y + 6), width: r1(tw), height: r1(th), fill: "#000000" }),
    n("rect", { x: r1(x), y: r1(y), width: r1(tw), height: r1(th), fill: "#ffffff", stroke: "#ffffff", "stroke-width": 3 }),
    n("rect", { x: r1(x), y: r1(y), width: r1(tw), height: 22, fill: INK }),
    n("circle", { cx: r1(x + 14), cy: r1(y + 11), r: 4.5, fill: ACCENT }),
    n("circle", { cx: r1(x + 30), cy: r1(y + 11), r: 4.5, fill: "#ffffff" }),
    n("circle", { cx: r1(x + 46), cy: r1(y + 11), r: 4.5, fill: "#ffffff" }),
  ];
  const maxChars = Math.max(16, Math.floor((tw - 24) / 7.8));
  code.forEach((line, i) => {
    out.push(n("text", { x: r1(x + 12), y: r1(y + 42 + i * 17), "font-family": "ui-monospace, Menlo, Consolas, monospace", "font-size": 12.5, fill: INK }, [], (i === 0 ? "$ " : "  ") + line.slice(0, maxChars)));
  });
  out.push(n("rect", { x: r1(x + 14), y: r1(y + 34 + code.length * 17), width: 9, height: 14, fill: ACCENT }));
  out.push(character(w * 0.84, h * 0.98, Math.min(w, h) / 360, cast[0]?.look || "spiky", "left", "shock", prefix));
  return out;
}

function cliffhanger(w, h, panel, cast, prefix, rand) {
  const cy = h * 0.46;
  const eye = (cx, flip) =>
    n("g", { transform: `translate(${r1(cx)} ${r1(cy)}) scale(${flip} 1)` }, [
      n("path", { d: "M -62 6 Q -10 -40 58 -6 Q 10 30 -62 6 Z", fill: "#ffffff", stroke: INK, "stroke-width": 4 }),
      n("circle", { cx: 0, cy: -2, r: 20, fill: INK }),
      n("circle", { cx: 7, cy: -10, r: 6, fill: "#ffffff" }),
      n("circle", { cx: -6, cy: 6, r: 2.5, fill: "#ffffff" }),
      n("path", { d: "M -70 -30 L 60 -44", stroke: INK, "stroke-width": 7, "stroke-linecap": "round" }),
    ]);
  const s = Math.min(1, w / 360);
  return [
    n("rect", { x: 0, y: 0, width: w, height: h, fill: INK }),
    n("rect", { x: 0, y: h * 0.18, width: w, height: h * 0.56, fill: "#ffffff" }),
    n("rect", { x: 0, y: h * 0.18, width: w, height: h * 0.56, fill: `url(#${prefix}-fine)` }),
    hatchLines(0, h * 0.18, w, h * 0.56, 22, rand),
    n("g", { transform: `translate(${r1(w / 2)} 0) scale(${r1(s * 100) / 100} 1) translate(${r1(-w / 2)} 0)` }, [eye(w / 2 - 80, 1), eye(w / 2 + 80, -1)]),
    n("text", { x: r1(w - 34), y: r1(h * 0.94), "font-family": SFX_FONT, "font-size": 44, fill: "#ffffff", "text-anchor": "middle" }, [], "?!"),
  ];
}

function epilogue(w, h, panel, cast, prefix, rand) {
  const horizon = h * 0.7;
  const out = [
    n("rect", { x: 0, y: 0, width: w, height: h, fill: "#ffffff" }),
    n("rect", { x: 0, y: 0, width: w, height: horizon, fill: `url(#${prefix}-fine)`, "fill-opacity": 0.5 }),
  ];
  const sunR = Math.min(w, h) * 0.2;
  const sx = w * 0.5;
  for (let i = 0; i < 18; i++) {
    const a = Math.PI + (i / 17) * Math.PI;
    out.push(n("line", { x1: r1(sx + Math.cos(a) * sunR * 1.2), y1: r1(horizon + Math.sin(a) * sunR * 1.2), x2: r1(sx + Math.cos(a) * w), y2: r1(horizon + Math.sin(a) * w), stroke: INK, "stroke-width": 1.6, "stroke-opacity": 0.65 }));
  }
  out.push(n("circle", { cx: r1(sx), cy: r1(horizon), r: r1(sunR), fill: "#ffffff", stroke: INK, "stroke-width": 3 }));
  let x = 0;
  while (x < w) {
    const bw = 22 + rand() * 40;
    const bh = 24 + rand() * h * 0.36;
    out.push(n("rect", { x: r1(x), y: r1(horizon - bh + 20), width: r1(bw), height: r1(bh + h), fill: INK }));
    for (let wy = horizon - bh + 30; wy < horizon + 10; wy += 12) {
      if (rand() > 0.55) out.push(n("rect", { x: r1(x + 5 + rand() * (bw - 14)), y: r1(wy), width: 4, height: 5, fill: "#ffffff" }));
    }
    x += bw + 2;
  }
  out.push(n("rect", { x: 0, y: r1(horizon + 20), width: w, height: h, fill: INK }));
  out.push(character(w * 0.28, h * 0.97, Math.min(w, h) / 400, cast[0]?.look || "spiky", "right", "smirk", prefix));
  out.push(character(w * 0.72, h * 0.97, Math.min(w, h) / 400, cast[1]?.look || "sensei", "left", "calm", prefix));
  return out;
}

/**
 * Overlay slots per scene so captions, bubbles, and SFX avoid the focal artwork.
 * bubbles: "split" alternates sides, "speaker" sits on the speaking character's side (cast a = left),
 * "right" stacks on the right, "top" spreads across the top.
 */
export const OVERLAY_SLOTS = {
  "hero-splash": { sfx: "bottom-left", bubbles: "split" },
  "dialogue-debate": { sfx: "bottom-middle", bubbles: "speaker" },
  "diagram-action": { sfx: "bottom-left", bubbles: "top" },
  "code-terminal": { sfx: "bottom-left", bubbles: "right" },
  cliffhanger: { sfx: "bottom-left", bubbles: "top" },
  epilogue: { sfx: "bottom-middle", bubbles: "speaker" },
};

const SCENES = {
  "hero-splash": heroSplash,
  "dialogue-debate": debate,
  "diagram-action": diagram,
  "code-terminal": terminal,
  cliffhanger,
  epilogue,
};

/**
 * Builds the background artwork for one panel.
 * @param {{ panelNumber: number, sceneType: string, caption: string, visualCue: { motif: string, focus: string, labels: string[], code?: string } }} panel
 * @param {{ look: string }[]} cast
 * @param {number} w
 * @param {number} h
 * @param {string} prefix unique id prefix for pattern defs
 * @returns {SceneNode}
 */
export function buildPanelArt(panel, cast, w, h, prefix) {
  const rand = rng(hashString(`${panel.panelNumber}:${panel.caption}:${panel.visualCue?.focus || ""}`));
  const scene = SCENES[panel.sceneType] || heroSplash;
  return n(
    "svg",
    { xmlns: "http://www.w3.org/2000/svg", viewBox: `0 0 ${w} ${h}`, width: w, height: h, preserveAspectRatio: "xMidYMid slice", class: "panel-art", role: "img", "aria-label": `${panel.sceneType} artwork: ${panel.visualCue?.focus || ""}` },
    [defs(prefix), n("rect", { x: 0, y: 0, width: w, height: h, fill: PAPER }), ...scene(w, h, panel, cast || [], prefix, rand)]
  );
}

/** Layout boxes for a 6-column manga grid. Returns pixel rects keyed by panel index. */
export function layoutPage(panels, pageW, gutter, rowH, rtl) {
  const colW = (pageW - gutter * 7) / 6;
  const rects = [];
  let row = 0;
  let col = 0;
  const occupied = new Map();
  const isFree = (r, c, cols, rows) => {
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) if (c + j > 5 || occupied.get(`${r + i}:${c + j}`)) return false;
    return true;
  };
  for (const p of panels) {
    const cols = Math.min(6, p.layoutSpan?.cols || 3);
    const rows = Math.min(3, p.layoutSpan?.rows || 1);
    while (!isFree(row, col, cols, rows)) {
      col += 1;
      if (col > 5) {
        col = 0;
        row += 1;
      }
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) occupied.set(`${row + i}:${col + j}`, true);
    const visualCol = rtl ? 6 - col - cols : col;
    rects.push({
      x: gutter + visualCol * (colW + gutter),
      y: gutter + row * (rowH + gutter),
      w: cols * colW + (cols - 1) * gutter,
      h: rows * rowH + (rows - 1) * gutter,
    });
    col += cols;
    if (col > 5) {
      col = 0;
      row += 1;
    }
  }
  return rects;
}
