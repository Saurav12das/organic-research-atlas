// Data view: downloads, what each table holds, example queries and how to cite.
import { $, html, setHTML, plural, copyText, toast } from "../lib/util.js";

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
    title: "Who is credited at each study, and on what source",
    sql: `SELECT p.name AS study, r.name AS researcher, c.role, c.institution, s.url
FROM contributions c
JOIN projects p ON p.id = c.project_id
JOIN researchers r ON r.id = c.researcher_id
JOIN sources s ON s.id = c.source_id
ORDER BY p.start_year, r.name;`,
  },
];

const formatBytes = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.round(n / 1e3) + " kB");
const longDate = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function mount({ atlas, root }) {
  const el = $("#data-root", root);
  const repo = (window.ATLAS_CONFIG || {}).githubRepo || "Saurav12das/organic-research-atlas";
  const repoUrl = "https://github.com/" + repo;
  const siteUrl = location.origin + location.pathname.replace(/index\.html$/, "");
  const citation = `Organic Research Atlas (${atlas.reviewedYear}). Long-term organic agriculture and health studies, schema version ${atlas.schemaVersion}, reviewed ${longDate(atlas.reviewedOn)}. ${siteUrl}`;

  const files = [
    { href: "data/atlas.sqlite", name: "atlas.sqlite", kind: "SQLite database", what: "Every table, ready to query. The best starting point for analysis.", rows: "12 tables" },
    { href: "data/atlas.json", name: "atlas.json", kind: "JSON", what: "The same records in one file. This is what the site itself loads.", rows: "8 collections" },
    { href: "data/researchers.csv", name: "researchers.csv", kind: "CSV", what: "One row per researcher credit, with the study's design, site and findings alongside.", rows: plural(atlas.contributions.length, "row") },
    { href: "data/publications.csv", name: "publications.csv", kind: "CSV", what: "Archived papers for studies with a publication archive, with how each record was verified.", rows: plural(atlas.publications.length, "row") },
  ];
  const tables = [
    ["projects", atlas.projectList.length, "One study: design, site, period, soil, climate, the organic system and what it is compared with."],
    ["evidence", atlas.evidence.length, "One published comparison: outcome, exposure, comparator, effect size and interval when reported, sampling depth, finding and its main caveat."],
    ["researchers", atlas.peopleList.length, "One person, with an ORCID iD or profile link when verified."],
    ["contributions", atlas.contributions.length, "One researcher's role at one study, with the institution and the source that documents it."],
    ["sources", atlas.sources.size, "One cited web page or paper, with its DOI when it has one."],
    ["publications", atlas.publications.length, "One paper in a study's publication archive, with authors, venue, topic tags and verification status."],
  ];

  setHTML(el, html`
    <header class="page-head">
      <h1>Data</h1>
      <p class="page-sub">Everything on this site is drawn from one open dataset: ${plural(atlas.projectList.length, "study", "studies")},
        ${plural(atlas.evidence.length, "finding")}, ${plural(atlas.peopleList.length, "researcher")} and ${plural(atlas.sources.size, "source")}.
        Sources were last reviewed on ${longDate(atlas.reviewedOn)}.</p>
    </header>

    <section class="block block-flush">
      <div class="block-head"><div><h2>Download</h2></div></div>
      <div class="table-scroll">
        <table class="plain">
          <thead><tr><th scope="col">File</th><th scope="col">Contents</th><th scope="col" class="r">Records</th><th scope="col" class="r">Size</th><td></td></tr></thead>
          <tbody>${files.map((f) => html`<tr>
            <th scope="row"><code>${f.name}</code><small>${f.kind}</small></th>
            <td>${f.what}</td>
            <td class="r num nowrap">${f.rows}</td>
            <td class="r num nowrap" data-size="${f.href}">…</td>
            <td class="r"><a class="btn btn-sm" href="${f.href}" download>Download</a></td>
          </tr>`)}</tbody>
        </table>
      </div>
    </section>

    <section class="block">
      <div class="block-head"><div><h2>What the tables hold</h2>
        <p>Six core tables. Four link tables (<code>project_sources</code>, <code>project_tags</code>, <code>publication_tags</code>, <code>publication_researchers</code>),
        a <code>shared_projects</code> view and <code>metadata</code> complete the database.</p></div></div>
      <div class="table-scroll">
        <table class="plain">
          <thead><tr><th scope="col">Table</th><th scope="col" class="r">Rows</th><th scope="col">One row is</th></tr></thead>
          <tbody>${tables.map(([name, n, what]) => html`<tr><th scope="row"><code>${name}</code></th><td class="r num">${n}</td><td>${what}</td></tr>`)}</tbody>
        </table>
      </div>
      <p class="note-line">Effect sizes stay on the scale their authors reported. A hazard ratio, a biomarker ratio and a percent change answer different questions, so the dataset never pools them.</p>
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

    <section class="block">
      <div class="block-head"><div><h2>Cite, check and correct</h2></div></div>
      <div class="cols-3">
        <div>
          <h3 class="h-small">How to cite</h3>
          <p class="cite-text" id="data-cite">${citation}</p>
          <button type="button" class="btn btn-sm" id="data-cite-copy">Copy citation</button>
          <p class="note-line">For a single result, cite the original paper. Every finding on the Evidence page has its own citation button.</p>
        </div>
        <div>
          <h3 class="h-small">How records are checked</h3>
          <p>Each change is validated against the schema before it is published. Source links are re-checked every month,
            and a monthly literature watch lists new papers that cite an indexed study.</p>
          <p class="note-line">A role or affiliation describes the cited work and may have changed since. Map points are approximate towns or institutions.</p>
        </div>
        <div>
          <h3 class="h-small">Add or fix a record</h3>
          <p>Add a study or a finding from its DOI, or report an error in an existing record. Changes are reviewed in the open on GitHub.</p>
          <p class="btn-row"><a class="btn btn-primary btn-sm" href="?view=contribute" data-nav="contribute">Add a study</a>
            <a class="btn btn-sm ext" href="${repoUrl}/issues/new?template=add-researcher.yml" target="_blank" rel="noopener">Report an error</a></p>
          <p class="note-line"><a class="ext" href="${repoUrl}" target="_blank" rel="noopener">Source files and build scripts on GitHub</a></p>
        </div>
      </div>
    </section>`);

  el.addEventListener("click", (e) => {
    const sql = e.target.closest("[data-copy-sql]");
    if (sql) return copyText(QUERIES[Number(sql.dataset.copySql)].sql).then((ok) => toast(ok ? "Query copied" : "Could not copy"));
    if (e.target.closest("#data-cite-copy")) copyText(citation).then((ok) => toast(ok ? "Citation copied" : "Could not copy"));
  });

  // File sizes come from the server so they never go stale.
  for (const cell of el.querySelectorAll("[data-size]")) {
    fetch(cell.dataset.size, { method: "HEAD" })
      .then((r) => { const n = Number(r.headers.get("content-length")); cell.textContent = r.ok && n ? formatBytes(n) : ""; })
      .catch(() => { cell.textContent = ""; });
  }

  return { show() {} };
}
