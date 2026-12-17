// Entry point: loads the data, routes between views, and owns the global search.
import { $, $$, html, setHTML, copyText, toast, debounce, plural } from "./lib/util.js";
import { loadAtlas, CATEGORIES } from "./lib/store.js";
import { parseQuery, matches, mark } from "./lib/search.js";
import { citeFinding, bibtexFinding, citePublication, bibtexPublication, estimateParts, findingBlock } from "./lib/present.js";
import { openDialog, closeDialog, dialogOpen, bindTerms } from "./lib/popup.js";
import { seriesFigure, bindSeries } from "./lib/series.js";
import { startAnalytics, trackView } from "./lib/analytics.js";

const VIEWS = {
  atlas: { title: "", load: () => import("./views/map.js") },
  evidence: { title: "Evidence", load: () => import("./views/evidence.js") },
  connections: { title: "Connections", load: () => import("./views/connections.js") },
  trials: { title: "Trials", load: () => import("./views/trials.js") },
  network: { title: "People", load: () => import("./views/people.js") },
  programs: { title: "Programs", load: () => import("./views/programs.js") },
  admin: { title: "Admin", load: () => import("./views/admin.js") },
  graph: { title: "Knowledge graph", load: () => import("./views/graph.js") },
  data: { title: "Data", load: () => import("./views/data.js") },
  contribute: { title: "Add a study", load: () => import("./views/contribute.js") },
  about: { title: "About and contact", load: () => import("./views/about.js") },
};
const SITE = "Organic Research Atlas";

let atlas;
const mounted = new Map();
let current = null;

// ---------- Routing ----------
// Back from a sign-in or confirmation email, Supabase puts the session (or why it failed) in the
// address. Only the Programs view reads it, so a link that lands anywhere else on the site, such
// as the bare Site URL, is sent there with it intact.
function routeAuthReturn() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(location.search);
  const fromEmail = hash.has("access_token") || hash.has("error_description") || query.has("error_description");
  if (!fromEmail || query.get("view") === "programs" || query.get("view") === "admin") return;
  const keep = new URLSearchParams();
  keep.set("view", "programs");
  for (const key of ["error", "error_code", "error_description"]) if (query.has(key)) keep.set(key, query.get(key));
  history.replaceState(null, "", location.pathname + "?" + keep + location.hash);
}

function readLocation() {
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (!params.get("trial") && hash.get("trial")) params.set("trial", hash.get("trial"));
  let view = params.get("view");
  if (!VIEWS[view]) view = "atlas";
  params.delete("view");
  return { view, params };
}

function buildURL(view, params) {
  const out = new URLSearchParams();
  if (view !== "atlas") out.set("view", view);
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === "" || value === false) continue;
    out.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  const query = out.toString().replace(/%2C/g, ",");
  return location.pathname + (query ? "?" + query : "");
}

export const route = {
  /** Navigate to a view with a fresh set of params. */
  go(view, params = {}, { replace = false } = {}) {
    const url = buildURL(view, params);
    if (replace) history.replaceState(null, "", url); else history.pushState(null, "", url);
    return apply();
  },
  /** Mirror the current view's state in the URL without re-rendering. */
  sync(params) {
    if (!current) return;
    history.replaceState(null, "", buildURL(current, params));
  },
  /** Like sync, but adds a history entry so Back returns to the previous state. */
  push(params) {
    if (!current) return;
    history.pushState(null, "", buildURL(current, params));
  },
};

async function apply() {
  const { view, params } = readLocation();
  const changed = view !== current;
  current = view;

  for (const name of Object.keys(VIEWS)) $("#view-" + name).hidden = name !== view;
  for (const link of $$("[data-nav]")) {
    if (link.closest(".nav, .tabbar")) {
      if (link.dataset.nav === view) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    }
  }
  document.title = VIEWS[view].title ? `${VIEWS[view].title} · ${SITE}` : SITE;
  if (changed) { window.scrollTo(0, 0); trackView(view); }

  if (!mounted.has(view)) {
    const module = await VIEWS[view].load();
    mounted.set(view, module.mount({ atlas, route, root: $("#view-" + view) }));
  }
  if (current === view) mounted.get(view).show(params);
}

// ---------- A finding opened in place ----------
function openFinding(id) {
  const e = atlas.evidence.find((item) => item.id === id);
  if (!e) return;
  const linked = atlas.series.filter((s) => s.evidence_id === e.id);
  openDialog(html`
    <div class="pop-trial"><b>${e.project.name}</b><span>${e.project.place} · ${e.project.span.long}</span></div>
    ${findingBlock(e, { showTrial: false, idPrefix: "pop-", showSeries: false })}
    ${linked.length ? html`<h3 class="pop-sub">The numbers behind it</h3><div class="series-grid">${linked.map((s) => seriesFigure(s))}</div>` : ""}
    <div class="pop-actions">
      <a class="btn btn-primary" href="?view=evidence&finding=${e.id}" data-nav="evidence">Show in the evidence list</a>
      <a class="btn" href="?trial=${e.project.id}" data-trial="${e.project.id}">Open the study</a>
      ${e.project.page_url ? html`<a class="btn" href="${e.project.page_url}">Full trial page</a>` : ""}
    </div>`, { label: e.outcome, kicker: `Finding · ${e.outcome_domain}` });
}

