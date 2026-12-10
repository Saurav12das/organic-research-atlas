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
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  arrow: '<path d="M3 8h10M9 4l4 4-4 4"/>',
  map: '<path d="M8 14s4.5-4.1 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.900 8 14 8 14Z"/><circle cx="8" cy="6.5" r="1.6"/>',
  evidence: '<path d="M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.500 11V6"/>',
  trials: '<path d="M2.500 4h7M5.500 8h8M3.500 12h6"/>',
  people: '<circle cx="6" cy="5.500" r="2.200"/><path d="M2 13c.4-2.200 2-3.400 4-3.400s3.600 1.200 4 3.400"/><circle cx="11.500" cy="6.200" r="1.700"/><path d="M11.300 9.600c1.500.1 2.500 1.100 2.800 2.900"/>',
  data: '<ellipse cx="8" cy="4.200" rx="5" ry="1.900"/><path d="M3 4.200v7.600c0 1 2.200 1.900 5 1.900s5-.9 5-1.900V4.200M3 8c0 1 2.200 1.900 5 1.900s5-.9 5-1.900"/>',
};
export function icon(name) {
  return raw(
    `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`
  );
}
