// Trials view: every study on one time axis, and up to four compared side by side.
import { $, $$, html, setHTML, plural, bindTips, copyText, toast, uniq } from "../lib/util.js";
import { CATEGORIES } from "../lib/store.js";
import { estimateParts } from "../lib/present.js";

const MAX_COMPARE = 4;
const DEFAULT_COMPARE = ["dok", "rodale-fst", "russell-ranch", "wicst"];
const PRESETS = [
  { key: "carbon", label: "Soil carbon landmarks", ids: ["dok", "rodale-fst", "russell-ranch", "wicst"] },
  { key: "europe", label: "European long-term trials", ids: ["dok", "nafferton", "foulum", "wiesengut"] },
  { key: "syscom", label: "DOK and the SysCom tropics", ids: ["dok", "syscom-kenya", "syscom-india", "syscom-bolivia"] },
  { key: "health", label: "Diet and health studies", ids: ["organiko", "nutrinet"] },
];
const SORTS = {
  start: { label: "Oldest first", fn: (a, b) => a.span.start - b.span.start || a.name.localeCompare(b.name) },
  length: { label: "Longest running", fn: (a, b) => (b.span.end - b.span.start) - (a.span.end - a.span.start) || a.span.start - b.span.start },
  name: { label: "A to Z", fn: (a, b) => a.name.localeCompare(b.name) },
  country: { label: "By country", fn: (a, b) => a.country.localeCompare(b.country) || a.span.start - b.span.start },
};

/** The studies most like `p`: shared climate, practices, crops and topics. */
function similarTo(p, all, n = 3) {
  const shared = (a, b) => a.filter((x) => b.includes(x)).length;
  return all.filter((o) => o.id !== p.id).map((o) => ({
    o,
    score: (o.cat === p.cat ? 3 : 0) + (o.climate_zone && o.climate_zone === p.climate_zone ? 3 : 0) +
      shared(o.practices, p.practices) + shared(o.crops, p.crops) + shared(o.topics, p.topics),
  })).sort((a, b) => b.score - a.score || a.o.span.start - b.o.span.start).slice(0, n).map((x) => x.o.id);
}