function openSeries(id) {
  const s = atlas.series.find((item) => item.id === id);
  if (!s) return;
  openDialog(html`
    <div class="pop-trial"><b>${s.project.name}</b><span>${s.project.place} · ${s.project.span.long}</span></div>
    <div class="series-grid series-grid--one">${seriesFigure(s)}</div>
    <div class="pop-actions">
      <a class="btn btn-primary" href="?view=evidence#ev-series" data-nav="evidence">All results by system</a>
      <a class="btn" href="?trial=${s.project.id}" data-trial="${s.project.id}">Open the study</a>
      ${s.project.page_url ? html`<a class="btn" href="${s.project.page_url}#results">Full trial page</a>` : ""}
    </div>`, { label: s.measure, kicker: `Results by system · ${s.outcome_domain}` });
}

// ---------- Global delegated actions ----------
function onDocumentClick(event) {
  if (event.defaultPrevented) return;
  const plain = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

  const finding = event.target.closest("[data-open-finding]");
  if (finding && plain) {
    event.preventDefault();
    openFinding(finding.dataset.openFinding);
    return;
  }
  const seriesButton = event.target.closest("[data-open-series]");
  if (seriesButton && plain) {
    event.preventDefault();
    openSeries(seriesButton.dataset.openSeries);
    return;
  }
  // A link inside the dialog leaves it.
  if (plain && dialogOpen() && event.target.closest("#pop a[data-nav], #pop [data-trial]")) closeDialog();

  const cite = event.target.closest("[data-cite], [data-cite-bib], [data-cite-pub], [data-cite-pub-bib]");
  if (cite) {
    event.preventDefault();
    let text = "";
    if (cite.dataset.cite || cite.dataset.citeBib) {
      const finding = atlas.evidence.find((e) => e.id === (cite.dataset.cite || cite.dataset.citeBib));
      if (finding) text = cite.dataset.cite ? citeFinding(finding, atlas.publications) : bibtexFinding(finding, atlas.publications);
    } else {
      const pub = atlas.publications.find((p) => p.id === (cite.dataset.citePub || cite.dataset.citePubBib));
      if (pub) text = cite.dataset.citePub ? citePublication(pub) : bibtexPublication(pub);
    }
    if (text) copyText(text).then((ok) => toast(ok ? "Citation copied" : "Could not copy. Select the text manually."));
    return;
  }

  if (!plain) return;
  const trial = event.target.closest("[data-trial]");
  if (trial && atlas.projects.has(trial.dataset.trial)) {
    event.preventDefault();
    route.go("atlas", { trial: trial.dataset.trial });
    return;
  }
  const person = event.target.closest("[data-person]");
  if (person && atlas.people.has(person.dataset.person)) {
    event.preventDefault();
    route.go("network", { person: person.dataset.person });
    return;
  }
  const nav = event.target.closest("a[data-nav]");
  if (nav && VIEWS[nav.dataset.nav]) {
    event.preventDefault();
    const [target, anchor] = nav.getAttribute("href").split("#");
    const params = Object.fromEntries(new URLSearchParams(target.split("?")[1] || ""));
    delete params.view;
    const done = route.go(nav.dataset.nav, params);
    // A link may point at one section of a view.
    if (anchor) Promise.resolve(done).then(() => requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: "start" })));
  }
}

// ---------- Global search ----------
const SEARCH_SUGGESTIONS = ["soil carbon", "AMF", "drought", "nitrogen", "yield", "pesticide", "Rodale", "DOK"];
let searchItems = [];
let searchIndex = -1;

