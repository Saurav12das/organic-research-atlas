// Connections view: every finding traced from where it was measured to what it found.
//
// The atlas is a layered graph, not a web: every link between a place, a person, a practice
// and a result runs through a study. A flow diagram shows that structure without the tangle
// a free-form network would make of it.
import { $, $$, html, setHTML, plural, bindTips } from "../lib/util.js";
import { CATEGORIES } from "../lib/store.js";
import { hero, siteFoot, callout, direction, estimateParts, hasNumber, domainShort, term } from "../lib/present.js";
import { layoutFlow, flowFigure, focusFlow } from "../lib/flow.js";

const one = (key, label = key) => (key ? [{ key: String(key), label: String(label) }] : []);
const many = (list) => list.map((value) => ({ key: value, label: value }));

// What the first column can be. `multi` marks an attribute a study can have several of.
const STARTS = [
  { id: "region", label: "Region", noun: "region", nouns: "regions", values: (f) => one(f.project.continent) },
  { id: "country", label: "Country", noun: "country", nouns: "countries", values: (f) => one(f.project.country) },
  { id: "climate", label: "Climate", noun: "climate zone", nouns: "climate zones", empty: "No field site", values: (f) => one(f.project.climate_zone) },
  { id: "type", label: "Study type", noun: "study type", nouns: "study types", values: (f) => one(f.project.cat, CATEGORIES[f.project.cat].label) },
  { id: "practice", label: "Practice", noun: "practice", nouns: "practices", multi: true, empty: "None listed", values: (f) => many(f.project.practices) },
  { id: "crop", label: "Crop", noun: "crop", nouns: "crops", multi: true, empty: "No crop", values: (f) => many(f.project.crops) },
  { id: "person", label: "Researcher", noun: "researcher", nouns: "researchers", multi: true, empty: "No one named", values: (f) => f.project.team.map((t) => ({ key: t.person.id, label: t.person.name })) },
  { id: "decade", label: "Decade published", noun: "decade", nouns: "decades", sort: "key", empty: "No year", values: (f) => (f.year ? one(Math.floor(f.year / 10) * 10, `${Math.floor(f.year / 10) * 10}s`) : []) },
];

const RESULTS = {
  pos: { key: "pos", label: "Higher", long: "Higher than the comparator", tone: "pos" },
  neg: { key: "neg", label: "Lower", long: "Lower than the comparator", tone: "neg" },
  mixed: { key: "mixed", label: "Both ways", long: "Higher in some measures, lower in others", tone: "none" },
  zero: { key: "zero", label: "No clear difference", long: "No clear difference from the comparator", tone: "none" },
  none: { key: "none", label: "In words only", long: "Described in words, no number", tone: "none" },
};
// Grey strands carry no single direction: a mixed result, no difference, or words only.
const NO_DIRECTION = "No single direction: both ways, no clear difference, or words only";
const resultOf = (f) => RESULTS[direction(f) || "none"];

