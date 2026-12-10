// Script for the generated trial pages (trials/<id>/). The page is complete without it;
// this adds the site map, archive filtering, citation copying and deep links to papers.
import { $, $$, fold, plural, copyText, toast, debounce, html, bindTips } from "./lib/util.js";
import { parseQuery, matches } from "./lib/search.js";
import { citePublication, bibtexPublication, citeFinding, bibtexFinding } from "./lib/present.js";

const data = JSON.parse($("#trial-data").textContent);
const project = { ...data.project, team: (data.team || []).map((name) => ({ person: { name } })) };
const sources = new Map(data.sources.map((s) => [s.id, s]));
const pubs = new Map(data.publications.map((p) => [p.id, { ...p, project }]));
const findings = new Map(data.evidence.map((e) => [e.id, { ...e, project, source: sources.get(e.source_id) || null }]));
const INITIAL = 10;

// ---------- Site map ----------
function initMap() {
  const el = $("#trial-map");
  const L = window.L;
  if (!el || !L) return;
  const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const at = [project.lat, project.lng];
  const map = L.map(el, { zoomControl: false, attributionControl: true, minZoom: 2, maxZoom: 17, scrollWheelZoom: false }).setView(at, 5);
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: "topright" }).addTo(map);
  const land = map.createPane("land");
  land.style.zIndex = 150;
  land.style.pointerEvents = "none";

  let outlines = null;
  let sat = false;
  const outlineStyle = () => (sat
    ? { color: "rgba(255,255,255,0.55)", weight: 0.7, fillOpacity: 0 }
    : { color: "#c3cec7", weight: 0.7, fillColor: "#fafbf8", fillOpacity: 1 });
  fetch("../../data/countries.geojson").then((r) => r.json()).then((geo) => {
    outlines = L.geoJSON(geo, { pane: "land", interactive: false, style: outlineStyle, attribution: "Natural Earth" }).addTo(map);
  }).catch(() => {});
  const gray = L.tileLayer(ESRI + "Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 17, maxNativeZoom: 16, attribution: "© Esri" });
  const imagery = L.tileLayer(ESRI + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 17, attribution: "Imagery © Esri, Maxar" });
  const refresh = () => {
    if (sat) { gray.remove(); imagery.addTo(map); } else { imagery.remove(); if (map.getZoom() >= 5) gray.addTo(map); else gray.remove(); }
    if (outlines) outlines.setStyle(outlineStyle());
  };
  map.on("zoomend", refresh);
  refresh();

  L.marker(at, {
    keyboard: false,
    icon: L.divIcon({ className: "mk-wrap", iconSize: [18, 18], iconAnchor: [9, 9], html: `<span class="mk cat-${project.category} is-selected"><span class="mk-dot"></span></span>` }),
  }).addTo(map);

  const toggle = document.createElement("div");
  toggle.className = "seg trial-map-seg";
  toggle.innerHTML = '<button type="button" data-base="plain" aria-pressed="true">Region</button><button type="button" data-base="satellite" aria-pressed="false">Site from above</button>';
  el.after(toggle);
  toggle.addEventListener("click", (e) => {
    const button = e.target.closest("[data-base]");
    if (!button) return;
    sat = button.dataset.base === "satellite";
    for (const b of $$("button", toggle)) b.setAttribute("aria-pressed", String(b === button));
    map.setView(at, sat ? 14 : 5);
    refresh();
  });
}