function runSearch(text) {
  const query = parseQuery(text);
  const box = $("#search-results");
  if (!query) {
    searchItems = [];
    setHTML(box, html`<div class="search-hint">
      Search across ${plural(atlas.projectList.length, "study", "studies")}, ${plural(atlas.evidence.length, "finding")},
      ${plural(atlas.peopleList.length, "researcher")} and ${plural(atlas.publications.length, "archived paper")}.
      Agronomy shorthand works: <b>AMF</b> also finds mycorrhizal fungi, <b>SOC</b> finds soil organic carbon.
      <div class="chips">${SEARCH_SUGGESTIONS.map((s) => html`<button type="button" class="chip" data-suggest="${s}">${s}</button>`)}</div>
    </div>`);
    return;
  }
  const groups = [
    {
      label: "Studies",
      rows: atlas.projectList.filter((p) => matches(p.text, query)).slice(0, 6).map((p) => ({
        title: p.name, sub: `${p.place} · ${p.span.long}`, tag: CATEGORIES[p.cat].label,
        open: () => route.go("atlas", { trial: p.id }),
      })),
    },
    {
      label: "Findings",
      rows: atlas.evidence.filter((e) => matches(e.text, query)).slice(0, 6).map((e) => ({
        title: e.outcome, sub: `${e.project.short} · ${e.year || ""} · ${e.outcome_domain}`,
        tag: estimateParts(e)?.value || "", open: () => route.go("evidence", { finding: e.id }),
      })),
    },
    {
      label: "People",
      rows: atlas.peopleList.filter((r) => matches(r.text, query)).slice(0, 5).map((r) => ({
        title: r.name, sub: r.institutions.join(" · "), tag: r.credits.map((c) => c.project.short).join(", "),
        open: () => route.go("network", { person: r.id }),
      })),
    },
    {
      label: "Archived papers",
      rows: atlas.publications.filter((p) => matches(p.text, query)).slice(0, 8).map((p) => ({
        title: p.title, sub: `${(p.authors || []).slice(0, 3).join("; ")}${(p.authors || []).length > 3 ? " et al." : ""} · ${p.venue || p.doc_type}`,
        tag: p.year || "", open: () => { location.href = `${p.project.page_url || ""}?pub=${encodeURIComponent(p.id)}#publications`; },
      })),
    },
  ].filter((g) => g.rows.length);

  searchItems = groups.flatMap((g) => g.rows);
  searchIndex = searchItems.length ? 0 : -1;
  if (!searchItems.length) {
    setHTML(box, html`<div class="search-hint">Nothing matches <b>${text}</b>. Try a crop, a practice, a country or a researcher's name.</div>`);
    return;
  }
  let i = 0;
  setHTML(box, html`${query.notes.length ? html`<div class="search-group">Also searching ${query.notes.join("; ")}</div>` : ""}
    ${groups.map((g) => html`<div class="search-group">${g.label}</div>
      ${g.rows.map((row) => html`<button type="button" class="search-item" role="option" data-i="${i}" aria-selected="${i++ === 0}">
        <b>${mark(row.title, query)}</b><small>${row.sub}</small><em>${row.tag}</em>
      </button>`)}`)}`);
}

function moveSearch(delta) {
  if (!searchItems.length) return;
  searchIndex = (searchIndex + delta + searchItems.length) % searchItems.length;
  for (const el of $$(".search-item")) {
    const on = Number(el.dataset.i) === searchIndex;
    el.setAttribute("aria-selected", on);
    if (on) el.scrollIntoView({ block: "nearest" });
  }
}

function openSearch(prefill = "") {
  const dialog = $("#search-dialog");
  if (!dialog.open) dialog.showModal();
  const input = $("#search-input");
  input.value = prefill;
  runSearch(prefill);
  input.focus();
}

function closeSearch() {
  const dialog = $("#search-dialog");
  if (dialog.open) dialog.close();
}

function bindSearch() {
  const dialog = $("#search-dialog");
  const input = $("#search-input");
  $("#search-open").addEventListener("click", () => openSearch());
  $("#search-close").addEventListener("click", closeSearch);
  input.addEventListener("input", debounce(() => runSearch(input.value), 80));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); moveSearch(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveSearch(-1); }
    else if (e.key === "Enter" && searchItems[searchIndex]) { e.preventDefault(); closeSearch(); searchItems[searchIndex].open(); }
    // A search field swallows the first Escape to clear itself; close the dialog straight away instead.
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) return closeSearch();
    const suggestion = e.target.closest("[data-suggest]");
    if (suggestion) { input.value = suggestion.dataset.suggest; runSearch(input.value); input.focus(); return; }
    const item = e.target.closest(".search-item");
    if (item) { closeSearch(); searchItems[Number(item.dataset.i)]?.open(); }
  });
  document.addEventListener("keydown", (e) => {
    const typing = /^(input|textarea|select)$/i.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openSearch(); }
    else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); openSearch(); }
  });
}

// ---------- Program sign-in, in the top bar ----------
// Shown only when js/config.js names a Supabase project. Whether someone is signed in is
// read from the saved session, so the sign-in library is not loaded on every page.
function bindAccount() {
  const link = $("#account-link");
  const sb = (globalThis.ATLAS_CONFIG || {}).supabase || {};
  if (!link || !sb.url || !sb.anonKey) return;
  const label = $("#account-label");
  const show = (signedIn) => {
    label.textContent = signedIn ? "Your programs" : "Sign in";
    link.classList.toggle("is-in", signedIn);
  };
  let saved = false;
  try { saved = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch { /* private mode */ }
  show(saved);
  link.hidden = false;
  addEventListener("atlas:user", (e) => show(Boolean(e.detail)));
}

// ---------- Boot ----------
async function boot() {
  try {
    atlas = await loadAtlas();
  } catch (error) {
    setHTML($("#main"), html`<div class="page"><div class="empty"><strong>The atlas data did not load.</strong>${error.message} Reload the page, or open <a href="data/atlas.json">data/atlas.json</a> directly.</div></div>`);
    return;
  }
  document.addEventListener("click", onDocumentClick);
  bindTerms();
  bindSeries(document.body, (id) => atlas.series.find((s) => s.id === id));
  bindSearch();
  bindAccount();
  startAnalytics();
  routeAuthReturn();
  addEventListener("popstate", apply);
  await apply();
}

boot();
