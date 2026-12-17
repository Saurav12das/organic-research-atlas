// Knowledge graph: one study's systems, findings, papers, people, crops and topics as a network.
// ?view=graph&study=<id>&node=<node id>. The trial pages embed the same viewer.
import { $, html, setHTML, plural } from "../lib/util.js";
import { siteFoot } from "../lib/present.js";
import { createGraphView } from "../lib/graph.js";
import { community, graphItem } from "../lib/community.js";

export function mount({ atlas, route, root }) {
  const el = $("#graph-root", root);
  const studies = atlas.projectList.slice().sort((a, b) => (b.findings.length + b.pubs.length) - (a.findings.length + a.pubs.length) || a.name.localeCompare(b.name));
  let current = null;
  let view = null;
  let token = 0;

  function actionsFor(n) {
    const key = n.id.slice(n.id.indexOf(":") + 1);
    const link = (label, href, extra = "") => html`<a class="btn btn-sm btn-primary" href="${href}" ${extra}>${label}</a>`;
    const project = current;
    let main = "";
    switch (n.type) {
      case "finding": main = html`<button type="button" class="btn btn-sm btn-primary" data-open-finding="${key}">Open the finding</button>`; break;
      case "measure": main = html`<button type="button" class="btn btn-sm btn-primary" data-open-series="${key}">Show the values</button>`; break;
      case "paper":
        if (project.page_url) main = link("Show in the trial's archive", `${project.page_url}?pub=${encodeURIComponent(key)}#publications`);
        else if (n.doi) main = html`<a class="btn btn-sm btn-primary ext" href="https://doi.org/${n.doi}" target="_blank" rel="noopener">Read the paper</a>`;
        break;
      case "person": if (n.indexed) main = html`<a class="btn btn-sm btn-primary" href="?view=network&person=${key}" data-person="${key}">Profile</a>`; break;
      case "study": main = html`<a class="btn btn-sm btn-primary" href="?trial=${key}" data-trial="${key}">${n.external ? "Open the study" : "Open on the map"}</a>`; break;
      case "domain": main = html`<a class="btn btn-sm btn-primary" href="?view=evidence&outcome=${encodeURIComponent(n.label)}" data-nav="evidence">Findings on this outcome</a>`; break;
      case "item": if (n.url) main = link("Open", n.url); break;
      default: break;
    }
    // The program's team can share something linked to any node of their own study.
    const share = community.enabled && n.type !== "item" && !n.external
      ? html`<a class="btn btn-sm" href="?view=programs&program=${project.id}&tab=share&link=${encodeURIComponent(n.id)}" data-nav="programs">Share something about this</a>`
      : "";
    return html`${main}${share}`;
  }

  async function load(project, nodeId) {
    const mine = ++token;
    current = project;
    setHTML(el, html`
      <div class="page">
        <div class="page-head">
          <p class="kicker">Knowledge graph</p>
          <h1>${project.name}</h1>
          <p class="page-sub">What the atlas records about this study, as a network: its management systems, findings,
            results by system, papers, people, crops and topics. Every link names its source.
            ${project.page_url ? html`The <a href="${project.page_url}#graph">full trial page</a> shows the same graph next to the papers.` : ""}</p>
        </div>
        <div class="filterbar">
          <label><span class="label">Study</span>
            <select class="select" id="graph-study">${studies.map((p) => html`<option value="${p.id}" ${p.id === project.id ? "selected" : ""}>${p.short} · ${plural(p.findings.length, "finding")}${p.pubs.length ? `, ${p.pubs.length} papers` : ""}</option>`)}</select></label>
          <span class="filterbar-count kg-foot">
            <a href="data/graph/${project.id}.json" download>This graph as JSON</a>
            <a href="data/knowledge-graph.jsonl" download>Every study, one sentence per link (JSONL)</a>
          </span>
        </div>
        <div id="graph-canvas"><p class="note-line">Loading the graph…</p></div>
      </div>
      ${siteFoot(atlas)}`);
    $("#graph-study", el).addEventListener("change", (e) => route.go("graph", { study: e.target.value }));

    let data;
    try {
      const res = await fetch(`data/graph/${project.id}.json`, { cache: "no-cache" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      data = await res.json();
    } catch (error) {
      if (mine === token) setHTML($("#graph-canvas", el), html`<div class="empty panel"><strong>The graph did not load.</strong>${error.message}</div>`);
      return;
    }
    if (mine !== token) return;
    view = createGraphView($("#graph-canvas", el), {
      data,
      actionsFor,
      onSelect: (n) => route.sync({ study: project.id, node: n ? n.id : null }),
    });
    if (nodeId) view.select(nodeId);
    // Items the program shared join the graph: public ones for everyone, team ones for its members.
    community.publishedItems(project.id, { team: true })
      .then((rows) => { if (mine === token && rows.length) view.addItems(rows.map(graphItem)); })
      .catch(() => {});
  }

  return {
    show(params) {
      const id = params.get("study") || params.get("trial");
      const project = atlas.projects.get(id) || atlas.projects.get("rodale-fst") || atlas.projectList[0];
      document.title = `Knowledge graph · ${project.short} · Organic Research Atlas`;
      if (!current || current.id !== project.id) load(project, params.get("node"));
      else if (params.get("node") && view) view.select(params.get("node"));
    },
  };
}