// ---------- Publication archive ----------
function initArchive() {
  const list = $("#pub-list");
  if (!list) return;
  const items = $$(".pub", list).map((el) => {
    const pub = pubs.get(el.dataset.pub) || {};
    return {
      el, pub, year: Number(el.dataset.year) || null,
      topics: (el.dataset.topics || "").split("|").filter(Boolean),
      text: fold([pub.title, (pub.authors || []).join(" "), pub.venue, pub.finding, pub.outcome, pub.doc_type, ...(pub.topics || []), ...(pub.crops || []), pub.year].join(" ")),
      authors: fold((pub.authors || []).join(" | ")),
    };
  });
  const state = { q: "", topic: "", type: "", verified: false, year: null, author: "", all: false };
  const params = new URLSearchParams(location.search);
  const q = $("#pub-q");
  const bars = $$(".yb", $("#pub-years"));

  function apply() {
    const query = parseQuery(state.q);
    const author = fold(state.author);
    const base = (it) => matches(it.text, query)
      && (!state.topic || it.topics.includes(state.topic))
      && (!state.type || it.el.dataset.type === state.type)
      && (!state.verified || it.el.dataset.status === "verified")
      && (!author || it.authors.includes(author));
    const beforeYear = items.filter(base);
    const shown = beforeYear.filter((it) => !state.year || it.year === state.year);
    const filtered = Boolean(state.q || state.topic || state.type || state.verified || state.year || state.author);
    const limit = filtered || state.all ? Infinity : INITIAL;

    const visible = new Set(shown.slice(0, limit));
    for (const it of items) it.el.hidden = !visible.has(it);

    // The year chart keeps every bar: full height is the archive, the solid part is what matches.
    const perYear = new Map();
    for (const it of beforeYear) perYear.set(it.year, (perYear.get(it.year) || 0) + 1);
    for (const bar of bars) {
      const total = Number(bar.dataset.n);
      const hit = perYear.get(Number(bar.dataset.year)) || 0;
      bar.dataset.hit = hit;
      const fill = bar.querySelector("b");
      if (fill) fill.style.height = total ? (hit / total) * 100 + "%" : "0";
      bar.setAttribute("aria-pressed", String(state.year === Number(bar.dataset.year)));
    }
    for (const chip of $$("#pub-authors [data-author]")) chip.setAttribute("aria-pressed", String(fold(chip.dataset.author) === author && Boolean(author)));

    $("#pub-count").textContent = filtered ? `${shown.length} of ${items.length} papers` : plural(items.length, "paper");
    $("#pub-clear").hidden = !filtered;
    $("#pub-empty").hidden = shown.length > 0;
    const more = $("#pub-more");
    more.hidden = filtered || shown.length <= INITIAL;
    more.textContent = state.all ? `Show only the latest ${INITIAL}` : `Show all ${items.length} papers`;

    const next = new URLSearchParams();
    if (state.q) next.set("q", state.q);
    if (state.topic) next.set("topic", state.topic);
    if (state.year) next.set("year", state.year);
    if (state.author) next.set("author", state.author);
    const query2 = next.toString();
    history.replaceState(null, "", location.pathname + (query2 ? "?" + query2 : "") + location.hash);
  }

  function reset() {
    Object.assign(state, { q: "", topic: "", type: "", verified: false, year: null, author: "" });
    q.value = "";
    $("#pub-topic").value = "";
    $("#pub-type").value = "";
    $("#pub-verified").checked = false;
  }

  q.addEventListener("input", debounce(() => { state.q = q.value.trim(); apply(); }, 120));
  $("#pub-topic").addEventListener("change", (e) => { state.topic = e.target.value; apply(); });
  $("#pub-type").addEventListener("change", (e) => { state.type = e.target.value; apply(); });
  $("#pub-verified").addEventListener("change", (e) => { state.verified = e.target.checked; apply(); });
  $("#pub-clear").addEventListener("click", () => { reset(); apply(); });
  $("#pub-more").addEventListener("click", () => { state.all = !state.all; apply(); if (!state.all) $("#publications").scrollIntoView(); });
  $("#pub-years").addEventListener("click", (e) => {
    const bar = e.target.closest(".yb");
    if (!bar || bar.disabled) return;
    const year = Number(bar.dataset.year);
    state.year = state.year === year ? null : year;
    apply();
  });
  document.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-author]");
    if (!chip) return;
    state.author = fold(state.author) === fold(chip.dataset.author) ? "" : chip.dataset.author;
    apply();
    if (!chip.closest("#publications")) $("#pub-filters").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  bindTips($("#pub-years"), ".yb", (bar) => {
    const total = Number(bar.dataset.n);
    const hit = Number(bar.dataset.hit ?? total);
    return html`<b>${bar.dataset.year}</b><span class="v">${hit === total ? plural(total, "paper") : `${hit} of ${plural(total, "paper")}`}</span>`;
  });

  // Search shortcut and the top-bar button both land in the archive search box.
  const focusSearch = () => { $("#pub-filters").scrollIntoView({ block: "center" }); q.focus({ preventScroll: true }); };
  $("#archive-search-open")?.addEventListener("click", focusSearch);
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(input|textarea|select)$/i.test(document.activeElement?.tagName || "")) { e.preventDefault(); focusSearch(); }
    if (e.key === "Escape" && document.activeElement === q) { q.blur(); }
  });

  // Deep links: ?q=, ?topic=, ?year=, ?author= and ?pub=<id>
  state.q = params.get("q") || "";
  q.value = state.q;
  if ([...$("#pub-topic").options].some((o) => o.value === params.get("topic"))) { state.topic = params.get("topic"); $("#pub-topic").value = state.topic; }
  state.year = Number(params.get("year")) || null;
  state.author = params.get("author") || "";
  const target = params.get("pub") || (location.hash.startsWith("#pub-") ? location.hash.slice(5) : "");
  if (target && pubs.has(target)) state.all = true;
  apply();
  if (target && pubs.has(target)) {
    const el = document.getElementById("pub-" + target);
    requestAnimationFrame(() => { el.scrollIntoView({ block: "center" }); el.classList.add("is-flash"); });
  }
}

// ---------- Citations ----------
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-cite], [data-cite-bib], [data-cite-pub], [data-cite-pub-bib]");
  if (!button) return;
  const d = button.dataset;
  let text = "";
  if (d.cite || d.citeBib) {
    const finding = findings.get(d.cite || d.citeBib);
    if (finding) text = d.cite ? citeFinding(finding, [...pubs.values()]) : bibtexFinding(finding, [...pubs.values()]);
  } else {
    const pub = pubs.get(d.citePub || d.citePubBib);
    if (pub) text = d.citePub ? citePublication(pub) : bibtexPublication(pub);
  }
  if (text) copyText(text).then((ok) => toast(ok ? "Citation copied" : "Could not copy. Select the text manually."));
});

// ---------- Section nav: mark the section in view ----------
function initSubnav() {
  const links = $$(".subnav a");
  const byId = new Map(links.map((a) => [a.getAttribute("href").slice(1), a]));
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const a of links) a.removeAttribute("aria-current");
      byId.get(entry.target.id)?.setAttribute("aria-current", "true");
    }
  }, { rootMargin: "-30% 0px -60% 0px" });
  for (const id of byId.keys()) { const el = document.getElementById(id); if (el) observer.observe(el); }
}

initMap();
initArchive();
initSubnav();
