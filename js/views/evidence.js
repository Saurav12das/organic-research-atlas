// Evidence view: every structured finding, summarised first, then listed in full.
import { $, $$, html, setHTML, plural, debounce, countBy, bindTips, download, toCSV, safeUrl, signed, fold } from "../lib/util.js";
import { parseQuery, matches, mark } from "../lib/search.js";
import { findingBlock, estimateParts, hasNumber, numberAt, PUB_STATUS, DOMAINS, domainShort, domainIcon, direction, directionLabel, TRANSITION_LABELS, hero, callout, siteFoot, term } from "../lib/present.js";
import { rowChart, stackBars, stripPlot, niceTicks, seqStep } from "../lib/charts.js";
import { seriesFigure } from "../lib/series.js";
import { CATEGORIES } from "../lib/store.js";
import { publishedStudies } from "../lib/community.js";
import { asFinding } from "../lib/submissions.js";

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
  // finding: the one a link opened (?finding=id), kept marked until the reader filters again;
  // submission: the same for a community submission (?submission=uuid).
  const state = { q: "", domain: "", quant: false, group: "domain", axis: "practices", attr: null, mode: "value", finding: "", submission: "" };
  // Studies sent in through Add a study and published by an admin (lib/submissions.js), when the
  // program database is switched on and answers. Never part of the counts and charts above them.
  let community = [];
  const byId = new Map(atlas.evidence.map((e) => [e.id, e]));
  const total = atlas.evidence.length;
  const withEstimate = atlas.evidence.filter(hasNumber).length;
  const withInterval = atlas.evidence.filter((e) => e.ci95_low != null).length;
  const domainCount = new Set(atlas.evidence.map((e) => e.outcome_domain)).size;
  const years = atlas.evidence.map((e) => e.year).filter(Boolean);
  const yearSpan = { min: Math.min(...years), max: Math.max(...years) };
  const domainCounts = countBy(atlas.evidence, (e) => e.outcome_domain);
  const single = [...domainCounts].filter(([, n]) => n === 1).map(([d]) => domainShort(d));
  // Outcome areas the atlas has a place for but no finding in, plus two it has no place for yet.
  const absent = [...Object.keys(DOMAINS).filter((d) => !domainCounts.has(d)).map((d) => domainShort(d).toLowerCase()), "greenhouse gases", "water"];
  const listOf = (items, type) => new Intl.ListFormat("en", { type }).format(items);
  const thinSpots = `${single.length ? `${listOf(single, "conjunction")} ${single.length === 1 ? "rests on a single finding" : "rest on a single finding each"}, and nothing` : "Nothing"} is indexed yet on ${listOf(absent, "disjunction")}.`;

  setHTML(el, html`
    ${hero({
      kind: "evidence", kicker: "Evidence", title: "What the studies found",
      lead: html`Each finding is one published comparison, kept on the scale its authors reported and shown with its main caveat. ${term("pooled", "Nothing here is pooled.")}`,
      stats: [
        { value: total, label: `findings from ${plural(atlas.projectList.length, "study", "studies")}`, tone: "field" },
        { value: withEstimate, label: "report a single effect size", tone: "cool", action: "quant" },
        { value: withInterval, label: "give a 95% confidence interval", tone: "clover" },
        { value: domainCount, label: "outcome areas covered", tone: "sun" },
        { value: atlas.series.length, label: "results broken down by system", tone: "straw", href: "#ev-series" },
      ],
    })}
    <div class="page">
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
      <div class="cards">
        <figure class="chart span-4">
          <figcaption><h3>Findings by outcome</h3><p>Select an outcome to filter the page.</p></figcaption>
          <div id="ev-domains"></div>
          <div class="legend-inline chart-foot"><span><i class="key-bar"></i>With an effect size</span><span><i class="key-bar is-light"></i>Described in words</span></div>
        </figure>
        <figure class="chart span-8" id="ev-time-fig">
          <figcaption><h3>When each finding was published</h3><p>One dot per finding, by outcome. Select a dot to read it.</p></figcaption>
          <div id="ev-time"></div>
          <div class="legend-inline chart-foot">
            ${Object.entries(CATEGORIES).map(([, c]) => html`<span><i class="dot ${c.cls}"></i>${c.label}</span>`)}
            <span><i class="key-solid"></i>With an effect size</span><span><i class="key-hollow"></i>Described in words</span>
          </div>
        </figure>
        <figure class="chart span-7" id="ev-pct-fig">
          <figcaption><h3>Percent difference from the comparator</h3>
            <p>The organic system against its comparison arm, by ${term("conversion", "conversion phase")}. Zero is no difference. A ${term("range", "reported range")} is drawn as a span from its lowest to its highest value.<span id="ev-pct-note"></span></p></figcaption>
          <div id="ev-pct"></div>
        </figure>
        <figure class="chart span-5" id="ev-ratio-fig">
          <figcaption><h3>Ratios with 95% confidence intervals</h3>
            <p>Diet studies. The shaded side is below 1: the outcome was lower with organic food. ${term("ci", "How to read an interval")}. Log scale.</p></figcaption>
          <div id="ev-ratio"></div>
        </figure>
      </div>
      <div class="callouts" id="ev-callouts" style="margin-top:14px">
        ${callout({ tone: "sky", glyph: "scale", title: "Read each row on its own",
          body: "Rows differ in crop, outcome, duration and study design, so the bars are not a ranking and must not be averaged. Blue sits above the comparator and orange below; neither colour means better." })}
        ${callout({ tone: "sun", glyph: "alert", title: "Thin spots",
          body: html`${thinSpots} <a href="#ev-gaps">See where the evidence is thin</a>.` })}
      </div>
    </section>

    <section class="block" id="ev-series" style="scroll-margin-top:calc(var(--topbar-h) + 70px)">
      <div class="block-head">
        <div><h2>Results by system</h2>
        <p>The numbers behind a result, for each management system in a trial and the period they cover.
          Switch to the difference to see every system against its ${term("reference", "reference system")}. Hollow periods mark a ${term("reported", "reported year")}.</p></div>
        <div class="block-tools">
          <div class="seg seg--light" role="group" aria-label="Show results as">
            <button type="button" data-series-mode="value" aria-pressed="true">Measured values</button>
            <button type="button" data-series-mode="diff" aria-pressed="false">Difference from reference</button>
          </div>
          <a class="btn" href="data/series.csv" download>Download as CSV</a>
        </div>
      </div>
      <div class="series-grid" id="ev-series-grid"></div>
      <p class="note-line" id="ev-series-note"></p>
    </section>

    <section class="block">
      <div class="block-head">
        <h2 id="ev-title">Findings</h2>
        <div class="block-tools">
          <label><span class="sr-only">Arrange findings</span>
            <select class="select" id="ev-group">${Object.entries(GROUPS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
          </label>
          <a class="btn" href="?view=connections" data-nav="connections">Trace how they connect</a>
          <button type="button" class="btn" id="ev-export">Download as CSV</button>
        </div>
      </div>
      <div id="ev-findings" class="findings-wide"></div>
    </section>

    <section class="block community-block" id="ev-community" aria-labelledby="ev-community-title" hidden style="scroll-margin-top:calc(var(--topbar-h) + 70px)">
      <div class="block-head"><div>
        <h2 id="ev-community-title">Community submissions <span class="n" id="ev-community-n"></span></h2>
        <p>Studies sent in through <a href="?view=contribute" data-nav="contribute">Add a study</a> and published by an atlas admin after checking them against the paper. They are not part of the curated dataset, so the charts, counts and downloads on this page leave them out.</p></div></div>
      <div id="ev-community-list" class="findings-wide"></div>
    </section>

    <section class="block" id="ev-archive-block" hidden>
      <div class="block-head">
        <div><h2 id="ev-archive-title">Archived papers</h2>
        <p>Matches from trial bibliographies. These are catalogue records, not structured comparisons; the badge says how each was checked.</p></div>
      </div>
      <ul class="pub-list" id="ev-archive"></ul>
    </section>

    <section class="block" id="ev-gaps" style="scroll-margin-top:calc(var(--topbar-h) + 70px)">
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
    </section>
    </div>
    ${siteFoot(atlas)}`);

  const NONE = "Not recorded";
  const attrValuesOf = (project, axis) => {
    const values = [].concat(AXES[axis].get(project) ?? []).filter(Boolean);
    return values.length ? values : [NONE];
  };
  const attrValues = (e, axis) => attrValuesOf(e.project, axis);
  const pass = (e, query, { domain = true, attr = true } = {}) =>
    matches(e.text, query) &&
    (!state.quant || hasNumber(e)) &&
    (!domain || !state.domain || e.outcome_domain === state.domain) &&
    (!attr || !state.attr || attrValues(e, state.attr.axis).includes(state.attr.value));

  function render() {
    const query = parseQuery(state.q);
    const items = atlas.evidence.filter((e) => pass(e, query));

    // Filter summary
    const extra = community.filter((e) => passCommunity(e, query)).length;
    $("#ev-count").textContent = (items.length === total ? `${total} findings` : `${items.length} of ${total} findings`)
      + (extra ? ` + ${plural(extra, "community submission")}` : "");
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
    const base = atlas.evidence.filter((e) => pass(e, query, { domain: false }));
    setHTML($("#ev-domains"), domains.length
      ? stackBars(domains.map(([key, n]) => {
          const numeric = base.filter((e) => e.outcome_domain === key && hasNumber(e)).length;
          return { key, label: domainShort(key), icon: domainIcon(key), n, parts: [{ n: numeric, cls: "" }, { n: n - numeric, cls: "is-light" }] };
        }), { active: state.domain, attr: "data-domain" })
      : html`<p class="chart-empty">No findings match.</p>`);

    renderTime(items);
    renderCharts(items);
    renderSeries(query);
    renderFindings(items, query);
    renderCommunity(query);
    markFinding();
    renderArchive(query);
    renderMatrix(query);
  }

  // Every finding stays on the plot; the ones filtered out fade, so the picture does not jump.
  function renderTime(items) {
    const shown = new Set(items.map((e) => e.id));
    const rows = [...countBy(atlas.evidence, (e) => e.outcome_domain)]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([domain]) => ({
        key: domain, label: domainShort(domain), icon: domainIcon(domain),
        dots: atlas.evidence.filter((e) => e.outcome_domain === domain && e.year).map((e) => ({
          id: e.id, x: e.year, hollow: !hasNumber(e),
          cls: `${CATEGORIES[e.project.cat].cls} ${shown.has(e.id) ? "" : "is-dim"}`,
          title: `${e.outcome}, ${e.project.short}, ${e.year}`,
        })),
      }));
    setHTML($("#ev-time"), stripPlot({ rows, min: yearSpan.min, max: yearSpan.max, attr: "data-open-finding" }));
  }

  const PHASE_ORDER = ["Conversion (<5 yrs)", "Transition + established", "Mature (>=5 yrs)"];
  function renderCharts(items) {
    const phase = (e) => { const i = PHASE_ORDER.indexOf(e.transition_status); return i < 0 ? PHASE_ORDER.length : i; };
    // A lower bound ("at least", "more than") has no far end to draw, so it is counted here and read in its card.
    // So is a difference in percentage points, which is not a percent difference and has no chart of its own.
    const isBound = (e) => e.estimate_qualifier === "at least" || e.estimate_qualifier === "more than";
    const drawn = items.filter((e) => e.scale && e.scale !== "points" && !isBound(e));
    const bounds = items.filter((e) => e.scale && isBound(e)).length;
    const points = items.filter((e) => e.scale === "points").length;
    const pct = drawn.filter((e) => e.scale === "pct").sort((a, b) => phase(a) - phase(b) || numberAt(a) - numberAt(b));
    const ratio = drawn.filter((e) => e.scale === "ratio").sort((a, b) => numberAt(a) - numberAt(b));
    const sub = (e) => [e.project.short, e.year, e.estimate_label || (e.scale === "ratio" ? e.measure : null)].filter(Boolean).join(" · ");
    const tone = (e) => { const d = direction(e); return d === "zero" || d === "mixed" ? "none" : d; };
    $("#ev-pct-note").textContent = [
      bounds ? ` ${plural(bounds, "finding gives", "findings give")} only a lower bound and ${bounds === 1 ? "is" : "are"} read in the list below, not drawn.` : "",
      points ? ` ${plural(points, "finding is a difference", "findings are differences")} in percentage points, read in the list below.` : "",
    ].join("");

    $("#ev-pct-fig").hidden = !pct.length;
    if (pct.length) {
      const values = pct.flatMap((e) => (e.estimate != null ? [e.estimate] : [e.estimate_low, e.estimate_high]));
      const { lo, hi, ticks } = niceTicks(Math.min(0, ...values), Math.max(0, ...values), 4);
      setHTML($("#ev-pct"), rowChart({
        kind: "bar", attr: "data-open-finding",
        rows: pct.map((e) => ({
          id: e.id, label: e.outcome, sub: sub(e), tag: TRANSITION_LABELS[e.transition_status] || "",
          value: numberAt(e), lo: e.estimate_low, hi: e.estimate_high, range: e.estimate == null,
          text: estimateParts(e).value, tone: tone(e),
        })),
        scale: { min: lo, max: hi, ticks, baseline: 0, format: (t) => (t === 0 ? "0" : signed(t) + "%") },
        ends: ["lower", "higher"],
      }));
    }
    $("#ev-ratio-fig").hidden = !ratio.length;
    if (ratio.length) {
      const min = Math.min(...ratio.map((e) => e.ci95_low ?? e.estimate_low ?? e.estimate)) * 0.8;
      const max = Math.max(1, ...ratio.map((e) => e.ci95_high ?? e.estimate_high ?? e.estimate)) * 1.3;
      const ticks = [0.05, 0.1, 0.25, 0.5, 1, 2, 4].filter((t) => t >= min && t <= max);
      setHTML($("#ev-ratio"), rowChart({
        kind: "interval", attr: "data-open-finding",
        rows: ratio.map((e) => ({
          id: e.id, label: e.outcome, sub: sub(e), value: numberAt(e), lo: e.ci95_low ?? e.estimate_low, hi: e.ci95_high ?? e.estimate_high,
          range: e.estimate == null, tone: tone(e),
          text: e.ci95_low != null ? `${e.estimate} (${e.ci95_low}–${e.ci95_high})` : estimateParts(e).value,
        })),
        scale: { min, max, ticks, log: true, baseline: 1, format: (t) => String(t) },
        zone: { from: min, to: 1 },
      }));
    }
    // With one chart hidden the other takes the full row.
    $("#ev-pct-fig").className = `chart ${ratio.length ? "span-7" : ""}`;
    $("#ev-ratio-fig").className = `chart ${pct.length ? "span-5" : ""}`;
    $("#ev-callouts").hidden = !pct.length && !ratio.length;
  }

  function renderSeries(query) {
    // Results followed over several periods come first: they show a trajectory, not one comparison.
    const periods = (s) => new Set(s.points.map((p) => `${p.year_start}-${p.year_end}`)).size;
    const list = [...atlas.series].sort((m, n) => (periods(n) > 1) - (periods(m) > 1)).filter((s) =>
      (!state.domain || s.outcome_domain === state.domain) &&
      (!state.attr || attrValuesOf(s.project, state.attr.axis).includes(state.attr.value)) &&
      (!query || matches(fold([s.measure, s.unit, s.outcome_domain, s.note, s.project.name, s.project.country, ...s.systems.map((x) => x.label)].join(" ")), query)));
    const box = $("#ev-series-grid");
    for (const button of $$("[data-series-mode]", el)) button.setAttribute("aria-pressed", button.dataset.seriesMode === state.mode);
    if (!list.length) {
      setHTML(box, html`<div class="empty panel" style="grid-column:1/-1"><strong>No result is broken down by system for this selection.</strong>Clear a filter to see all ${atlas.series.length}.</div>`);
    } else {
      setHTML(box, list.map((s) => seriesFigure(s, { mode: state.mode, showTrial: true })));
    }
    const trials = new Set(atlas.series.map((s) => s.project.id)).size;
    const basis = (name) => atlas.series.filter((s) => s.basis === name).length;
    const read = [[basis("table"), "from a table"], [basis("text"), "from the text"], [basis("figure"), "off a chart"]]
      .filter(([n]) => n).map(([n, where]) => `${n} ${where}`).join(", ");
    $("#ev-series-note").textContent = `${list.length} of ${atlas.series.length} series shown, from ${plural(trials, "trial")}. `
      + `Each value is copied from the source named under its chart: ${read}.`
      + (basis("figure") ? "" : " None is estimated from a chart.");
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
          <h3>${project ? html`<a href="?trial=${project.id}" data-trial="${project.id}">${project.name}</a>` : html`${domainIcon(key)}${key}`}</h3>
          <span class="n">${project ? `${project.place} · ` : ""}${plural(list.length, "finding")}</span>
        </div>
        ${!project && DOMAIN_NOTES[key] ? html`<div class="group-note">${callout({ glyph: "book", title: "Before you compare", body: DOMAIN_NOTES[key] })}</div>` : ""}
        ${list.sort(byYear).map((e) => findingBlock(e, { query, showTrial: !project }))}
      </div>`;
    }));
  }

  // A community submission passes the same filters; one about a study the atlas does not hold
  // has no study properties, so a "where the evidence is thin" cell leaves it out.
  function passCommunity(e, query) {
    return matches(e.text, query) &&
      (!state.quant || hasNumber(e)) &&
      (!state.domain || e.outcome_domain === state.domain) &&
      (!state.attr || (e.project && attrValues(e, state.attr.axis).includes(state.attr.value)));
  }

  function renderCommunity(query) {
    const block = $("#ev-community");
    block.hidden = !community.length;
    if (!community.length) return;
    const list = community.filter((e) => passCommunity(e, query));
    $("#ev-community-n").textContent = list.length === community.length ? String(community.length) : `${list.length} of ${community.length}`;
    setHTML($("#ev-community-list"), list.length
      ? list.map((e) => findingBlock(e, { query, showSeries: false }))
      : html`<p class="empty">None of the ${plural(community.length, "community submission")} matches these filters.</p>`);
  }

  // Loaded after the page is drawn, so the curated atlas never waits on the database.
  function loadCommunity() {
    publishedStudies().then((rows) => {
      community = rows.map((row) => asFinding(row, atlas));
      render();
      if (state.submission) requestAnimationFrame(() => goToFinding(selectedKey()));
    }).catch(() => { /* the program database is unreachable: show the curated atlas alone */ });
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
      <thead><tr><th scope="col">${AXES[state.axis].label}</th>${cols.map((c) => html`<th scope="col">${domainShort(c)}</th>`)}<th scope="col" class="total">All</th></tr></thead>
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
    series: state.mode === "diff" ? "diff" : "", finding: state.finding, submission: state.submission,
  });
  // Filtering again is a new reading: the finding a link opened is no longer singled out.
  const update = () => { state.finding = ""; state.submission = ""; render(); sync(); };

  $("#ev-q").addEventListener("input", debounce(() => { state.q = $("#ev-q").value.trim(); update(); }, 140));
  $("#ev-quant").addEventListener("change", (e) => { state.quant = e.target.checked; update(); });
  $("#ev-group").addEventListener("change", (e) => { state.group = e.target.value; update(); });
  $("#ev-axis").addEventListener("change", (e) => { state.axis = e.target.value; renderMatrix(parseQuery(state.q)); });
  $("#ev-export").addEventListener("click", () => {
    const query = parseQuery(state.q);
    const items = atlas.evidence.filter((e) => pass(e, query));
    const header = ["id", "study", "country", "year", "outcome_domain", "outcome", "exposure", "comparator", "measure", "estimate", "unit",
      "ci95_low", "ci95_high", "estimate_low", "estimate_high", "estimate_label", "estimate_qualifier", "estimate_note",
      "sampling_depth_cm", "esm_standardized", "transition_status", "finding", "limitation", "source", "source_url", "doi"];
    download("organic-research-atlas-findings.csv", toCSV(header, items.map((e) => [
      e.id, e.project.name, e.project.country, e.year, e.outcome_domain, e.outcome, e.exposure, e.comparator, e.measure, e.estimate, e.unit,
      e.ci95_low, e.ci95_high, e.estimate_low, e.estimate_high, e.estimate_label, e.estimate_qualifier, e.estimate_note,
      e.sampling_depth_cm, e.esm_standardized, e.transition_status, e.finding, e.limitation,
      e.source?.title, e.source?.url, e.source?.doi,
    ])), "text/csv");
  });

  el.addEventListener("click", (e) => {
    const mode = e.target.closest("[data-series-mode]");
    if (mode) { state.mode = mode.dataset.seriesMode; renderSeries(parseQuery(state.q)); sync(); return; }
    if (e.target.closest('[data-stat="quant"]')) { state.quant = !state.quant; $("#ev-quant").checked = state.quant; return update(); }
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
  });

  bindTips(el, "[data-open-finding]", (target) => {
    const e = byId.get(target.dataset.openFinding);
    if (!e) return null;
    const est = estimateParts(e);
    return html`<b>${e.outcome}</b>${est ? html`<span class="v">${est.value}</span> <span>${directionLabel(e).toLowerCase()}${est.label ? ` · ${est.label}` : ""} · ${est.detail}</span>` : html`<span>Described in words, no single effect size</span>`}<br>
      <span>${e.exposure} compared with ${e.comparator}</span><br><span>${e.project.name}, ${e.year} · select to read</span>`;
  });

  // The finding a link opened: marked until the reader moves on (not only a flash, which reduced
  // motion turns off), brought into view at once rather than by a long smooth scroll that a touch
  // of the trackpad cancels, checked again once fonts and charts have settled, and focused so a
  // keyboard or screen reader continues from it.
  const selectedKey = () => state.finding || (state.submission ? "s-" + state.submission : "");
  function markFinding() {
    for (const node of $$(".finding.is-selected", el)) { node.classList.remove("is-selected"); node.removeAttribute("aria-current"); }
    const target = selectedKey() && document.getElementById("finding-" + selectedKey());
    if (!target) return null;
    target.classList.add("is-selected");
    target.setAttribute("aria-current", "true");
    target.tabIndex = -1;
    return target;
  }

  function goToFinding(id) {
    const target = markFinding();
    if (!target || selectedKey() !== id) return;
    const inView = () => {
      const box = target.getBoundingClientRect();
      return box.top >= 0 && box.top < innerHeight * 0.6;
    };
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
    const settle = () => { if (selectedKey() === id && target.isConnected && !inView()) target.scrollIntoView({ block: "start" }); };
    document.fonts?.ready.then(() => requestAnimationFrame(settle));
    setTimeout(settle, 600);
  }

  return {
    show(params) {
      state.q = params.get("q") || params.get("evq") || "";
      state.domain = params.get("outcome") || LEGACY_BRIEFS[params.get("brief")] || "";
      state.quant = params.get("quant") === "1";
      state.group = GROUPS[params.get("group")] ? params.get("group") : "domain";
      state.attr = AXES[params.get("by")] && params.get("is") ? { axis: params.get("by"), value: params.get("is") } : null;
      state.mode = params.get("series") === "diff" ? "diff" : "value";
      if (state.attr) state.axis = state.attr.axis;
      $("#ev-q").value = state.q;
      $("#ev-quant").checked = state.quant;
      $("#ev-group").value = state.group;
      $("#ev-axis").value = state.axis;
      state.finding = byId.has(params.get("finding")) ? params.get("finding") : "";
      state.submission = !state.finding && /^[0-9a-f-]{36}$/i.test(params.get("submission") || "") ? params.get("submission").toLowerCase() : "";
      // A finding the link's filters would hide is shown by clearing them. A community submission
      // may not have loaded yet, so a link to one always opens the list unfiltered.
      if ((state.finding && !pass(byId.get(state.finding), parseQuery(state.q))) || state.submission) {
        state.q = ""; state.domain = ""; state.quant = false; state.attr = null;
        $("#ev-q").value = ""; $("#ev-quant").checked = false;
        sync();
      }
      render();
      if (selectedKey()) requestAnimationFrame(() => goToFinding(selectedKey()));
      loadCommunity();
    },
  };
}
