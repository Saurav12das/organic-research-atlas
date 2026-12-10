// People view: a sortable directory of credited researchers, and the few documented links between trials.
import { $, $$, html, setHTML, plural, debounce, icon, fold } from "../lib/util.js";
import { CATEGORIES } from "../lib/store.js";
import { parseQuery, matches, mark } from "../lib/search.js";
import { sourceLink } from "../lib/present.js";

const COLUMNS = [
  { key: "name", label: "Researcher", value: (r) => r.person.name },
  { key: "role", label: "Role", value: (r) => r.role },
  { key: "institution", label: "Institution", value: (r) => r.institution },
  { key: "trial", label: "Study", value: (r) => r.project.short },
  { key: "country", label: "Country", value: (r) => r.project.country },
];

export function mount({ atlas, route, root }) {
  const el = $("#people-root", root);
  const state = { q: "", sort: "name", dir: 1, person: "" };

  // One row per credit. Today every researcher has exactly one, but the schema allows more.
  const rows = atlas.contributions.map((c) => {
    const person = atlas.people.get(c.researcher_id);
    const project = atlas.projects.get(c.project_id);
    if (!person || !project) return null;
    const ownPapers = project.pubs.filter((p) => (p.researcher_ids || []).includes(person.id));
    const text = person.text + " " + fold([project.short, project.country, project.city].join(" "));
    return { person, project, role: c.role, institution: c.institution, source: atlas.sources.get(c.source_id), ownPapers, text };
  }).filter(Boolean);

  const links = atlas.peopleList.flatMap((person) => person.bridges.map((bridge) => ({
    person, from: person.credits[0]?.project, to: bridge.project,
    pubs: [...bridge.pubs].sort((a, b) => (a.year || 0) - (b.year || 0)),
  }))).filter((l) => l.from).sort((a, b) => b.pubs.length - a.pubs.length);

  const withOrcid = atlas.peopleList.filter((p) => p.orcid).length;
  const archiveHref = (project, person) => project.page_url
    ? `${project.page_url}?q=${encodeURIComponent(person.name.split(" ").pop())}#publications` : "";

  setHTML(el, html`
    <header class="page-head">
      <h1>People</h1>
      <p class="page-sub">${plural(atlas.peopleList.length, "researcher")} at ${plural(atlas.institutions.length, "institution")} in ${plural(atlas.countries.length, "country", "countries")}.
        Each credit points to a public source such as a paper, a staff page or an ORCID record. ${withOrcid} have an ORCID iD on file.</p>
    </header>

    <div class="filterbar">
      <label class="search-field">${icon("search")}
        <span class="sr-only">Search people</span>
        <input class="field" id="pp-q" type="search" placeholder="Search by name, institution, study or role" autocomplete="off">
      </label>
      <label class="only-narrow"><span class="sr-only">Sort by</span>
        <select class="select" id="pp-sort">${COLUMNS.map((c) => html`<option value="${c.key}">Sort by ${c.label.toLowerCase()}</option>`)}</select></label>
      <a class="btn" href="data/researchers.csv" download>Download as CSV</a>
      <span class="filterbar-count" id="pp-count" aria-live="polite"></span>
    </div>

    <section class="block block-flush">
      <div class="table-scroll">
        <table class="people">
          <thead><tr>${COLUMNS.map((c) => html`<th scope="col" data-col="${c.key}">
            <button type="button" class="sort-btn" data-sort="${c.key}">${c.label}<i aria-hidden="true"></i></button></th>`)}</tr></thead>
          <tbody id="pp-body"></tbody>
        </table>
      </div>
      <div id="pp-empty" class="empty panel" hidden><strong>No one matches that search.</strong>Try a surname, an institution or a study name.
        <div style="margin-top:10px"><button type="button" class="btn" id="pp-reset">Clear search</button></div></div>
    </section>

    <section class="block" id="links">
      <div class="block-head">
        <div><h2>Links between studies</h2>
        <p>${links.length
          ? `${plural(links.length, "researcher")} credited at one study also co-authored papers in another study's publication archive. These are the only cross-study links the atlas can document so far.`
          : "No researcher is yet documented at more than one study."}</p></div>
      </div>
      <div class="links">
        ${links.map((l) => html`<details class="link-row" id="link-${l.person.id}">
          <summary>
            <span class="link-end ${CATEGORIES[l.from.cat].cls}"><i class="dot ${CATEGORIES[l.from.cat].cls}"></i><b>${l.from.short}</b><small>${l.from.country}</small></span>
            <span class="link-mid"><b>${l.person.name}</b><i aria-hidden="true"></i><small>${plural(l.pubs.length, "shared paper")}, ${l.pubs[0].year === l.pubs.at(-1).year ? l.pubs[0].year : `${l.pubs[0].year} to ${l.pubs.at(-1).year}`}</small></span>
            <span class="link-end ${CATEGORIES[l.to.cat].cls}"><i class="dot ${CATEGORIES[l.to.cat].cls}"></i><b>${l.to.short}</b><small>${l.to.country}</small></span>
            <span class="link-toggle">Papers</span>
          </summary>
          <ul class="link-pubs">
            ${l.pubs.map((p) => html`<li><span class="num">${p.year}</span>
              <a href="${l.to.page_url || ""}?pub=${p.id}#publications">${p.title}</a></li>`)}
          </ul>
        </details>`)}
      </div>
      <p class="note-line">A link here means shared authorship on archived papers. It is not a claim about formal affiliation.
        Most studies have no archive indexed yet, so missing links mean missing data, not missing collaboration.
        <a href="?view=contribute" data-nav="contribute">Add a researcher or a paper</a>.</p>
    </section>`);

  function render() {
    const query = parseQuery(state.q);
    const column = COLUMNS.find((c) => c.key === state.sort) || COLUMNS[0];
    const shown = rows.filter((r) => matches(r.text, query))
      .sort((a, b) => state.dir * column.value(a).localeCompare(column.value(b)) || a.person.name.localeCompare(b.person.name));

    $("#pp-sort").value = state.sort;
    for (const th of $$("th[data-col]", el)) {
      if (th.dataset.col === state.sort) th.setAttribute("aria-sort", state.dir > 0 ? "ascending" : "descending");
      else th.removeAttribute("aria-sort");
    }
    setHTML($("#pp-body"), shown.map((r) => {
      const bridge = r.person.bridges[0];
      return html`<tr id="person-${r.person.id}" class="${r.person.id === state.person ? "is-selected" : ""}">
        <th scope="row">
          <span class="pp-name">${mark(r.person.name, query)}</span>
          <span class="pp-links">
            ${r.person.orcid ? html`<a class="ext" href="https://orcid.org/${r.person.orcid}" target="_blank" rel="noopener" title="ORCID iD ${r.person.orcid}">ORCID</a>` : ""}
            ${!r.person.orcid && r.person.profile_url ? html`<a class="ext" href="${r.person.profile_url}" target="_blank" rel="noopener">Profile</a>` : ""}
            ${sourceLink(r.source, "Credit source")}
          </span>
        </th>
        <td>${mark(r.role, query)}
          ${r.ownPapers.length && r.project.page_url ? html`<a class="pp-extra" href="${archiveHref(r.project, r.person)}">${plural(r.ownPapers.length, "paper")} in the study archive</a>` : ""}
          ${bridge ? html`<a class="pp-extra" href="#link-${r.person.id}" data-link="${r.person.id}">Also ${plural(bridge.pubs.length, "paper")} in the ${bridge.project.short} archive</a>` : ""}
        </td>
        <td class="pp-inst">${mark(r.institution, query)}</td>
        <td><a class="pp-trial" href="?trial=${r.project.id}" data-trial="${r.project.id}"><i class="dot ${CATEGORIES[r.project.cat].cls}"></i>${mark(r.project.short, query)}</a></td>
        <td>${mark(r.project.country, query)}</td>
      </tr>`;
    }));
    $("#pp-count").textContent = shown.length === rows.length ? plural(rows.length, "person", "people") : `${shown.length} of ${rows.length} people`;
    $("#pp-empty").hidden = shown.length > 0;
    $(".people", el).parentElement.hidden = shown.length === 0;
  }

  const sync = () => route.sync({
    q: state.q, sort: state.sort === "name" && state.dir === 1 ? "" : state.sort + (state.dir < 0 ? "-desc" : ""), person: state.person,
  });

  function focusPerson(id) {
    const row = document.getElementById("person-" + id);
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    row.classList.remove("is-flash");
    void row.offsetWidth;
    row.classList.add("is-flash");
  }

  $("#pp-q").addEventListener("input", debounce((e) => { state.q = e.target.value.trim(); state.person = ""; render(); sync(); }, 120));
  $("#pp-sort").addEventListener("change", (e) => { state.sort = e.target.value; state.dir = 1; render(); sync(); });
  el.addEventListener("click", (e) => {
    const sort = e.target.closest("[data-sort]");
    if (sort) {
      if (state.sort === sort.dataset.sort) state.dir *= -1; else { state.sort = sort.dataset.sort; state.dir = 1; }
      render(); sync();
      return;
    }
    if (e.target.closest("#pp-reset")) { state.q = ""; $("#pp-q").value = ""; render(); sync(); return; }
    const link = e.target.closest("[data-link]");
    if (link) {
      e.preventDefault();
      const target = document.getElementById("link-" + link.dataset.link);
      if (target) { target.open = true; target.scrollIntoView({ behavior: "smooth", block: "center" }); }
    }
  });

  return {
    show(params) {
      const [sortKey, sortDir] = (params.get("sort") || "name").split("-");
      state.sort = COLUMNS.some((c) => c.key === sortKey) ? sortKey : "name";
      state.dir = sortDir === "desc" ? -1 : 1;
      state.person = atlas.people.has(params.get("person")) ? params.get("person") : "";
      state.q = state.person ? "" : (params.get("q") || params.get("search") || "");
      $("#pp-q").value = state.q;
      render();
      sync();
      if (state.person) requestAnimationFrame(() => focusPerson(state.person));
    },
  };
}