export function mount({ atlas, route, root }) {
  const el = $("#connections-root", root);
  const state = { from: "region", studies: true, pick: "" };
  const findings = atlas.evidence;
  const items = findings.map((f) => ({ id: f.id, f, tone: resultOf(f).tone }));
  const total = items.length;
  const tally = { pos: 0, neg: 0, mixed: 0, zero: 0, none: 0 };
  for (const f of findings) tally[resultOf(f).key] += 1;
  const numberedSplit = ["pos", "neg", "mixed", "zero"].filter((k) => tally[k])
    .map((k) => `${tally[k]} ${RESULTS[k].label.toLowerCase()}`).join(", ");
  const numbered = findings.filter(hasNumber).length;
  let model = null;

  // The shape of the data decides the shape of the diagram, so say what that shape is.
  const teams = atlas.projectList.filter((p) => p.team.length).length;
  const oneStudyEach = atlas.peopleList.every((person) => person.credits.length === 1);
  const whyFlow = oneStudyEach
    ? `Every link in the atlas runs through a study. Each of the ${atlas.peopleList.length} researchers is credited on exactly one study, and places, practices and results attach to studies too. Drawn as a free network, people and studies fall apart into ${teams} separate clusters, one per study. Drawn in columns, every path can be followed.`
    : "Every link in the atlas runs through a study: people, places, practices and results all attach to studies. Drawn in columns, every path can be followed from one end to the other.";

  const wrap = (column) => ({ ...column, values: (item) => column.values(item.f) });
  const STUDY = { id: "study", label: "Study", count: false, values: (f) => [{ key: f.project.id, label: f.project.short }] };
  const OUTCOME = { id: "outcome", label: "Outcome measured", values: (f) => one(f.outcome_domain, domainShort(f.outcome_domain)) };
  const RESULT = { id: "result", label: "Result", order: Object.keys(RESULTS), values: (f) => [resultOf(f)] };

  setHTML(el, html`
    ${hero({
      kind: "links",
      kicker: "Connections",
      title: "How the evidence connects",
      lead: "Follow every finding from where it was measured, through the study that produced it, to what it measured and what it found.",
      stats: [
        { value: total, label: "findings, one strand each", tone: "field" },
        { value: atlas.projectList.length, label: "studies they pass through", tone: "sun" },
        { value: atlas.countries.length, label: "countries", tone: "cool" },
        { value: new Set(findings.map((f) => f.outcome_domain)).size, label: "outcome areas", tone: "clover" },
        { value: numbered, unit: ` of ${total}`, label: "report a number or range", tone: "warm" },
      ],
    })}
    <div class="page">
      <figure class="chart flow-card">
        <figcaption>
          <h3 id="cx-title"></h3>
          <p id="cx-lead"></p>
        </figcaption>
        <div class="flow-tools">
          <div class="chips" id="cx-from" role="group" aria-label="Start the flow from">
            <span class="chips-label">Start from</span>
            ${STARTS.map((s) => html`<button type="button" class="chip" data-from="${s.id}" aria-pressed="false">${s.label}</button>`)}
          </div>
          <label class="check"><input type="checkbox" id="cx-studies" checked> Show each study</label>
        </div>
        <div class="legend-inline flow-legend" aria-label="Strand colours">
          <span><i class="key-bar key-cool"></i>${RESULTS.pos.long}</span>
          <span><i class="key-bar key-warm"></i>${RESULTS.neg.long}</span>
          <span><i class="key-bar key-none"></i>${term("narrative", NO_DIRECTION)}</span>
        </div>
        <p class="flow-hint" aria-hidden="true">Swipe sideways to follow a strand to its result →</p>
        <div id="cx-flow"></div>
        <p class="chart-foot" id="cx-foot"></p>
      </figure>

      <div class="callouts">
        ${callout({ glyph: "info", title: "How to read it", body: "Each strand is one finding. Follow it left to right. Select a box to keep everything connected to it lit, and select a strand to read the finding." })}
        ${callout({ tone: "sky", glyph: "layers", title: "Why a flow and not a web", body: whyFlow })}
        ${callout({ tone: "sun", glyph: "alert", title: "Blue and orange are directions, not verdicts", body: "A lower nitrate loss and a lower yield are both orange. Read the finding before judging which way is better." })}
      </div>

      <section class="block" id="cx-list-block">
        <div class="block-head">
          <div><h2 id="cx-list-title">Findings</h2><p id="cx-list-note"></p></div>
          <div class="block-tools"><button type="button" class="btn" id="cx-clear" hidden>Clear selection</button></div>
        </div>
        <div class="table-scroll"><table class="plain flow-table">
          <thead id="cx-head"></thead>
          <tbody id="cx-body"></tbody>
        </table></div>
      </section>
    </div>
    ${siteFoot(atlas)}
  `);

  const start = () => STARTS.find((s) => s.id === state.from) || STARTS[0];
  const pinned = () => (model && state.pick ? model.nodes.get(state.pick) || null : null);

  function sync() {
    route.sync({ from: state.from === "region" ? "" : state.from, studies: state.studies ? "" : "0", pick: state.pick });
  }

  function render() {
    const first = start();
    const columns = [first, ...(state.studies ? [STUDY] : []), OUTCOME, RESULT].map(wrap);
    model = layoutFlow(columns, items);
    if (state.pick && !model.nodes.has(state.pick)) state.pick = "";

    for (const chip of $$("[data-from]", el)) chip.setAttribute("aria-pressed", String(chip.dataset.from === state.from));
    $("#cx-studies", el).checked = state.studies;

    // Name the biggest box in the first column, unless several are tied for it.
    const named = model.cols[0].nodes.filter((n) => n.key !== "");
    const most = Math.max(0, ...named.map((n) => n.items.size));
    const top = named.filter((n) => n.items.size === most);
    const leadText = !top.length ? ""
      : top.length === 1 ? `${top[0].label} is the ${first.noun} behind the most findings: ${most} of ${total}.`
      : top.length === named.length ? `Each of the ${named.length} ${first.nouns} is behind ${plural(most, "finding")}.`
      : `${top.length} of the ${named.length} ${first.nouns} are tied for the most findings, ${most} each.`;
    $("#cx-title", el).textContent = `From ${first.label.toLowerCase()} to result`;
    $("#cx-lead", el).textContent = [
      leadText,
      `${numbered} of ${total} findings report a number or a range (${numberedSplit}); the other ${tally.none} are described in words only.`,
    ].join(" ");
    setHTML($("#cx-flow", el), flowFigure(model, {
      label: `Flow diagram: ${total} findings from ${first.label.toLowerCase()} to result. The table below lists the same findings.`,
      pinned: state.pick,
    }));
    const strands = model.strands.filter((s) => s.gap === 0).length;
    $("#cx-foot", el).textContent = (first.multi && strands > total
      ? `A study can have more than one ${first.noun}, so its findings leave the first column once for each: ${strands} strands for ${total} findings. `
      : `Every column holds the same ${total} findings. `)
      + "Each strand is one finding; the table below lists the same findings.";
    focusFlow(el, model, pinned() ? { node: pinned() } : null);
    renderList();
  }

  function renderList() {
    const node = pinned();
    const first = start();
    const shown = items.filter((item) => !node || node.items.has(item))
      .sort((a, b) => a.f.project.short.localeCompare(b.f.project.short) || (a.f.year || 0) - (b.f.year || 0));
    $("#cx-clear", el).hidden = !node;
    $("#cx-list-title", el).textContent = node ? `Findings connected to ${node.label}` : "Every finding in the diagram";
    $("#cx-list-note", el).textContent = node
      ? `${plural(shown.length, "finding")} from ${plural(new Set(shown.map((i) => i.f.project.id)).size, "study", "studies")} pass through this ${node.col.label.toLowerCase()} box.`
      : `${plural(shown.length, "finding")}. Select a box in the diagram to narrow the list.`;
    setHTML($("#cx-head", el), html`<tr><th scope="col">Study</th><th scope="col">${first.label}</th><th scope="col">Outcome measured</th><th scope="col">Result</th><th scope="col">Finding</th></tr>`);
    setHTML($("#cx-body", el), shown.map(({ f, tone }) => {
      const est = estimateParts(f);
      const values = first.values(f).map((v) => v.label);
      return html`<tr>
        <th scope="row"><a href="?trial=${f.project.id}" data-trial="${f.project.id}">${f.project.short}</a><small>${f.project.country} · ${f.year || "n.d."}</small></th>
        <td>${values.length ? values.join(", ") : first.empty || "Not recorded"}</td>
        <td>${domainShort(f.outcome_domain)}</td>
        <td class="num"><span class="flow-result"><i class="key-bar key-${tone === "pos" ? "cool" : tone === "neg" ? "warm" : "none"}"></i>${est ? html`<b>${est.value}</b>` : ""}<span>${resultOf(f).label}</span></span></td>
        <td><button type="button" class="link-btn" data-open-finding="${f.id}">${f.outcome}</button></td>
      </tr>`;
    }));
  }

  // ---------- Hover, focus and selection ----------
  const flowBox = $("#cx-flow", el);
  // With the pointer away, a box reached by keyboard stays lit; otherwise the selected box does.
  const restore = () => {
    const active = document.activeElement?.closest?.(".fl-node");
    const keyed = active && flowBox.contains(active) && active.matches(":focus-visible") ? model.nodes.get(active.dataset.node) : null;
    const node = keyed || pinned();
    focusFlow(el, model, node ? { node } : null);
  };
  const focusOn = (target) => {
    const nodeEl = target.closest?.(".fl-node");
    if (nodeEl) return focusFlow(el, model, { node: model.nodes.get(nodeEl.dataset.node) });
    const strandEl = target.closest?.(".fl-strand");
    if (strandEl) return focusFlow(el, model, { item: model.strands[Number(strandEl.dataset.strand)].item });
    return restore();
  };
  flowBox.addEventListener("pointerover", (e) => focusOn(e.target));
  flowBox.addEventListener("pointerleave", restore);
  flowBox.addEventListener("focusin", (e) => focusOn(e.target));
  flowBox.addEventListener("focusout", restore);
  flowBox.addEventListener("click", (e) => {
    const nodeEl = e.target.closest(".fl-node");
    if (!nodeEl) return;
    state.pick = state.pick === nodeEl.dataset.node ? "" : nodeEl.dataset.node;
    for (const other of $$(".fl-node", flowBox)) other.setAttribute("aria-pressed", String(other.dataset.node === state.pick));
    restore();
    renderList();
    sync();
  });

  el.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-from]");
    if (chip) {
      state.from = chip.dataset.from;
      if (state.pick && !/^(study|outcome|result):/.test(state.pick)) state.pick = "";
      render();
      sync();
      return;
    }
    if (e.target.closest("#cx-clear")) {
      state.pick = "";
      render();
      sync();
    }
  });
  $("#cx-studies", el).addEventListener("change", (e) => {
    state.studies = e.target.checked;
    if (!state.studies && state.pick.startsWith("study:")) state.pick = "";
    render();
    sync();
  });

  bindTips(el, ".fl-node, .fl-strand", (target) => {
      if (!model) return null;
      const nodeEl = target.closest?.(".fl-node");
      if (nodeEl) {
        const node = model.nodes.get(nodeEl.dataset.node);
        if (!node) return null;
        const mine = [...node.items];
        const count = (tone) => mine.filter((item) => item.tone === tone).length;
        const studies = new Set(mine.map((item) => item.f.project.id)).size;
        return html`<b>${node.label}</b>
          <span>${node.col.label} · ${plural(mine.length, "finding")}${node.col.id === "study" ? "" : ` from ${plural(studies, "study", "studies")}`}</span>
          <span class="tip-rows">
            ${[["pos", "cool"], ["neg", "warm"], ["none", "none"]].filter(([tone]) => count(tone)).map(([tone, key]) => html`<span class="tip-row">
              <i class="key-bar key-${key}"></i><span class="v">${count(tone)}</span><span>${tone === "none" ? NO_DIRECTION : RESULTS[tone].long}</span><span></span></span>`)}
          </span>
          <span>Select to keep this path lit</span>`;
      }
      const strandEl = target.closest?.(".fl-strand");
      if (strandEl) {
        const { f } = model.strands[Number(strandEl.dataset.strand)].item;
        const est = estimateParts(f);
        return html`<b>${f.outcome}</b>
          <span>${f.project.short} · ${f.project.country} · ${f.year || "n.d."}</span>
          <span class="tip-rows"><span class="tip-row"><i class="key-bar key-${resultOf(f).tone === "pos" ? "cool" : resultOf(f).tone === "neg" ? "warm" : "none"}"></i>
            <span class="v">${est ? est.value : "In words"}</span><span>${resultOf(f).long}</span><span></span></span></span>
          <span>Select to read the finding</span>`;
      }
      return null;
  });

  return {
    show(params) {
      state.from = STARTS.some((s) => s.id === params.get("from")) ? params.get("from") : "region";
      state.studies = params.get("studies") !== "0";
      state.pick = params.get("pick") || "";
      render();
    },
  };
}
