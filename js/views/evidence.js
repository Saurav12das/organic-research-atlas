// Evidence view: every structured finding, summarised first, then listed in full.
import { $, html, setHTML, plural, debounce, countBy, bindTips, download, toCSV, safeUrl, signed } from "../lib/util.js";
import { parseQuery, matches, mark } from "../lib/search.js";
import { findingBlock, estimateParts, PUB_STATUS } from "../lib/present.js";
import { rowChart, rankBars, niceTicks, seqStep } from "../lib/charts.js";

// Short reading notes shown above a group of findings.
const DOMAIN_NOTES = {
  "Soil carbon & quality":
    "Organic systems that receive composted manure or rotate with cover crops often gain soil organic carbon near the surface. Sampling deeper, or correcting to equivalent soil mass, can shrink or reverse a surface-only gain. Check depth, correction method and fertility source before setting two trials side by side.",
  "Crop yield":
    "Reported yield gaps differ widely with the conversion phase, how nitrogen is supplied, weed pressure and the crop. A figure from conversion years says little about an established rotation.",
  "Human health & biomarkers":
    "The randomized school-meal trial measured exposure biomarkers over weeks. The cohort results are associations: diets were self-reported, and people who choose organic food differ from others in ways that adjustment only partly removes.",
};
const LEGACY_BRIEFS = { "soil-carbon": "Soil carbon & quality", yields: "Crop yield", health: "Human health & biomarkers" };
const SHORT_DOMAIN = {
  "Soil carbon & quality": "Soil carbon & quality",
  "Human health & biomarkers": "Human health",
  "Pest & weed ecology": "Pests & weeds",
};
const AXES = {
  practices: { label: "Practice", get: (p) => p.practices },
  crops: { label: "Crop", get: (p) => p.crops },
  climate_zone: { label: "Climate zone", get: (p) => p.climate_zone },
  soil_group: { label: "Soil group", get: (p) => p.soil_group },
  design: { label: "Study type", get: (p) => p.design },
  country: { label: "Country", get: (p) => p.country },
};
const GROUPS = { domain: "Group by outcome", study: "Group by study", year: "Newest first" };

