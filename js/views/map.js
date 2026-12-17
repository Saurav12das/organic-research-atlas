// Map view: an index column of studies beside a world map. Selecting a study
// swaps the index for its full record without leaving the page.
import { $, $$, html, setHTML, plural, debounce, icon, toast, copyText, countBy } from "../lib/util.js";
import { CATEGORIES } from "../lib/store.js";
import { parseQuery, matches, mark } from "../lib/search.js";
import { findingBlock, sourceLink } from "../lib/present.js";
import { seriesFigure } from "../lib/series.js";
import { publishedStudies } from "../lib/community.js";
import { asFinding } from "../lib/submissions.js";

const L = window.L;
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
const GEO_LABELS = [
  [59, -106, "North America"], [-34, -61, "South America"], [57, 34, "Europe"], [16, 18, "Africa"],
  [46, 88, "Asia"], [-25, 134, "Australia"], [28, -42, "Atlantic Ocean", true], [-22, 78, "Indian Ocean", true], [6, -140, "Pacific Ocean", true],
];

export function mount({ atlas, route, root }) {
  const filters = { q: "", type: "", region: "", topic: "", age: "" };
  const FINDINGS_SHOWN = 3;
  let selected = null;
  let base = "plain";
  let visible = atlas.projectList;
  const markerById = new Map();

  // ---------- Leaflet ----------
  const map = L.map("map", {
    zoomControl: false, minZoom: innerWidth < 860 ? 1 : 1.5, maxZoom: 17, zoomSnap: 0.5, zoomDelta: 0.5, worldCopyJump: true,
    maxBounds: [[-85, -540], [85, 540]], maxBoundsViscosity: 0.6,
  }).setView([28, -18], 2.5);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
  // Outlines and grid lines are drawn as SVG decoration (none of it is interactive): screen readers skip it.
  map.on("layeradd", () => { for (const svg of map.getContainer().querySelectorAll("svg.leaflet-zoom-animated")) svg.setAttribute("aria-hidden", "true"); });
  L.control.zoom({ position: "topright" }).addTo(map);

  // Image tiles show in satellite mode and, on the plain map, from DETAIL_ZOOM up. At a half zoom
  // step the browser scales them and leaves hairlines between tiles, so wherever tiles show the map
  // moves in whole steps. Below that the plain map is drawn from vectors and keeps its half steps.
  const DETAIL_ZOOM = 5;
  const STUDY_ZOOM = 6;
  const usesTiles = (zoom) => base === "satellite" || zoom >= DETAIL_ZOOM;
  const limitZoom = map._limitZoom;
  map._limitZoom = function (zoom) {
    const z = limitZoom.call(this, zoom);
    if (!usesTiles(z) || Number.isInteger(z)) return z;
    const down = Math.floor(z);
    const up = Math.ceil(z);
    if (down < this.getMinZoom()) return up;
    if (up > this.getMaxZoom()) return down;
    return z > this.getZoom() ? up : down;
  };
  // Fitting bounds snaps down to the map's step, so a fit that would land among the tiles uses whole steps.
  function flyToFit(bounds, options) {
    const step = map.options.zoomSnap;
    const padding = L.point(options.paddingTopLeft || [0, 0]).add(L.point(options.paddingBottomRight || [0, 0]));
    if (usesTiles(Math.min(options.maxZoom, map.getBoundsZoom(bounds, false, padding)))) map.options.zoomSnap = 1;
    map.flyToBounds(bounds, options);
    map.options.zoomSnap = step;
  }

  const pane = (name, z, interactive = false) => {
    const p = map.createPane(name);
    p.style.zIndex = z;
    if (!interactive) p.style.pointerEvents = "none";
    return name;
  };
  pane("land", 150);
  pane("lines", 210);
  pane("geoLabels", 350);

  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  let world = null;
  let states = null;
  // Under the detail tiles the land and sea take the tiles' own greys, so the map does not
  // flash white while they load.
  const TILE_LAND = "#efefef";
  const TILE_SEA = "#d0cfd4";
  const showsDetail = () => base !== "satellite" && map.getZoom() >= DETAIL_ZOOM;
  const worldStyle = () => base === "satellite"
    ? { color: "rgba(255,255,255,0.5)", weight: 0.7, fillOpacity: 0 }
    : showsDetail()
      ? { color: TILE_LAND, weight: 0.7, fillColor: TILE_LAND, fillOpacity: 1 }
      : { color: "#c3cec7", weight: 0.7, fillColor: token("--land"), fillOpacity: 1 };

  fetch("data/countries.geojson").then((r) => r.json()).then((geo) => {
    world = L.geoJSON(geo, { pane: "land", interactive: false, style: worldStyle, attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>' }).addTo(map);
  }).catch(() => {});
  fetch("data/us-states.geojson").then((r) => r.json()).then((geo) => {
    states = L.geoJSON(geo, { pane: "lines", interactive: false, style: { color: "#d3dbd5", weight: 0.7, fill: false } });
    refreshBase();
  }).catch(() => {});

  const graticule = L.layerGroup();
  for (let lng = -150; lng <= 180; lng += 30) {
    L.polyline([[-80, lng], [84, lng]], { pane: "lines", interactive: false, color: "#aebdb8", weight: 0.5, opacity: 0.45 }).addTo(graticule);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    L.polyline([[lat, -540], [lat, 540]], { pane: "lines", interactive: false, color: "#aebdb8", weight: lat === 0 ? 0.9 : 0.5, opacity: lat === 0 ? 0.7 : 0.45 }).addTo(graticule);
  }
  const geoLabels = L.layerGroup();
  for (const [lat, lng, name, water] of GEO_LABELS) {
    L.marker([lat, lng], {
      pane: "geoLabels", interactive: false, keyboard: false,
      icon: L.divIcon({ className: "geo-label" + (water ? " water" : ""), html: name, iconSize: [160, 16], iconAnchor: [80, 8] }),
    }).addTo(geoLabels);
  }

  const tileOpts = { maxZoom: 17, detectRetina: false };
  const grayTiles = L.tileLayer(ESRI + "Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", { ...tileOpts, maxNativeZoom: 16, attribution: "Detail tiles © Esri" });
  const satTiles = L.tileLayer(ESRI + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { ...tileOpts, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" });

  function refreshBase() {
    const z = map.getZoom();
    const sat = base === "satellite";
    const toggle = (layer, on) => { if (on) layer.addTo(map); else layer.remove(); };
    toggle(satTiles, sat);
    toggle(grayTiles, showsDetail());
    toggle(graticule, !sat && z < DETAIL_ZOOM);
    toggle(geoLabels, !sat && z < 4.5 && map.getSize().x >= 560);
    if (states) toggle(states, !sat && z >= 3.5 && z < DETAIL_ZOOM);
    if (world) world.setStyle(worldStyle());
    $("#map").classList.toggle("map-sat", sat);
    $("#map").style.background = sat ? "#1c2629" : showsDetail() ? TILE_SEA : "";
    if (usesTiles(z) && !Number.isInteger(z)) map.setZoom(z);
  }

  // ---------- Markers with light clustering ----------
  const markerLayer = L.layerGroup().addTo(map);
  const sizeFor = (p) => Math.round(13 + Math.min(p.years || 0, 50) * 0.28);

  function trialMarker(p) {
    const size = sizeFor(p);
    const marker = L.marker([p.lat, p.lng], {
      icon: L.divIcon({
        className: "mk-wrap", iconSize: [size, size], iconAnchor: [size / 2, size / 2],
        html: `<span class="mk ${CATEGORIES[p.cat].cls}${p.id === selected ? " is-selected" : ""}" data-mk="${p.id}"><span class="mk-dot"></span></span>`,
      }),
      zIndexOffset: p.id === selected ? 1000 : Math.round(100 - (p.years || 0)),
      riseOnHover: true,
    });
    if (p.id === selected) {
      marker.bindTooltip(p.short, { permanent: true, direction: "right", offset: [size / 2 + 4, 0], className: "map-label" });
    } else {
      const holds = [plural(p.findings.length, "finding"), p.series.length ? plural(p.series.length, "result series", "result series") : "", p.pubs.length ? plural(p.pubs.length, "archived paper") : ""].filter(Boolean).join(" · ");
      marker.bindTooltip(`<b>${escapeText(p.name)}</b><span>${escapeText(p.place)} · ${escapeText(p.span.long)}</span><span class="map-tip-more">${escapeText(holds)}</span>`, {
        direction: "top", offset: [0, -size / 2 - 2], className: "map-tip",
      });
    }
    marker.on("click", () => select(p.id));
    marker.on("mouseover", () => hotRow(p.id, true));
    marker.on("mouseout", () => hotRow(p.id, false));
    marker.on("add", () => marker.getElement()?.setAttribute("aria-label", `${p.name}, ${p.place}`));
    markerById.set(p.id, marker);
    return marker;
  }

  function clusterMarker(group) {
    const lat = group.items.reduce((s, p) => s + p.lat, 0) / group.items.length;
    const lng = group.items.reduce((s, p) => s + p.lng, 0) / group.items.length;
    const size = 26 + Math.min(group.items.length, 8) * 1.5;
    const marker = L.marker([lat, lng], {
      icon: L.divIcon({ className: "mk-wrap", iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: `<span class="mk-cluster">${group.items.length}</span>` }),
      zIndexOffset: 500,
    });
    const names = group.items.map((p) => escapeText(p.short)).join(", ");
    marker.bindTooltip(`<b>${group.items.length} studies</b><span>${names}</span>`, { direction: "top", offset: [0, -size / 2 - 2], className: "map-tip" });
    marker.on("click", () => flyToFit(L.latLngBounds(group.items.map((p) => [p.lat, p.lng])).pad(0.35), { maxZoom: 10, duration: 0.6 }));
    marker.on("add", () => marker.getElement()?.setAttribute("aria-label", `${group.items.length} studies: ${group.items.map((p) => p.short).join(", ")}. Zoom in.`));
    return marker;
  }

  function drawMarkers() {
    markerLayer.clearLayers();
    markerById.clear();
    const zoom = map.getZoom();
    const groups = [];
    const lone = [];
    for (const p of [...visible].sort((a, b) => (b.years || 0) - (a.years || 0))) {
      if (p.id === selected) { lone.push(p); continue; }
      const pt = map.project([p.lat, p.lng], zoom);
      const near = groups.find((g) => Math.hypot(g.x - pt.x, g.y - pt.y) < 24);
      if (near) {
        near.items.push(p);
        near.x = (near.x * (near.items.length - 1) + pt.x) / near.items.length;
        near.y = (near.y * (near.items.length - 1) + pt.y) / near.items.length;
      } else {
        groups.push({ x: pt.x, y: pt.y, items: [p] });
      }
    }
    for (const group of groups) {
      (group.items.length === 1 ? trialMarker(group.items[0]) : clusterMarker(group)).addTo(markerLayer);
    }
    for (const p of lone) trialMarker(p).addTo(markerLayer);
    const chosen = selected && atlas.projects.get(selected);
    if (chosen && !visible.includes(chosen)) trialMarker(chosen).addTo(markerLayer);
  }

  function fitAll(animate = true) {
    if (!visible.length) return;
    const bounds = L.latLngBounds(visible.map((p) => [p.lat, p.lng]));
    flyToFit(bounds.pad(0.12), { maxZoom: 6, animate, duration: 0.6, paddingTopLeft: [20, 56], paddingBottomRight: [20, 70] });
  }

  map.on("zoomend", () => { refreshBase(); drawMarkers(); });
  map.on("resize", refreshBase);

  // ---------- Index column ----------
  const listEl = $("#trial-list");
  const detailEl = $("#side-detail");
  const scrollEl = $("#side-scroll");

  function hotRow(id, on) {
    $(`.trial-row[data-id="${CSS.escape(id)}"]`, listEl)?.classList.toggle("is-hot", on);
  }
  function hotMarker(id, on) {
    markerById.get(id)?.getElement()?.querySelector(".mk")?.classList.toggle("is-hot", on);
  }

  function buildControls() {
    const types = countBy(atlas.projectList, (p) => p.cat);
    setHTML($("#map-types"), html`
      <button type="button" class="chip" data-type="" aria-pressed="true">All <span class="n">${atlas.projectList.length}</span></button>
      ${Object.entries(CATEGORIES).filter(([key]) => types.get(key)).map(([key, cat]) => html`
        <button type="button" class="chip" data-type="${key}" aria-pressed="false">
          <i class="dot ${cat.cls}"></i>${cat.short} <span class="n">${types.get(key)}</span>
        </button>`)}`);
    const regions = countBy(atlas.projectList, (p) => p.continent);
    for (const [name, n] of [...regions].sort((a, b) => b[1] - a[1])) $("#map-region").add(new Option(`${name} (${n})`, name));
    const topics = countBy(atlas.projectList, (p) => p.topics);
    for (const [name, n] of [...topics].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) $("#map-topic").add(new Option(`${name} (${n})`, name));
    const countries = atlas.countries.length;
    $("#side-summary").textContent =
      `Field trials and health studies that compare organic with conventional systems. ` +
      `The oldest has run since ${atlas.axis.min}, and every finding links to its published source.`;
    setHTML($("#side-stats"), html`
      <span class="side-stat"><b class="num">${atlas.projectList.length}</b><span>studies</span></span>
      <span class="side-stat"><b class="num">${countries}</b><span>countries</span></span>
      <a class="side-stat" href="?view=evidence" data-nav="evidence"><b class="num">${atlas.evidence.length}</b><span>findings</span></a>
      <a class="side-stat" href="?view=network" data-nav="network"><b class="num">${atlas.peopleList.length}</b><span>researchers</span></a>`);
  }

  function applyFilters() {
    const query = parseQuery(filters.q);
    visible = atlas.projectList.filter((p) =>
      matches(p.text, query) &&
      (!filters.type || p.cat === filters.type) &&
      (!filters.region || p.continent === filters.region) &&
      (!filters.topic || p.topics.includes(filters.topic)) &&
      (!filters.age || (p.years || 0) >= Number(filters.age)));
    renderList(query);
    drawMarkers();
  }

  function renderList(query) {
    const total = atlas.projectList.length;
    const filtered = visible.length !== total;
    setHTML($("#list-head"), html`
      <strong>${filtered ? `${visible.length} of ${total} studies` : `${total} studies`}</strong>
      ${filtered
        ? html`<button type="button" class="link-btn" id="map-clear">Clear filters</button>`
        : html`<span>Bars show years of data, ${atlas.axis.min}–${atlas.axis.max}</span>`}`);
    if (!visible.length) {
      setHTML(listEl, html`<li class="empty"><strong>No study matches these filters.</strong>Try a broader term such as a crop or a country.</li>`);
      return;
    }
    const { min, max } = atlas.axis;
    const pct = (year) => ((year - min) / (max - min)) * 100;
    setHTML(listEl, visible.map((p) => html`<li>
      <button type="button" class="trial-row ${CATEGORIES[p.cat].cls}" data-id="${p.id}">
        <i class="dot ${CATEGORIES[p.cat].cls}" title="${CATEGORIES[p.cat].label}"></i>
        <span class="trial-name">${mark(p.name, query)}</span>
        <span class="trial-years">${p.span.label}</span>
        <span class="trial-place">${mark(p.place, query)}</span>
        <span class="trial-count">${plural(p.findings.length, "finding")}</span>
        <span class="lifebar" aria-hidden="true"><i style="left:${pct(p.span.start).toFixed(1)}%;width:${Math.max(0, pct(p.span.end) - pct(p.span.start)).toFixed(1)}%"></i></span>
      </button>
    </li>`));
  }

  function fact(label, value) {
    const text = Array.isArray(value) ? value.join(", ") : value;
    return html`<dt>${label}</dt><dd>${text ? text : html`<span class="none">Not recorded</span>`}</dd>`;
  }

  function renderDetail(p) {
    const cat = CATEGORIES[p.cat];
    const soil = [p.soil, p.soil_group && p.soil_group !== p.soil ? `(${p.soil_group})` : null].filter(Boolean).join(" ");
    const climate = [p.climate_zone, p.climate && p.climate !== p.climate_zone ? p.climate : null].filter(Boolean).join(" · ");
    const isField = p.cat === "field";
    const bridges = atlas.peopleList.filter((r) => r.bridges.some((b) => b.project.id === p.id));
    // A long-running trial can carry many findings: the panel opens with the first few.
    const cut = p.findings.length > FINDINGS_SHOWN + 1 ? FINDINGS_SHOWN : p.findings.length;
    const firstFindings = p.findings.slice(0, cut);
    const moreFindings = p.findings.slice(cut);
    setHTML(detailEl, html`
      <div class="detail-bar">
        <button type="button" class="back-btn" id="detail-back">${icon("back")}All studies</button>
        <div>
          <button type="button" class="icon-btn" id="detail-link" title="Copy a link to this study" aria-label="Copy a link to this study">${icon("link")}</button>
          <button type="button" class="icon-btn" id="detail-close" title="Close" aria-label="Close study">${icon("close")}</button>
        </div>
      </div>
      <article class="detail">
        <div class="detail-kicker">
          <span class="badge"><i class="dot ${cat.cls}"></i>${p.design}</span>
          <span class="kicker">${p.country}</span>
        </div>
        <h1>${p.name}</h1>
        <p class="detail-where">${p.place} · <strong>${p.span.long}</strong></p>
        <p class="detail-focus">${p.focus}</p>
        <div class="detail-actions">
          ${p.page_url ? html`<a class="btn btn-primary" href="${p.page_url}">Full trial page ${icon("arrow")}</a>` : ""}
          <a class="btn" href="?view=trials&compare=${p.id}" id="detail-compare">Compare with others</a>
          ${p.findings.length ? html`<a class="btn" href="?view=connections&pick=study:${p.id}" data-nav="connections">Trace its findings</a>` : ""}
          ${p.findings.length || p.pubs.length ? html`<a class="btn" href="?view=graph&study=${p.id}" data-nav="graph">Knowledge graph</a>` : ""}
          ${base !== "satellite" && isField ? html`<button type="button" class="btn" id="detail-sat">See the site from above</button>` : ""}
        </div>

        <section class="detail-section">
          <h3>Findings <span class="n">${p.findings.length}</span></h3>
          ${p.findings.length
            ? firstFindings.map((f) => findingBlock(f, { showTrial: false }))
            : html`<p class="empty">No structured finding has been indexed for this study yet.</p>`}
          ${moreFindings.length ? html`
            <div id="detail-more" hidden>${moreFindings.map((f) => findingBlock(f, { showTrial: false }))}</div>
            <button type="button" class="btn detail-more-btn" id="detail-more-btn" aria-expanded="false" aria-controls="detail-more">Show ${moreFindings.length} more findings</button>` : ""}
          ${p.pubs.length ? html`<p style="margin-top:12px"><a href="${p.page_url || ""}#publications">${plural(p.pubs.length, "archived publication")} from this trial</a></p>` : ""}
        </section>
        <section class="detail-section" id="detail-community" hidden></section>

        ${p.series.length ? html`<section class="detail-section">
          <h3>Results by system <span class="n">${p.series.length}</span></h3>
          <div class="series-grid series-grid--one">${p.series.map((sr) => seriesFigure(sr))}</div>
        </section>` : ""}

        <section class="detail-section">
          <h3>Design</h3>
          <dl class="facts">
            ${fact("Study type", p.design)}
            ${fact("Location", html`${p.place} (${p.location_type.toLowerCase()})${p.location_note ? html`<br><small class="muted">${p.location_note}</small>` : ""}`)}
            ${isField ? fact("Crops", p.crops) : ""}
            ${fact(isField ? "Practices" : "Methods", p.practices)}
            ${fact(isField ? "Organic fertility" : "Exposure", p.nutrient_source)}
            ${fact("Compared with", p.control_arm)}
            ${isField ? fact("Soil", soil) : ""}
            ${isField ? fact("Climate", climate) : ""}
            ${fact("Topics", p.topics)}
          </dl>
        </section>

        <section class="detail-section">
          <h3>People <span class="n">${p.team.length}</span></h3>
          ${p.team.map((t) => html`<div class="person">
            <a class="person-name" href="?view=network&person=${t.person.id}" data-person="${t.person.id}">${t.person.name}</a>
            <span class="person-role">${t.role} · ${t.institution}</span>
            <span class="person-links">${t.person.orcid ? html`<a class="ext" href="https://orcid.org/${t.person.orcid}" target="_blank" rel="noopener">ORCID</a>` : ""}</span>
          </div>`)}
          ${bridges.length ? html`<p class="muted" style="margin-top:10px;font-size:var(--fs-sm)">Also published on this trial:
            ${bridges.map((r, i) => html`${i ? ", " : ""}<a href="?view=network&person=${r.id}" data-person="${r.id}">${r.name}</a>`)}.</p>` : ""}
        </section>

        <section class="detail-section">
          <h3>Sources <span class="n">${p.sourceList.length}</span></h3>
          <ul class="source-list">
            ${p.sourceList.map((s) => html`<li>${sourceLink(s)}${s.doi ? html`<span class="doi">doi:${s.doi}</span>` : ""}</li>`)}
          </ul>
        </section>
      </article>`);
  }

  function showSide() {
    const p = selected && atlas.projects.get(selected);
    $("#side-list").hidden = Boolean(p);
    detailEl.hidden = !p;
    if (p) {
      renderDetail(p);
      showCommunity(p);
    }
  }

  // Published community submissions about this study, loaded after the panel is drawn so the
  // curated record never waits on the program database. They are listed apart from the findings.
  function showCommunity(p) {
    publishedStudies().then((rows) => {
      const block = $("#detail-community");
      const mine = rows.filter((row) => row.atlas_project_id === p.id);
      if (!block || selected !== p.id || !mine.length) return;
      setHTML(block, html`
        <h3>Community submissions <span class="n">${mine.length}</span></h3>
        <p class="detail-note">Sent in through Add a study and published after an atlas admin checked them. They are not part of the curated findings or counts above.</p>
        ${mine.map((row) => findingBlock(asFinding(row, atlas), { showTrial: false, showSeries: false }))}`);
      block.hidden = false;
    }).catch(() => { /* the program database is unreachable: the curated record stands alone */ });
  }

  const urlState = () => ({ trial: selected, q: filters.q, type: filters.type, region: filters.region, topic: filters.topic, age: filters.age });
  const sync = () => route.sync(urlState());

  function select(id, { fly = true, push = true } = {}) {
    if (id && !atlas.projects.has(id)) id = null;
    const previousScroll = selected ? null : scrollEl.scrollTop;
    selected = id;
    if (push) route.push(urlState());
    showSide();
    drawMarkers();
    document.title = id ? `${atlas.projects.get(id).name} · Organic Research Atlas` : "Organic Research Atlas";
    if (id) {
      const p = atlas.projects.get(id);
      scrollEl.scrollTop = 0;
      if (matchMedia("(max-width: 860px)").matches) window.scrollTo({ top: 0 });
      if (fly) map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), STUDY_ZOOM), { duration: 0.7 });
      if (previousScroll != null) scrollEl.dataset.listScroll = String(previousScroll);
    } else {
      scrollEl.scrollTop = Number(scrollEl.dataset.listScroll || 0);
    }
  }

  // ---------- Events ----------
  const onFilter = () => { applyFilters(); sync(); };
  $("#map-q").addEventListener("input", debounce(() => { filters.q = $("#map-q").value.trim(); onFilter(); }, 120));
  $("#map-types").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-type]");
    if (!chip) return;
    filters.type = chip.dataset.type;
    for (const c of $$("[data-type]", $("#map-types"))) c.setAttribute("aria-pressed", c === chip);
    onFilter();
  });
  for (const [id, key] of [["map-region", "region"], ["map-topic", "topic"], ["map-age", "age"]]) {
    $("#" + id).addEventListener("change", (e) => { filters[key] = e.target.value; onFilter(); });
  }
  root.addEventListener("click", (e) => {
    const row = e.target.closest(".trial-row");
    if (row) return select(row.dataset.id);
    if (e.target.closest("#map-clear")) {
      Object.keys(filters).forEach((k) => { filters[k] = ""; });
      writeControls();
      return onFilter();
    }
    if (e.target.closest("#detail-back, #detail-close")) return select(null);
    if (e.target.closest("#detail-link")) {
      return copyText(location.origin + location.pathname + "?trial=" + selected).then((ok) => toast(ok ? "Link copied" : "Could not copy the link"));
    }
    const more = e.target.closest("#detail-more-btn");
    if (more) {
      const rest = $("#detail-more", detailEl);
      const open = rest.hidden;
      rest.hidden = !open;
      more.setAttribute("aria-expanded", String(open));
      more.textContent = open ? "Show fewer findings" : `Show ${rest.children.length} more findings`;
      return;
    }
    if (e.target.closest("#detail-sat")) {
      const p = atlas.projects.get(selected);
      setBase("satellite");
      map.flyTo([p.lat, p.lng], 15, { duration: 0.9 });
      showSide();
      return;
    }
    const compare = e.target.closest("#detail-compare");
    if (compare && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      route.go("trials", { compare: selected });
    }
  });
  listEl.addEventListener("pointerover", (e) => { const row = e.target.closest(".trial-row"); if (row) hotMarker(row.dataset.id, true); });
  listEl.addEventListener("pointerout", (e) => { const row = e.target.closest(".trial-row"); if (row) hotMarker(row.dataset.id, false); });
  $("#map-fit").addEventListener("click", () => fitAll());
  function setBase(next) {
    base = next;
    for (const b of $$("[data-base]", root)) b.setAttribute("aria-pressed", b.dataset.base === base);
    refreshBase();
  }
  $(".seg", root).addEventListener("click", (e) => {
    const btn = e.target.closest("[data-base]");
    if (btn) { setBase(btn.dataset.base); if (selected) showSide(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && selected && !root.hidden && !$("#search-dialog").open) select(null);
  });

  function writeControls() {
    $("#map-q").value = filters.q;
    $("#map-region").value = filters.region;
    $("#map-topic").value = filters.topic;
    $("#map-age").value = filters.age;
    for (const c of $$("[data-type]", $("#map-types"))) c.setAttribute("aria-pressed", c.dataset.type === filters.type);
  }

  buildControls();
  let first = true;

  return {
    show(params) {
      filters.q = params.get("q") || params.get("search") || "";
      filters.type = CATEGORIES[params.get("type")] ? params.get("type") : "";
      filters.region = params.get("region") || "";
      filters.topic = params.get("topic") || "";
      filters.age = params.get("age") || params.get("min_age") || "";
      writeControls();
      map.invalidateSize();
      const id = atlas.projects.has(params.get("trial")) ? params.get("trial") : null;
      selected = id;
      applyFilters();
      showSide();
      refreshBase();
      if (id) {
        const p = atlas.projects.get(id);
        document.title = `${p.name} · Organic Research Atlas`;
        map.setView([p.lat, p.lng], Math.max(map.getZoom(), STUDY_ZOOM), { animate: !first });
        scrollEl.scrollTop = 0;
      } else if (first) {
        fitAll(false);
      }
      first = false;
    },
  };
}

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