export function mount({ atlas, route, root }) {
  const el = $("#trials-root", root);
  const state = { compare: [...DEFAULT_COMPARE], sort: "start", like: null };
  const axisMin = Math.floor((atlas.axis.min - 1) / 2) * 2;
  const axisMax = atlas.axis.max + 1;
  const pos = (year) => ((year - axisMin) / (axisMax - axisMin)) * 100;
  const decades = [];
  for (let y = Math.ceil(axisMin / 10) * 10; y <= axisMax; y += 10) decades.push(y);
  const findingById = new Map(atlas.evidence.map((e) => [e.id, e]));

  setHTML(el, html`
    <header class="page-head">
      <h1>Trials</h1>
      <p class="page-sub">Every study on one time axis. Tick up to four to compare how they were designed and what they measured.</p>
    </header>

    <section class="block block-flush">
      <div class="block-head">
        <div><h2>Timeline, ${atlas.axis.min} to ${atlas.axis.max}</h2>
        <p>A bar spans the years a study covers. A ring marks the year one of its findings was published.</p></div>
        <div class="block-tools">
          <div class="legend-inline">
            ${Object.values(CATEGORIES).map((c) => html`<span><i class="dot ${c.cls}"></i>${c.label}</span>`)}
            <span><i class="tl-ring"></i>Finding</span>
          </div>
          <label><span class="sr-only">Sort studies</span>
            <select class="select" id="tl-sort">${Object.entries(SORTS).map(([k, v]) => html`<option value="${k}">${v.label}</option>`)}</select>
          </label>
        </div>
      </div>
      <div class="timeline" id="timeline"></div>
    </section>

    <section class="block" id="compare-block">
      <div class="block-head">
        <div><h2>Side by side</h2><p id="compare-note"></p></div>
        <div class="block-tools">
          <button type="button" class="btn" id="compare-link">Copy link to this comparison</button>
          <button type="button" class="btn btn-ghost" id="compare-clear">Clear</button>
        </div>
      </div>
      <div class="chips" id="compare-presets" style="margin-bottom:14px">
        <span class="chips-label">Start from</span>
        ${PRESETS.map((p) => html`<button type="button" class="chip" data-preset="${p.key}" aria-pressed="false">${p.label}</button>`)}
      </div>
      <div id="compare-body"></div>
    </section>

    <div class="tray" id="compare-tray" hidden>
      <span id="tray-text"></span>
      <button type="button" class="btn btn-primary btn-sm" id="tray-go">See comparison</button>
    </div>`);

  function renderTimeline() {
    const list = [...atlas.projectList].sort(SORTS[state.sort].fn);
    const full = state.compare.length >= MAX_COMPARE;
    setHTML($("#timeline"), html`
      <div class="tl-row tl-head" aria-hidden="true">
        <span></span><span>Study</span>
        <span class="tl-track">${decades.map((y) => html`<em style="left:${pos(y).toFixed(2)}%">${y}</em>`)}</span>
        <span class="tl-len">Span</span>
      </div>
      ${list.map((p) => {
        const on = state.compare.includes(p.id);
        const left = pos(p.span.start);
        const width = Math.max(pos(p.span.end + (p.span.ongoing ? 0 : 1)) - left, 0.9);
        return html`<div class="tl-row ${CATEGORIES[p.cat].cls}${on ? " is-on" : ""}">
          <label class="tl-check" title="${on ? "Remove from comparison" : full ? "Remove one study to add another" : "Add to comparison"}">
            <input type="checkbox" data-compare="${p.id}" ${on ? "checked" : ""} ${!on && full ? "disabled" : ""}>
            <span class="sr-only">Compare ${p.name}</span>
          </label>
          <a class="tl-name" href="?trial=${p.id}" data-trial="${p.id}"><b>${p.name}</b><small>${p.place}</small></a>
          <span class="tl-track">
            ${decades.map((y) => html`<i class="tl-grid" style="left:${pos(y).toFixed(2)}%"></i>`)}
            <i class="tl-bar${p.span.ongoing ? " is-ongoing" : ""}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></i>
            ${p.findings.filter((f) => f.year).map((f) => html`<button type="button" class="tl-dot" style="left:${pos(f.year + 0.5).toFixed(2)}%" data-finding-dot="${f.id}" aria-label="${f.year}: ${f.outcome}"></button>`)}
          </span>
          <span class="tl-len num">${p.span.label}</span>
        </div>`;
      })}`);
  }

  // Soil description plus its reference group, unless the description already names the group.
  const soilText = (p) => {
    if (!p.soil) return p.soil_group || "";
    const group = p.soil_group || "";
    const named = group && p.soil.toLowerCase().includes(group.toLowerCase().split(/[\s/]/)[0].replace(/s$/, ""));
    return group && !named ? `${p.soil} (${group})` : p.soil;
  };
  const row = (label, cells) => html`<tr><th scope="row">${label}</th>${cells}</tr>`;
  const cellText = (value) => {
    const text = Array.isArray(value) ? value.join(", ") : value;
    return html`<td>${text || html`<span class="none">Not recorded</span>`}</td>`;
  };

  function renderCompare() {
    const picked = state.compare.map((id) => atlas.projects.get(id)).filter(Boolean);
    for (const chip of $$("[data-preset]", el)) {
      const preset = PRESETS.find((p) => p.key === chip.dataset.preset);
      chip.setAttribute("aria-pressed", preset.ids.length === state.compare.length && preset.ids.every((id) => state.compare.includes(id)));
    }
    const note = $("#compare-note");
    if (state.like && picked[0]?.id === state.like && picked.length > 1) {
      note.textContent = `${picked[0].short} beside the ${picked.length - 1 === 1 ? "study" : picked.length - 1 + " studies"} most like it, judged by shared climate, practices, crops and topics. Change the selection in the timeline above.`;
    } else {
      note.textContent = picked.length
        ? `${plural(picked.length, "study", "studies")} selected. Tick or untick studies in the timeline above to change the columns.`
        : "Nothing selected yet.";
    }
    $("#compare-link").disabled = !picked.length;
    $("#compare-clear").hidden = !picked.length;
    if (!picked.length) {
      setHTML($("#compare-body"), html`<div class="empty panel"><strong>Pick studies to compare.</strong>Tick up to four in the timeline, or start from one of the sets above.</div>`);
      return;
    }
    const sampling = (p) => uniq(p.findings.filter((f) => f.sampling_depth_cm).map((f) =>
      f.sampling_depth_cm + (f.esm_standardized === true ? ", equivalent soil mass" : f.esm_standardized === false ? ", fixed depth" : "")));
    setHTML($("#compare-body"), html`<div class="table-scroll"><table class="compare" style="--cols:${picked.length}">
      <thead><tr>
        <td></td>
        ${picked.map((p) => html`<th scope="col" class="${CATEGORIES[p.cat].cls}">
          <span class="compare-top"><i class="dot ${CATEGORIES[p.cat].cls}"></i><span class="kicker">${p.design}</span>
            <button type="button" class="icon-btn" data-remove="${p.id}" aria-label="Remove ${p.name}" title="Remove">×</button></span>
          <a href="?trial=${p.id}" data-trial="${p.id}">${p.name}</a>
          <small>${p.place}</small>
        </th>`)}
      </tr></thead>
      <tbody>
        ${row("Years covered", picked.map((p) => cellText(p.span.long)))}
        ${row("Climate", picked.map((p) => cellText(p.climate_zone)))}
        ${row("Soil", picked.map((p) => cellText(soilText(p))))}
        ${row("Crops", picked.map((p) => cellText(p.crops)))}
        ${row("Practices", picked.map((p) => cellText(p.practices)))}
        ${row("Organic system", picked.map((p) => cellText(p.nutrient_source)))}
        ${row("Compared with", picked.map((p) => cellText(p.control_arm)))}
        ${row("Soil sampling", picked.map((p) => cellText(sampling(p))))}
        ${row("Findings", picked.map((p) => html`<td>${p.findings.length ? html`<ul class="compare-findings">${p.findings.map((f) => {
          const est = estimateParts(f);
          return html`<li><a href="?view=evidence&finding=${f.id}" data-finding-link="${f.id}">${f.outcome}</a>
            <span>${est ? html`<b class="num">${est.value}</b> · ` : ""}${f.outcome_domain} · ${f.year || "n.d."}</span></li>`;
        })}</ul>` : html`<span class="none">None indexed</span>`}</td>`))}
        ${row("People", picked.map((p) => html`<td>${p.team.map((t, i) => html`${i ? ", " : ""}<a href="?view=network&person=${t.person.id}" data-person="${t.person.id}">${t.person.name}</a>`)}</td>`))}
        ${row("Sources", picked.map((p) => html`<td><a href="?trial=${p.id}" data-trial="${p.id}">${plural(p.sourceList.length, "source")}</a>${p.pubs.length ? html`, <a href="${p.page_url || ""}#publications">${plural(p.pubs.length, "archived paper")}</a>` : ""}</td>`))}
      </tbody>
    </table></div>`);
  }

  function updateTray() {
    const tray = $("#compare-tray");
    const block = $("#compare-block");
    const visible = block.getBoundingClientRect().top < innerHeight - 120;
    tray.hidden = visible || !state.compare.length || root.hidden;
    if (!tray.hidden) {
      $("#tray-text").textContent = `${state.compare.length} of ${MAX_COMPARE} selected: ` +
        state.compare.map((id) => atlas.projects.get(id)?.short).filter(Boolean).join(", ");
    }
  }

  // The default comparison keeps the URL clean; "none" records a deliberately empty one.
  const isDefault = () => !state.like && state.compare.join() === DEFAULT_COMPARE.join();
  const sync = () => route.sync({
    compare: isDefault() ? "" : state.compare.length ? state.compare : "none",
    sort: state.sort !== "start" ? state.sort : "",
  });
  function update() { renderTimeline(); renderCompare(); updateTray(); sync(); }

  el.addEventListener("change", (e) => {
    const box = e.target.closest("[data-compare]");
    if (box) {
      const id = box.dataset.compare;
      state.like = null;
      if (box.checked && state.compare.length < MAX_COMPARE) state.compare.push(id);
      else state.compare = state.compare.filter((x) => x !== id);
      return update();
    }
    if (e.target.id === "tl-sort") { state.sort = e.target.value; renderTimeline(); sync(); }
  });
  el.addEventListener("click", (e) => {
    const preset = e.target.closest("[data-preset]");
    if (preset) { state.compare = [...PRESETS.find((p) => p.key === preset.dataset.preset).ids]; state.like = null; return update(); }
    const remove = e.target.closest("[data-remove]");
    if (remove) { state.compare = state.compare.filter((x) => x !== remove.dataset.remove); state.like = null; return update(); }
    if (e.target.closest("#compare-clear")) { state.compare = []; state.like = null; return update(); }
    if (e.target.closest("#compare-link")) {
      return copyText(location.origin + location.pathname + "?view=trials&compare=" + state.compare.join(",")).then((ok) => toast(ok ? "Link copied" : "Could not copy the link"));
    }
    if (e.target.closest("#tray-go")) return $("#compare-block").scrollIntoView({ behavior: "smooth", block: "start" });
    const dot = e.target.closest("[data-finding-dot]");
    if (dot) return route.go("evidence", { finding: dot.dataset.findingDot });
    const link = e.target.closest("[data-finding-link]");
    if (link && !e.metaKey && !e.ctrlKey) { e.preventDefault(); route.go("evidence", { finding: link.dataset.findingLink }); }
  });
  bindTips(el, "[data-finding-dot]", (target) => {
    const f = findingById.get(target.dataset.findingDot);
    if (!f) return null;
    const est = estimateParts(f);
    return html`<b>${f.outcome}</b>${est ? html`<span class="v">${est.value}</span> ` : ""}<span>${f.outcome_domain} · published ${f.year}</span><br><span>Select to read the finding</span>`;
  });
  addEventListener("scroll", updateTray, { passive: true });
  addEventListener("resize", updateTray);

  return {
    show(params) {
      const valid = (ids) => uniq(ids).filter((id) => atlas.projects.has(id)).slice(0, MAX_COMPARE);
      const like = params.get("like");
      state.like = null;
      if (like && atlas.projects.has(like)) {
        state.like = like;
        state.compare = [like, ...similarTo(atlas.projects.get(like), atlas.projectList)];
      } else if (params.has("compare")) {
        state.compare = params.get("compare") === "none" ? [] : valid(params.get("compare").split(","));
      } else {
        state.compare = [...DEFAULT_COMPARE].filter((id) => atlas.projects.has(id));
      }
      state.sort = SORTS[params.get("sort")] ? params.get("sort") : "start";
      $("#tl-sort").value = state.sort;
      renderTimeline();
      renderCompare();
      sync();
      requestAnimationFrame(updateTray);
    },
  };
}
