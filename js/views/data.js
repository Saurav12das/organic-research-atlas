// Data view: downloads, licence, how complete the records are, what each table holds, example queries and how to cite.
import { $, html, setHTML, plural, copyText, toast, bindTips } from "../lib/util.js";
import { CATEGORIES } from "../lib/store.js";
import { meterBars, seqStep } from "../lib/charts.js";
import { hero, callout, siteFoot } from "../lib/present.js";

const QUERIES = [
  {
    title: "Soil carbon findings with their sampling protocol",
    sql: `SELECT p.name, e.year, e.sampling_depth_cm, e.esm_standardized,
       e.transition_status, p.nutrient_source, e.finding, s.doi
FROM evidence e
JOIN projects p ON p.id = e.project_id
JOIN sources s ON s.id = e.source_id
WHERE e.outcome_domain = 'Soil carbon & quality'
ORDER BY p.start_year, e.year;`,
  },
  {
    title: "Every finding that reports an effect size",
    sql: `SELECT p.name, e.outcome, e.estimate, e.unit, e.ci95_low, e.ci95_high, e.measure
FROM evidence e
JOIN projects p ON p.id = e.project_id
WHERE e.estimate IS NOT NULL
ORDER BY e.outcome_domain, e.estimate;`,
  },
  {
    title: "Results by system, with the difference from the reference system",
    sql: `SELECT p.name, s.measure, s.unit, y.label AS system, v.year_start, v.year_end,
       v.time_basis, v.value,
       ROUND(100.0 * (v.value - r.value) / r.value, 1) AS pct_vs_reference
FROM series s
JOIN projects p ON p.id = s.project_id
JOIN series_points v ON v.series_id = s.id
JOIN series_systems y ON y.series_id = s.id AND y.system_key = v.system_key
LEFT JOIN series_points r ON r.series_id = s.id AND r.system_key = s.reference_system
     AND r.year_start = v.year_start AND r.year_end = v.year_end
WHERE s.kind = 'value'
ORDER BY p.name, s.measure, v.year_start, y.position;`,
  },
  {
    title: "Who is credited at each study, and on what source",
    sql: `SELECT p.name AS study, r.name AS researcher, c.role, c.institution, s.url
FROM contributions c
JOIN projects p ON p.id = c.project_id
JOIN researchers r ON r.id = c.researcher_id
JOIN sources s ON s.id = c.source_id
ORDER BY p.start_year, r.name;`,
  },
];

