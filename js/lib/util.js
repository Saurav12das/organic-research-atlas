// Small shared helpers: safe HTML templating, text folding, formatting.

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

class Raw {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
}
/** Mark a string as already-safe HTML. */
export const raw = (text) => new Raw(String(text ?? ""));

function render(value) {
  if (value == null || value === false || value === true) return "";
  if (value instanceof Raw) return value.text;
  if (Array.isArray(value)) return value.map(render).join("");
  return esc(value);
}
/** Tagged template that escapes every interpolation unless it is `raw` or another `html` result. */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Raw(out);
}
export const setHTML = (el, content) => { el.innerHTML = render(content); };

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const slugify = (s) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export const uniq = (values) => [...new Set(values.filter((v) => v != null && v !== ""))];
export const sortAlpha = (values) => [...values].sort((a, b) => String(a).localeCompare(String(b)));
export const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + "s")}`;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function countBy(items, keyFn) {
  const counts = new Map();
  for (const item of items) {
    const keys = [].concat(keyFn(item) ?? []);
    for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

export function debounce(fn, ms = 150) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

export const safeUrl = (url) => (/^https?:\/\//i.test(url || "") ? url : "");

/** Proper minus sign and explicit plus for signed numbers. */
export function signed(n) {
  const abs = String(Math.abs(n));
  return n < 0 ? "−" + abs : n > 0 ? "+" + abs : abs;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-on"), 2200);
}

export function download(filename, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export const csvCell = (value) => {
  const s = Array.isArray(value) ? value.join("; ") : String(value ?? "");
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export const toCSV = (header, rows) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

// ---------- Shared tooltip (hover and keyboard focus) ----------
let tipEl;
function tip() {
  if (!tipEl) tipEl = document.getElementById("tooltip");
  return tipEl;
}
export function showTip(content, x, y) {
  const el = tip();
  if (!el) return;
  setHTML(el, content);
  el.hidden = false;
  const pad = 12;
  const rect = el.getBoundingClientRect();
  let left = x + 14;
  let top = y + 14;
  if (left + rect.width > innerWidth - pad) left = x - rect.width - 14;
  if (top + rect.height > innerHeight - pad) top = y - rect.height - 14;
  el.style.left = Math.max(pad, left) + "px";
  el.style.top = Math.max(pad, top) + "px";
}
export function hideTip() {
  const el = tip();
  if (el) el.hidden = true;
}
/**
 * Delegate tooltips for any descendant matching `selector`.
 * `contentFor(target)` returns html`` content or null.
 */
export function bindTips(root, selector, contentFor) {
  const show = (target, x, y) => {
    const content = contentFor(target);
    if (content) showTip(content, x, y); else hideTip();
  };
  root.addEventListener("pointermove", (e) => {
    const target = e.target.closest?.(selector);
    if (target && root.contains(target)) show(target, e.clientX, e.clientY); else hideTip();
  });
  root.addEventListener("pointerleave", hideTip);
  root.addEventListener("focusin", (e) => {
    const target = e.target.closest?.(selector);
    if (!target) return;
    const r = target.getBoundingClientRect();
    show(target, r.left + r.width / 2, r.bottom);
  });
  root.addEventListener("focusout", hideTip);
}

// ---------- Icons (16px stroke set) ----------
const ICONS = {
  search: '<circle cx="7" cy="7" r="4.6"/><path d="m10.6 10.6 3.2 3.2"/>',
  back: '<path d="M9.5 3.5 5 8l4.5 4.5"/>',
  close: '<path d="m4 4 8 8M12 4l-8 8"/>',
  link: '<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.6.6"/><path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.6-.6"/>',
  fit: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  check: '<path d="m3.5 8.5 3 3 6-7"/>',
  download: '<path d="M8 2.5v8M4.8 7.6 8 10.8l3.2-3.2M3 13.5h10"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  arrow: '<path d="M3 8h10M9 4l4 4-4 4"/>',
  map: '<path d="M8 14s4.5-4.1 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.900 8 14 8 14Z"/><circle cx="8" cy="6.5" r="1.6"/>',
  evidence: '<path d="M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.500 11V6"/>',
  trials: '<path d="M2.500 4h7M5.500 8h8M3.500 12h6"/>',
  people: '<circle cx="6" cy="5.500" r="2.200"/><path d="M2 13c.4-2.200 2-3.400 4-3.400s3.600 1.200 4 3.400"/><circle cx="11.500" cy="6.200" r="1.700"/><path d="M11.300 9.600c1.500.1 2.500 1.100 2.800 2.900"/>',
  sprout: '<path d="M8 13.5V7"/><path d="M8 7c0-2.200-1.500-3.700-4-3.800 0 2.400 1.600 3.800 4 3.800Z"/><path d="M8 9.200c0-1.900 1.300-3.200 3.800-3.300 0 2.100-1.500 3.300-3.800 3.300Z"/>',
  layers: '<path d="M2.500 5.500 8 3l5.500 2.500L8 8 2.500 5.500Z"/><path d="m2.500 8.300 5.500 2.500 5.500-2.500M2.500 11l5.500 2.500 5.500-2.500"/>',
  heart: '<path d="M8 13.200S2.800 10 2.800 6.300A2.800 2.800 0 0 1 8 4.900a2.800 2.800 0 0 1 5.200 1.400C13.200 10 8 13.200 8 13.200Z"/>',
  coin: '<circle cx="8" cy="8" r="5.500"/><path d="M9.800 6.300c-.3-.6-1-.9-1.800-.9-1 0-1.800.5-1.800 1.300 0 1.800 3.700.9 3.700 2.700 0 .8-.8 1.300-1.900 1.300-.9 0-1.600-.4-1.900-1M8 4.400v1M8 10.700v.9"/>',
  cycle: '<path d="M13 8a5 5 0 0 1-8.600 3.500M3 8a5 5 0 0 1 8.600-3.500"/><path d="M11.700 2.400v2.300H9.400M4.300 13.600v-2.300h2.300"/>',
  bug: '<ellipse cx="8" cy="9.200" rx="2.900" ry="3.700"/><path d="M8 5.500V3.800M6.300 3.200l.9 1.300M9.700 3.200l-.9 1.300M5.100 8.300H2.800M13.200 8.300h-2.300M5.300 10.800l-1.900 1.100M10.700 10.800l1.900 1.100"/>',
  flask: '<path d="M6.300 2.500h3.400M7 2.500v3.700L3.700 12a1 1 0 0 0 .9 1.500h6.800a1 1 0 0 0 .9-1.500L9 6.200V2.500"/><path d="M5.200 9.600h5.600"/>',
  leaf: '<path d="M3.200 12.800c0-5.300 3.400-9.200 9.600-9.600.3 5.800-3.100 9.600-8.600 9.600"/><path d="M3.200 12.800c1.900-2.900 4.300-4.800 6.700-6.200"/>',
  cloud: '<path d="M4.6 12.5h6.9a2.7 2.7 0 0 0 .3-5.4 3.7 3.7 0 0 0-7.1-.6 3 3 0 0 0-.1 6Z"/>',
  mail: '<rect x="2.5" y="3.8" width="11" height="8.4"/><path d="m2.8 4.3 5.2 4.3 5.2-4.3"/>',
  info: '<circle cx="8" cy="8" r="5.700"/><path d="M8 7.300v3.500M8 5.200v.1"/>',
  alert: '<path d="M8 2.700 14 13H2L8 2.700Z"/><path d="M8 6.700v2.900M8 11.300v.1"/>',
  scale: '<path d="M8 2.500v11M4.500 13.500h7M3 5h10"/><path d="m3 5-1.500 3.800a1.700 1.700 0 0 0 3 0L3 5ZM13 5l-1.500 3.800a1.700 1.700 0 0 0 3 0L13 5Z"/>',
  book: '<path d="M8 4.200C6.700 3.300 5 3 3 3v9c2 0 3.700.3 5 1.200 1.300-.9 3-1.200 5-1.200V3c-2 0-3.700.3-5 1.200ZM8 4.200v9"/>',
  clock: '<circle cx="8" cy="8" r="5.700"/><path d="M8 4.800V8l2.200 1.500"/>',
  globe: '<circle cx="8" cy="8" r="5.700"/><path d="M2.300 8h11.400M8 2.300c1.700 1.600 2.500 3.500 2.500 5.700S9.700 12.100 8 13.700C6.300 12.100 5.500 10.200 5.500 8S6.300 3.900 8 2.300Z"/>',
  data: '<ellipse cx="8" cy="4.200" rx="5" ry="1.900"/><path d="M3 4.200v7.600c0 1 2.200 1.900 5 1.900s5-.9 5-1.900V4.200M3 8c0 1 2.200 1.900 5 1.900s5-.9 5-1.900"/>',
};
export function icon(name) {
  return raw(
    `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`
  );
}