export function mount({ atlas, route, root }) {
  const el = $("#evidence-root", root);
  const state = { q: "", domain: "", quant: false, group: "domain", axis: "practices", attr: null };
  const byId = new Map(atlas.evidence.map((e) => [e.id, e]));

  setHTML(el, html`
    <header class="page-head">
      <h1>Evidence</h1>
      <p class="page-sub">${plural(atlas.evidence.length, "finding")} from ${plural(atlas.projectList.length, "study", "studies")}.
        Each is one published comparison, kept on the scale its authors reported and shown with its main caveat. Nothing here is pooled.</p>
    </header>
    <div class="filterbar">
      <label class="search-field">
        <span class="sr-only">Search findings and archived papers</span>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="m10.6 10.6 3.2 3.2"/></svg>
        <input type="search" class="field" id="ev-q" placeholder="Search findings and papers: AMF, nitrate, drought…" autocomplete="off">
      </label>
      <label class="check"><input type="checkbox" id="ev-quant"> Only findings with an effect size</label>
      <div class="chips" id="ev-active"></div>
      <span class="filterbar-count" id="ev-count" role="status"></span>
    </div>
    <p class="note-line" id="ev-note" hidden></p>

    <section class="block block-flush" aria-label="Summary">
      <div class="overview">
        <figure class="chart">
          <figcaption><h3>Findings by outcome</h3><p>Select an outcome to filter the page.</p></figcaption>
          <div id="ev-domains"></div>
        </figure>
        <figure class="chart" id="ev-pct-fig">
          <figcaption><h3>Percent difference from the comparator</h3><p>Organic system relative to its comparison arm. Zero is no difference.</p></figcaption>
          <div id="ev-pct"></div>
        </figure>
        <figure class="chart" id="ev-ratio-fig">
          <figcaption><h3>Ratios with 95% confidence intervals</h3><p>Below 1, the outcome was lower with the organic diet. Log scale.</p></figcaption>
          <div id="ev-ratio"></div>
        </figure>
      </div>
      <p class="chart-note">Rows differ in crop, outcome, duration and study design. Read each on its own and do not average across them. Select a row to jump to the full finding.</p>
    </section>

    <section class="block">
      <div class="block-head">
        <h2 id="ev-title">Findings</h2>
        <div class="block-tools">
          <label><span class="sr-only">Arrange findings</span>
            <select class="select" id="ev-group">${Object.entries(GROUPS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
          </label>
          <button type="button" class="btn" id="ev-export">Download as CSV</button>
        </div>
      </div>
      <div id="ev-findings" class="findings-wide"></div>
    </section>

    <section class="block" id="ev-archive-block" hidden>
      <div class="block-head">
        <div><h2 id="ev-archive-title">Archived papers</h2>
        <p>Matches from trial bibliographies. These are catalogue records, not structured comparisons; the badge says how each was checked.</p></div>
      </div>
      <ul class="pub-list" id="ev-archive"></ul>
    </section>

    <section class="block">
      <div class="block-head">
        <div><h2>Where the evidence is thin</h2>
        <p>Findings counted by outcome and by a property of the study behind them. An empty cell is a gap in this index, which may or may not be a gap in the literature. Select a cell to filter.</p></div>
        <div class="block-tools">
          <label><span class="sr-only">Rows show</span>
            <select class="select" id="ev-axis">${Object.entries(AXES).map(([k, v]) => html`<option value="${k}">Rows: ${v.label.toLowerCase()}</option>`)}</select>
          </label>
        </div>
      </div>
      <div class="table-scroll"><table class="matrix" id="ev-matrix"></table></div>
    </section>`);

  const NONE = "Not recorded";
  const attrValues = (e, axis) => {
    const values = [].concat(AXES[axis].get(e.project) ?? []).filter(Boolean);
    return values.length ? values : [NONE];
  };
  const pass = (e, query, { domain = true, attr = true } = {}) =>
    matches(e.text, query) &&
    (!state.quant || e.estimate != null) &&
    (!domain || !state.domain || e.outcome_domain === state.domain) &&
    (!attr || !state.attr || attrValues(e, state.attr.axis).includes(state.attr.value));

  function render() {
    const query = parseQuery(state.q);
    const items = atlas.evidence.filter((e) => pass(e, query));

    // Filter summary
    const total = atlas.evidence.length;
    $("#ev-count").textContent = items.length === total ? `${total} findings` : `${items.length} of ${total} findings`;
    setHTML($("#ev-active"), [
      state.domain ? html`<button type="button" class="chip" aria-pressed="true" data-clear="domain">${state.domain} ×</button>` : "",
      state.attr ? html`<button type="button" class="chip" aria-pressed="true" data-clear="attr">${AXES[state.attr.axis].label}: ${state.attr.value} ×</button>` : "",
    ]);
    const note = $("#ev-note");
    note.hidden = !query?.notes.length;
    if (query?.notes.length) note.textContent = `Also searching related terms: ${query.notes.join("; ")}.`;

    // Outcome bars: counted with every filter except the outcome itself
    const domainCounts = countBy(atlas.evidence.filter((e) => pass(e, query, { domain: false })), (e) => e.outcome_domain);
    const domains = [...domainCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    setHTML($("#ev-domains"), domains.length
      ? rankBars(domains.map(([key, n]) => ({ key, label: SHORT_DOMAIN[key] || key, n })), { active: state.domain, attr: "data-domain" })
      : html`<p class="muted">No findings match.</p>`);

    renderCharts(items);
    renderFindings(items, query);
    renderArchive(query);
    renderMatrix(query);
  }

  function renderCharts(items) {
    const pct = items.filter((e) => e.scale === "pct").sort((a, b) => a.estimate - b.estimate);
    const ratio = items.filter((e) => e.scale === "ratio").sort((a, b) => a.estimate - b.estimate);
    const sub = (e) => [e.project.short, e.year, e.measure && !/^percent difference$/i.test(e.measure) && e.scale === "pct" ? e.measure.toLowerCase() : null,
      e.scale === "ratio" ? e.measure : null].filter(Boolean).join(" · ");

    $("#ev-pct-fig").hidden = !pct.length;
    if (pct.length) {
      const values = pct.map((e) => e.estimate);
      const { lo, hi, ticks } = niceTicks(Math.min(0, ...values), Math.max(0, ...values), 4);
      setHTML($("#ev-pct"), rowChart({
        kind: "bar",
        rows: pct.map((e) => ({ id: e.id, label: e.outcome, sub: sub(e), value: e.estimate, text: signed(e.estimate) + "%" })),
        scale: { min: lo, max: hi, ticks, baseline: 0, format: (t) => (t === 0 ? "0" : signed(t) + "%") },
      }));
    }
    $("#ev-ratio-fig").hidden = !ratio.length;
    if (ratio.length) {
      const min = Math.min(...ratio.map((e) => e.ci95_low ?? e.estimate)) * 0.8;
      const max = Math.max(1, ...ratio.map((e) => e.ci95_high ?? e.estimate)) * 1.3;
      const ticks = [0.05, 0.1, 0.25, 0.5, 1, 2, 4].filter((t) => t >= min && t <= max);
      setHTML($("#ev-ratio"), rowChart({
        kind: "interval",
        rows: ratio.map((e) => ({
          id: e.id, label: e.outcome, sub: sub(e), value: e.estimate, lo: e.ci95_low, hi: e.ci95_high,
          text: e.ci95_low != null ? `${e.estimate} (${e.ci95_low}–${e.ci95_high})` : String(e.estimate),
        })),
        scale: { min, max, ticks, log: true, baseline: 1, format: (t) => String(t) },
      }));
    }
    $(".chart-note", el).hidden = !pct.length && !ratio.length;
  }

  function renderFindings(items, query) {
    $("#ev-title").textContent = state.domain ? `Findings on ${state.domain.toLowerCase()}` : "Findings";
    const box = $("#ev-findings");
    if (!items.length) {
      setHTML(box, html`<div class="empty"><strong>No finding matches.</strong>Clear a filter, or try a related term such as a crop or a practice.
        <p style="margin-top:10px"><button type="button" class="btn" data-clear="all">Clear all filters</button></p></div>`);
      return;
    }
    const byYear = (a, b) => (b.year || 0) - (a.year || 0) || a.project.name.localeCompare(b.project.name);
    if (state.group === "year") {
      setHTML(box, [...items].sort(byYear).map((e) => findingBlock(e, { query })));
      return;
    }
    const groups = new Map();
    for (const e of items) {
      const key = state.group === "study" ? e.project.id : e.outcome_domain;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(e);
    }
    const ordered = [...groups].sort((a, b) => state.group === "study"
      ? atlas.projects.get(a[0]).span.start - atlas.projects.get(b[0]).span.start
      : b[1].length - a[1].length || a[0].localeCompare(b[0]));
    setHTML(box, ordered.map(([key, list]) => {
      const project = state.group === "study" ? atlas.projects.get(key) : null;
      return html`<div class="group">
        <div class="group-head">
          <h3>${project ? html`<a href="?trial=${project.id}" data-trial="${project.id}">${project.name}</a>` : key}</h3>
          <span class="n">${project ? `${project.place} · ` : ""}${plural(list.length, "finding")}</span>
        </div>
        ${!project && DOMAIN_NOTES[key] ? html`<p class="group-note">${DOMAIN_NOTES[key]}</p>` : ""}
        ${list.sort(byYear).map((e) => findingBlock(e, { query, showTrial: !project }))}
      </div>`;
    }));
  }

  function renderArchive(query) {
    const block = $("#ev-archive-block");
    const pubs = query ? atlas.publications.filter((p) => matches(p.text, query)).sort((a, b) => (b.year || 0) - (a.year || 0)) : [];
    block.hidden = !pubs.length;
    if (!pubs.length) return;
    $("#ev-archive-title").textContent = `Archived papers matching “${state.q}” (${pubs.length})`;
    setHTML($("#ev-archive"), pubs.slice(0, 40).map((p) => {
      const url = safeUrl(p.url) || (p.doi ? "https://doi.org/" + p.doi : "");
      const status = PUB_STATUS[p.status] || PUB_STATUS.pending;
      return html`<li class="pub">
        <span class="pub-year num">${p.year || "n.d."}</span>
        <div class="pub-main">
          ${url ? html`<a class="pub-title ext" href="${url}" target="_blank" rel="noopener">${mark(p.title, query)}</a>` : html`<span class="pub-title">${mark(p.title, query)}</span>`}
          <p class="pub-by">${mark((p.authors || []).join("; "), query)}${p.venue ? html` · <i>${p.venue}</i>` : ""}</p>
          ${p.finding ? html`<p class="pub-finding">${mark(p.finding, query)}</p>` : ""}
          <div class="pub-tags">
            <span class="badge">${p.project.short}</span><span class="badge">${p.doc_type}</span>
            <span class="badge ${status.cls}">${status.label}</span>
          </div>
        </div>
      </li>`;
    }));
  }

  function renderMatrix(query) {
    const base = atlas.evidence.filter((e) => pass(e, query, { domain: false, attr: false }));
    const cols = [...countBy(base, (e) => e.outcome_domain)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([d]) => d);
    const rowTotals = countBy(base, (e) => attrValues(e, state.axis));
    const rows = [...rowTotals].sort((a, b) => (a[0] === NONE) - (b[0] === NONE) || b[1] - a[1] || a[0].localeCompare(b[0])).map(([r]) => r);
    const table = $("#ev-matrix");
    if (!rows.length || !cols.length) { setHTML(table, html`<caption class="empty">Nothing to count with the current search.</caption>`); return; }
    const cell = new Map();
    let max = 0;
    for (const e of base) {
      for (const r of attrValues(e, state.axis)) {
        const key = r + "\u0000" + e.outcome_domain;
        const n = (cell.get(key) || 0) + 1;
        cell.set(key, n);
        max = Math.max(max, n);
      }
    }
    setHTML(table, html`
      <thead><tr><th scope="col">${AXES[state.axis].label}</th>${cols.map((c) => html`<th scope="col">${SHORT_DOMAIN[c] || c}</th>`)}<th scope="col" class="total">All</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr>
        <th scope="row" class="${r === NONE ? "is-none" : ""}">${r}</th>
        ${cols.map((c) => {
          const n = cell.get(r + "\u0000" + c) || 0;
          const on = state.attr?.axis === state.axis && state.attr.value === r && state.domain === c;
          return n
            ? html`<td><button type="button" class="cell s${seqStep(n, max)}" data-row="${r}" data-col="${c}" aria-pressed="${on}" aria-label="${n} ${n === 1 ? "finding" : "findings"}: ${r}, ${c}">${n}</button></td>`
            : html`<td><span class="cell s0" aria-label="No findings: ${r}, ${c}"></span></td>`;
        })}
        <td class="total num">${rowTotals.get(r)}</td>
      </tr>`)}</tbody>`);
  }

  // ---------- Events ----------
  const sync = () => route.sync({
    q: state.q, outcome: state.domain, quant: state.quant ? 1 : "",
    group: state.group !== "domain" ? state.group : "",
    by: state.attr ? state.attr.axis : "", is: state.attr ? state.attr.value : "",
  });
  const update = () => { render(); sync(); };

  $("#ev-q").addEventListener("input", debounce(() => { state.q = $("#ev-q").value.trim(); update(); }, 140));
  $("#ev-quant").addEventListener("change", (e) => { state.quant = e.target.checked; update(); });
  $("#ev-group").addEventListener("change", (e) => { state.group = e.target.value; update(); });
  $("#ev-axis").addEventListener("change", (e) => { state.axis = e.target.value; renderMatrix(parseQuery(state.q)); });
  $("#ev-export").addEventListener("click", () => {
    const query = parseQuery(state.q);
    const items = atlas.evidence.filter((e) => pass(e, query));
    const header = ["id", "study", "country", "year", "outcome_domain", "outcome", "exposure", "comparator", "measure", "estimate", "unit",
      "ci95_low", "ci95_high", "sampling_depth_cm", "esm_standardized", "transition_status", "finding", "limitation", "source", "source_url", "doi"];
    download("organic-research-atlas-findings.csv", toCSV(header, items.map((e) => [
      e.id, e.project.name, e.project.country, e.year, e.outcome_domain, e.outcome, e.exposure, e.comparator, e.measure, e.estimate, e.unit,
      e.ci95_low, e.ci95_high, e.sampling_depth_cm, e.esm_standardized, e.transition_status, e.finding, e.limitation,
      e.source?.title, e.source?.url, e.source?.doi,
    ])), "text/csv");
  });

  el.addEventListener("click", (e) => {
    const domain = e.target.closest("[data-domain]");
    if (domain) { state.domain = state.domain === domain.dataset.domain ? "" : domain.dataset.domain; return update(); }
    const clear = e.target.closest("[data-clear]");
    if (clear) {
      if (clear.dataset.clear === "domain" || clear.dataset.clear === "all") state.domain = "";
      if (clear.dataset.clear === "attr" || clear.dataset.clear === "all") state.attr = null;
      if (clear.dataset.clear === "all") { state.q = ""; state.quant = false; $("#ev-q").value = ""; $("#ev-quant").checked = false; }
      return update();
    }
    const cell = e.target.closest(".cell[data-row]");
    if (cell) {
      const same = state.attr?.value === cell.dataset.row && state.attr?.axis === state.axis && state.domain === cell.dataset.col;
      state.attr = same ? null : { axis: state.axis, value: cell.dataset.row };
      state.domain = same ? "" : cell.dataset.col;
      update();
      $("#ev-title").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const row = e.target.closest(".rc-row[data-row]");
    if (row) flash(row.dataset.row);
  });

  bindTips(el, ".rc-row[data-row]", (target) => {
    const e = byId.get(target.dataset.row);
    if (!e) return null;
    const est = estimateParts(e);
    return html`<b>${e.outcome}</b><span class="v">${est.value}</span> <span>${est.detail}</span><br>
      <span>${e.exposure} compared with ${e.comparator}</span><br><span>${e.project.name}, ${e.year}</span>`;
  });

  function flash(id) {
    const target = document.getElementById("finding-" + id);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("is-flash");
    void target.offsetWidth;
    target.classList.add("is-flash");
  }

  return {
    show(params) {
      state.q = params.get("q") || params.get("evq") || "";
      state.domain = params.get("outcome") || LEGACY_BRIEFS[params.get("brief")] || "";
      state.quant = params.get("quant") === "1";
      state.group = GROUPS[params.get("group")] ? params.get("group") : "domain";
      state.attr = AXES[params.get("by")] && params.get("is") ? { axis: params.get("by"), value: params.get("is") } : null;
      if (state.attr) state.axis = state.attr.axis;
      $("#ev-q").value = state.q;
      $("#ev-quant").checked = state.quant;
      $("#ev-group").value = state.group;
      $("#ev-axis").value = state.axis;
      render();
      const finding = params.get("finding");
      if (finding && byId.has(finding)) requestAnimationFrame(() => flash(finding));
    },
  };
}