// Decimal units, as the Finder and Windows Explorer's details show them (250,049 bytes is 250 kB).
const formatBytes = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.round(n / 1e3) + " kB");
const longDate = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function mount({ atlas, root }) {
  const el = $("#data-root", root);
  const repo = (window.ATLAS_CONFIG || {}).githubRepo || "Saurav12das/organic-research-atlas";
  const repoUrl = "https://github.com/" + repo;
  const siteUrl = location.origin + location.pathname.replace(/index\.html$/, "");
  const version = atlas.version || String(atlas.schemaVersion);
  const released = atlas.releasedOn || atlas.reviewedOn;
  const releaseYear = String(released).slice(0, 4);
  const lic = atlas.license || {};

  const citations = {
    plain: `Organic Research Atlas contributors (${releaseYear}). Organic Research Atlas: long-term organic agriculture and health studies (version ${version}) [Data set]. ${siteUrl}`,
    bibtex: `@misc{organic_research_atlas_${releaseYear},
  author       = {{Organic Research Atlas contributors}},
  title        = {Organic Research Atlas: long-term organic agriculture and health studies},
  year         = {${releaseYear}},
  version      = {${version}},
  howpublished = {\\url{${siteUrl}}},
  note         = {Data set${lic.data ? ", " + lic.data.id : ""}. Sources reviewed ${longDate(atlas.reviewedOn)}}
}`,
  };
  let citeMode = "plain";

  const points = atlas.series.reduce((n, s) => n + s.points.length, 0);
  const files = [
    { href: "data/atlas.sqlite", name: "atlas.sqlite", kind: "SQLite database", what: "Every table, ready to query. The best starting point for analysis.", rows: "14 tables, 1 view" },
    { href: "data/atlas.json", name: "atlas.json", kind: "JSON", what: "The same records in one file. This is what the site itself loads.", rows: "7 collections" },
    { href: "data/series.csv", name: "series.csv", kind: "CSV", what: "Results by system: one row per value, with its system, period, unit, reference system and source.", rows: plural(points, "row") },
    { href: "data/researchers.csv", name: "researchers.csv", kind: "CSV", what: "One row per researcher credit, with the study's design, site and findings alongside.", rows: plural(atlas.contributions.length, "row") },
    { href: "data/publications.csv", name: "publications.csv", kind: "CSV", what: "Archived papers for studies with a publication archive, with how each record was verified.", rows: plural(atlas.publications.length, "row") },
    { href: "data/knowledge-graph.jsonl", name: "knowledge-graph.jsonl", kind: "JSON Lines", what: html`Every study's knowledge graph, one link per line: subject, relation, object, a plain-English sentence and its source. For search, retrieval and training open models. Each study's graph is also in <code>data/graph/</code>; <a href="?view=graph" data-nav="graph">explore one</a>.`, rows: "one line per link" },
  ];
  const tables = [
    ["projects", atlas.projectList.length, "One study: design, site, period, soil, climate, the organic system and what it is compared with."],
    ["evidence", atlas.evidence.length, "One published comparison: outcome, exposure, comparator, effect size and interval when reported, sampling depth, finding and its main caveat."],
    ["series", atlas.series.length, "One measure reported for each management system in a study: unit, reference system, depth and the source it was read from."],
    ["series_systems", atlas.series.reduce((n, s) => n + s.systems.length, 0), "One management system within a series, such as an organic manure rotation or the conventional arm."],
    ["series_points", points, "One value: a system, the period it covers, and whether that period was measured or is the year the value was reported."],
    ["researchers", atlas.peopleList.length, "One person, with an ORCID iD or profile link when verified."],
    ["contributions", atlas.contributions.length, "One researcher's role at one study, with the institution and the source that documents it."],
    ["sources", atlas.sources.size, "One cited web page or paper, with its DOI when it has one."],
    ["publications", atlas.publications.length, "One paper in a study's publication archive, with authors, venue, topic tags and verification status."],
  ];

  // How complete the records are. Every count is taken from the loaded dataset.
  const ev = atlas.evidence;
  const soil = ev.filter((e) => e.outcome_domain === "Soil carbon & quality");
  const sourceList = [...atlas.sources.values()];
  const meters = [
    { label: "Findings with a stated caveat", n: ev.filter((e) => e.limitation).length, total: ev.length },
    { label: "Findings with a single effect size", note: "the rest are described in words", n: ev.filter((e) => e.estimate != null).length, total: ev.length },
    { label: "Findings with a 95% interval", n: ev.filter((e) => e.ci95_low != null && e.ci95_high != null).length, total: ev.length },
    { label: "Soil findings with a sampling depth", n: soil.filter((e) => e.sampling_depth_cm).length, total: soil.length },
    { label: "Studies with results by system", n: atlas.projectList.filter((p) => p.series.length).length, total: atlas.projectList.length },
    { label: "Studies with a publication archive", n: atlas.projectList.filter((p) => p.pubs.length).length, total: atlas.projectList.length },
    { label: "Researchers with an ORCID iD", n: atlas.peopleList.filter((p) => p.orcid).length, total: atlas.peopleList.length },
    { label: "Sources with a DOI", note: "the rest are institutional pages", n: sourceList.filter((s) => s.doi).length, total: sourceList.length },
  ];

  // What each study has on record.
  const depthCols = [
    { key: "findings", label: "Findings", get: (p) => p.findings.length },
    { key: "quant", label: "With effect size", get: (p) => p.findings.filter((f) => f.estimate != null).length },
    { key: "series", label: "Results by system", get: (p) => p.series.length },
    { key: "pubs", label: "Archived papers", get: (p) => p.pubs.length },
    { key: "team", label: "Researchers", get: (p) => p.team.length },
    { key: "sources", label: "Sources", get: (p) => p.sourceList.length },
  ];
  const depthRows = atlas.projectList.map((p) => ({ p, cells: depthCols.map((c) => c.get(p)) }))
    .sort((a, b) => b.cells.reduce((x, y) => x + y, 0) - a.cells.reduce((x, y) => x + y, 0) || a.p.short.localeCompare(b.p.short));
  const colMax = depthCols.map((_, i) => Math.max(1, ...depthRows.map((r) => r.cells[i])));
  const thin = depthRows.filter((r) => r.cells[0] <= 1 && !r.cells[2] && !r.cells[3]).length;

  setHTML(el, html`
    ${hero({
      kind: "data",
      kicker: "Open data",
      title: "Take the data with you",
      lead: html`Everything on this site is drawn from one open dataset that you can download, query and cite. Sources were last reviewed on ${longDate(atlas.reviewedOn)}.`,
      stats: [
        { value: "v" + version, label: `released ${longDate(released)}`, tone: "cool" },
        { value: atlas.projectList.length, label: "studies", tone: "field" },
        { value: atlas.evidence.length, label: "findings", tone: "clover" },
        { value: points, label: `values in ${plural(atlas.series.length, "result series", "result series")}`, tone: "straw" },
        { value: atlas.sources.size, label: "cited sources", tone: "sun" },
      ],
    })}
    <div class="page">
    <section class="block block-flush">
      <div class="block-head"><div><h2>Download</h2></div></div>
      <div class="table-scroll">
        <table class="plain">
          <thead><tr><th scope="col">File</th><th scope="col">Contents</th><th scope="col" class="r">Records</th><th scope="col" class="r">Size</th><td></td></tr></thead>
          <tbody>${files.map((f) => html`<tr>
            <th scope="row"><code>${f.name}</code><small>${f.kind}</small></th>
            <td>${f.what}</td>
            <td class="r num nowrap">${f.rows}</td>
            <td class="r num nowrap size-cell" data-size="${f.href}">…</td>
            <td class="r"><a class="btn btn-sm" href="${f.href}" download>Download</a></td>
          </tr>`)}</tbody>
        </table>
      </div>
      <p class="note-line">Size is the file as saved on your computer. Text files travel compressed, so the download itself can be smaller; where this server says so, that is shown below the size.</p>
    </section>

    <section class="block" id="licence">
      <div class="block-head"><div><h2>Licence</h2><p>Open to reuse, including commercial use, as long as you give credit.</p></div></div>
      <div class="license-cards">
        <div class="license-card" style="--stat: var(--field)">
          <p class="kicker">The data</p>
          <b>${lic.data?.name || "CC BY 4.0"}</b>
          <p>Copy, share and adapt the records for any purpose. Credit the atlas, link the licence and say if you changed anything.</p>
          <p class="btn-row"><a class="btn btn-sm ext" href="${lic.data?.url || "https://creativecommons.org/licenses/by/4.0/"}" target="_blank" rel="license noopener">Read the licence</a></p>
        </div>
        <div class="license-card" style="--stat: var(--cool)">
          <p class="kicker">The code</p>
          <b>${lic.code?.name || "MIT License"}</b>
          <p>The site, the build scripts and the validators can be reused or adapted in your own project. Keep the copyright notice.</p>
          <p class="btn-row"><a class="btn btn-sm ext" href="${repoUrl}/blob/main/LICENSE" target="_blank" rel="noopener">Read the licence</a></p>
        </div>
        <div class="license-card" style="--stat: var(--sun)">
          <p class="kicker">Not covered</p>
          <b>The cited papers</b>
          <p>Each paper and web page keeps its own copyright. The atlas stores a short summary and a link, never the full text.</p>
          <p class="btn-row"><a class="btn btn-sm ext" href="${repoUrl}/blob/main/LICENSE-DATA.md" target="_blank" rel="noopener">What the licence covers</a></p>
        </div>
      </div>
    </section>

    <section class="block" id="completeness">
      <div class="block-head"><div><h2>How complete the records are</h2>
        <p>A record is only as useful as what it carries. These shares show where the dataset is solid and where it is still thin.</p></div></div>
      <div class="cards">
        <figure class="chart span-5">
          <figcaption><h3>Share of records with each detail</h3><p>Counted from this release.</p></figcaption>
          ${meterBars(meters)}
        </figure>
        <figure class="chart span-7">
          <figcaption><h3>What each study has on record</h3><p>Number of records per study. Darker means more. Select a study to open it.</p></figcaption>
          <div class="table-scroll table-scroll--bare">
            <table class="matrix matrix--heat">
              <thead><tr><th scope="col">Study</th>${depthCols.map((c) => html`<th scope="col">${c.label}</th>`)}</tr></thead>
              <tbody>${depthRows.map((r) => html`<tr>
                <th scope="row"><a class="pp-trial" href="?trial=${r.p.id}" data-trial="${r.p.id}"><i class="dot ${CATEGORIES[r.p.cat].cls}"></i>${r.p.short}</a></th>
                ${r.cells.map((n, i) => html`<td><span class="cell s${seqStep(n, colMax[i])}" data-depth="${r.p.short}: ${n} ${depthCols[i].label.toLowerCase()}" tabindex="0">${n || ""}</span></td>`)}
              </tr>`)}</tbody>
            </table>
          </div>
        </figure>
      </div>
      <div class="callouts">
        ${callout({ tone: "sun", glyph: "alert", title: "Where the dataset is thin",
          body: `${thin} of ${atlas.projectList.length} studies carry a single finding and no results by system or archived papers. Only ${plural(atlas.projectList.filter((p) => p.pubs.length).length, "study", "studies")} has a full publication archive.`,
          extra: html`<p><a href="?view=contribute" data-nav="contribute">Add a finding from its DOI</a></p>` })}
        ${callout({ tone: "sky", glyph: "scale", title: "Nothing is pooled",
          body: "Effect sizes stay on the scale their authors reported. A hazard ratio, a biomarker ratio and a percent change answer different questions, so the dataset never combines them." })}
      </div>
    </section>

    <section class="block">
      <div class="block-head"><div><h2>What the tables hold</h2>
        <p>Nine core tables. Four link tables (<code>project_sources</code>, <code>project_tags</code>, <code>publication_tags</code>, <code>publication_researchers</code>),
        a <code>shared_projects</code> view and <code>metadata</code> (version, licence, review date) complete the database.</p></div></div>
      <div class="table-scroll">
        <table class="plain">
          <thead><tr><th scope="col">Table</th><th scope="col" class="r">Rows</th><th scope="col">One row is</th></tr></thead>
          <tbody>${tables.map(([name, n, what]) => html`<tr><th scope="row"><code>${name}</code></th><td class="r num">${n}</td><td>${what}</td></tr>`)}</tbody>
        </table>
      </div>
    </section>

    <section class="block">
      <div class="block-head"><div><h2>Example queries</h2><p>Open <code>atlas.sqlite</code> in any SQLite client and paste one of these.</p></div></div>
      <div class="queries">
        ${QUERIES.map((q, i) => html`<figure class="query">
          <figcaption><h3>${q.title}</h3><button type="button" class="btn btn-sm" data-copy-sql="${i}">Copy</button></figcaption>
          <pre class="code"><code>${q.sql}</code></pre>
        </figure>`)}
      </div>
    </section>

    <section class="block" id="cite">
      <div class="block-head"><div><h2>Cite, check and correct</h2></div></div>
      <div class="cols-3">
        <div class="panel">
          <h3 class="h-small">How to cite this release</h3>
          <div class="seg seg--light" role="group" aria-label="Citation format">
            <button type="button" data-cite-mode="plain" aria-pressed="true">Plain text</button>
            <button type="button" data-cite-mode="bibtex" aria-pressed="false">BibTeX</button>
          </div>
          <pre class="cite-text" id="data-cite">${citations.plain}</pre>
          <button type="button" class="btn btn-sm" id="data-cite-copy">Copy citation</button>
          <p class="note-line">For a single result, cite the original paper. Every finding on the Evidence page has its own citation button.
            The repository also carries a <a class="ext" href="${repoUrl}/blob/main/CITATION.cff" target="_blank" rel="noopener">CITATION.cff</a> file.</p>
        </div>
        <div class="panel">
          <h3 class="h-small">How records are checked</h3>
          <p>Each change is validated against the schema before it is published. Source links are re-checked every month,
            and a monthly literature watch lists new papers that cite an indexed study.</p>
          <p class="note-line">A role or affiliation describes the cited work and may have changed since. Map points are approximate towns or institutions.</p>
          <p class="note-line"><a class="ext" href="${repoUrl}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">What changed in version ${version}</a></p>
        </div>
        <div class="panel">
          <h3 class="h-small">Add or fix a record</h3>
          <p>Add a study or a finding from its DOI, or report an error in an existing record. Changes are reviewed in the open on GitHub.</p>
          <p class="btn-row"><a class="btn btn-primary btn-sm" href="?view=contribute" data-nav="contribute">Add a study</a>
            <a class="btn btn-sm ext" href="${repoUrl}/issues/new?template=add-researcher.yml" target="_blank" rel="noopener">Report an error</a></p>
          <p class="note-line"><a class="ext" href="${repoUrl}" target="_blank" rel="noopener">Source files and build scripts on GitHub</a></p>
        </div>
      </div>
    </section>
    </div>
    ${siteFoot(atlas)}`);

  el.addEventListener("click", (e) => {
    const sql = e.target.closest("[data-copy-sql]");
    if (sql) return copyText(QUERIES[Number(sql.dataset.copySql)].sql).then((ok) => toast(ok ? "Query copied" : "Could not copy"));
    const mode = e.target.closest("[data-cite-mode]");
    if (mode) {
      citeMode = mode.dataset.citeMode;
      for (const b of el.querySelectorAll("[data-cite-mode]")) b.setAttribute("aria-pressed", String(b === mode));
      $("#data-cite").textContent = citations[citeMode];
      return;
    }
    if (e.target.closest("#data-cite-copy")) copyText(citations[citeMode]).then((ok) => toast(ok ? "Citation copied" : "Could not copy"));
  });

  // One binding for both charts: a second one on the same root would hide the first one's readout.
  bindTips(el, "[data-depth], [data-meter]", (target) => {
    if (target.dataset.depth) {
      const [study, count] = target.dataset.depth.split(": ");
      return html`<b>${study}</b><span>${count}</span>`;
    }
    const item = meters.find((m) => m.label === target.dataset.meter);
    return item ? html`<b>${item.label}</b><span>${item.n} of ${item.total} (${Math.round((100 * item.n) / item.total)}%)</span>` : null;
  });

  // File sizes: the bytes of each file as saved, written by the build next to the files
  // (data/files.json). A server that compresses text answers a HEAD request with the size it
  // sends, not the size of the file (atlas.json: about 47 kB sent for 250 kB saved), so that is
  // shown only as the transfer size, and only when the server says it compresses.
  const cells = [...el.querySelectorAll("[data-size]")];
  fetch("data/files.json", { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : { files: {} }))
    .catch(() => ({ files: {} }))
    .then(({ files = {} }) => {
      for (const cell of cells) {
        const saved = files[cell.dataset.size];
        if (saved) cell.textContent = formatBytes(saved);
        fetch(cell.dataset.size, { method: "HEAD", cache: "no-cache" })
          .then((r) => {
            const sent = Number(r.headers.get("content-length"));
            const encoding = r.headers.get("content-encoding");
            if (!r.ok || !sent) { if (!saved) cell.textContent = ""; return; }
            if (!saved && !encoding) { cell.textContent = formatBytes(sent); return; }
            if (encoding && sent < (saved || Infinity)) {
              setHTML(cell, html`${saved ? formatBytes(saved) : ""}<small title="Bytes sent over the network, ${encoding} compressed">${formatBytes(sent)} download, compressed</small>`);
            }
          })
          .catch(() => { if (!saved) cell.textContent = ""; });
      }
    });

  return { show() {} };
}
