// Popups: a dialog for one record opened in place, and small definitions for marked terms.
import { html, setHTML, icon } from "./util.js";
import { GLOSSARY } from "./present.js";

let dialog;
let lastFocus = null;

function ensureDialog() {
  if (dialog) return dialog;
  dialog = document.getElementById("pop");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "pop";
    dialog.className = "pop";
    document.body.appendChild(dialog);
  }
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog || e.target.closest("[data-pop-close]")) closeDialog();
  });
  dialog.addEventListener("close", () => { lastFocus?.focus?.(); lastFocus = null; });
  return dialog;
}

/** Show `content` (an html`` result) in the shared dialog. */
export function openDialog(content, { label = "Details", kicker = "" } = {}) {
  const el = ensureDialog();
  lastFocus = document.activeElement;
  el.setAttribute("aria-label", label);
  setHTML(el, html`<div class="pop-bar">
      <span class="kicker">${kicker}</span>
      <button type="button" class="icon-btn" data-pop-close aria-label="Close">${icon("close")}</button>
    </div>
    <div class="pop-body">${content}</div>`);
  if (!el.open) el.showModal();
  el.querySelector(".pop-body").scrollTop = 0;
}

export function closeDialog() {
  if (dialog?.open) dialog.close();
}
export const dialogOpen = () => Boolean(dialog?.open);

// ---------- Term definitions ----------
let popover;
let anchor = null;

function closeTerm() {
  if (popover) popover.hidden = true;
  anchor?.setAttribute("aria-expanded", "false");
  anchor = null;
}

function openTerm(el) {
  const entry = GLOSSARY[el.dataset.term];
  if (!entry) return;
  if (!popover) {
    popover = document.createElement("div");
    popover.className = "popover";
    popover.setAttribute("role", "note");
    popover.id = "term-popover";
  }
  // Inside a modal dialog only the dialog's own subtree is on the top layer.
  const host = el.closest("dialog[open]") || document.body;
  if (popover.parentNode !== host) host.appendChild(popover);
  setHTML(popover, html`<b>${entry.term}</b><p>${entry.text}</p>`);
  popover.hidden = false;
  anchor = el;
  el.setAttribute("aria-expanded", "true");
  el.setAttribute("aria-describedby", popover.id);

  const r = el.getBoundingClientRect();
  const box = popover.getBoundingClientRect();
  const pad = 10;
  let left = Math.min(Math.max(pad, r.left), innerWidth - box.width - pad);
  let top = r.bottom + 8;
  if (top + box.height > innerHeight - pad) top = Math.max(pad, r.top - box.height - 8);
  popover.style.left = left + "px";
  popover.style.top = top + "px";
}

/** Wire every `[data-term]` on the page. Call once. */
export function bindTerms() {
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.("[data-term]");
    if (el) {
      e.preventDefault();
      if (anchor === el) closeTerm(); else { closeTerm(); openTerm(el); }
      return;
    }
    if (anchor && !e.target.closest?.(".popover")) closeTerm();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && anchor) { e.stopPropagation(); closeTerm(); } }, true);
  addEventListener("scroll", () => { if (anchor) closeTerm(); }, { passive: true, capture: true });
  addEventListener("resize", closeTerm);
}
