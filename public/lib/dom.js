// Shared DOM helpers (createElement / createElementNS only).

export const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...(Node | string | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

/**
 * @param {string} tag
 * @param {Record<string, string | number>} [attrs]
 * @param {...(Node | string | null | undefined | false)} children
 */
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

/** Converts a comic-art scene graph ({ t, a, c, x }) into SVG DOM nodes. */
export function sceneToDom(node) {
  const n = document.createElementNS(SVG_NS, node.t);
  for (const [k, v] of Object.entries(node.a || {})) {
    if (k === "xmlns") continue;
    n.setAttribute(k, String(v));
  }
  if (node.x !== undefined) n.textContent = node.x;
  for (const c of node.c || []) n.append(sceneToDom(c));
  return n;
}

export function isFramed() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** ?embed=1 or framed: mark the document and report its height to the host page. */
export function initEmbedMode() {
  const params = new URLSearchParams(location.search);
  if (params.get("embed") !== "1" && !isFramed()) return false;
  document.documentElement.dataset.embed = "1";
  let raf = 0;
  let last = 0;
  const emit = () => {
    raf = 0;
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (height > 0 && height !== last) {
      last = height;
      window.parent.postMessage({ type: "aifocus:lab-height", height }, "*");
    }
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(emit);
  };
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(schedule);
    ro.observe(document.documentElement);
    ro.observe(document.body);
  }
  addEventListener("load", schedule);
  addEventListener("resize", schedule);
  document.addEventListener("toggle", schedule, true);
  schedule();
  return true;
}
