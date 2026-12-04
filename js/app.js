(function () {
  "use strict";

  const CFG = window.ATLAS_CONFIG || {};

  const CLIMATE_GROUPS = {
    A: { name: "Tropical", color: "var(--clim-a)", hex: "#c8553d" },
    B: { name: "Arid", color: "var(--clim-b)", hex: "#d9a441" },
    C: { name: "Temperate", color: "var(--clim-c)", hex: "#3f6ea8" },
    D: { name: "Continental", color: "var(--clim-d)", hex: "#7a5c9e" },
    E: { name: "Polar", color: "var(--clim-e)", hex: "#8c99a6" }
  };

  const state = { all: [], filtered: [], selected: null, axis: "climate", markers: new Map() };
  const $ = (id) => document.getElementById(id);
  const els = {
    search: $("search"), practice: $("f-practice"), crop: $("f-crop"),
    climate: $("f-climate"), soil: $("f-soil"),
    results: $("results"), detail: $("detail"), count: $("result-count"),
    matrix: $("matrix"), legend: $("legend")
  };

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    const rows = []; let row = []; let field = ""; let q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') q = false;
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.some((v) => v.trim() !== "")) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some((v) => v.trim() !== "")) rows.push(row);
    const head = rows.shift().map((h) => h.trim());
    return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
  }

  const list = (s) => (s ? s.split(";").map((x) => x.trim()).filter(Boolean) : []);

  function normalise(r) {
    const zone = r.climate_zone || "";
    return {
      ...r,
      lat: parseFloat(r.lat), lng: parseFloat(r.lng),
      group: (zone[0] || "").toUpperCase(),
      practices: list(r.practices),
      crops: list(r.crops),
      pubs: list(r.publications).map((p) => { const [t, u] = p.split("|"); return { title: t.trim(), url: (u || "").trim() }; }),
      haystack: [r.name, r.institution, r.city, r.country, r.focus, r.key_findings, r.practices, r.crops, r.soil_order, r.climate_zone].join(" ").toLowerCase()
    };
  }

  /* ---------- Helpers ---------- */
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : "");
  const groupColor = (g) => (CLIMATE_GROUPS[g] || { hex: "#999" }).hex;
  const uniq = (arr) => [...new Set(arr)].sort((a, b) => a.localeCompare(b));

  function fillSelect(sel, values, labeler) {
    values.forEach((v) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = labeler ? labeler(v) : v; sel.appendChild(o);
    });
  }

  /* ---------- Map ---------- */
  const map = L.map("map", { zoomControl: false, worldCopyJump: true, minZoom: 2 })
    .setView([CFG.initialView?.lat ?? 25, CFG.initialView?.lng ?? 10], CFG.initialView?.zoom ?? 2);
  L.control.zoom({ position: "topright" }).addTo(map);

  // Offline-safe land outline sits beneath the tiles; tiles cover it when they load.
  map.createPane("land").style.zIndex = 150;
  map.getPane("land").classList.add("land-pane");
  let land = null, tilesOk = false;
  fetch("data/land.geojson").then((r) => r.json()).then((g) => {
    if (tilesOk) return;
    land = L.geoJSON(g, { pane: "land", interactive: false, style: { color: "#d9d4cc", weight: 0.6, fillColor: "#ffffff", fillOpacity: 1 } }).addTo(map);
  }).catch(() => {});

  // Esri Light Gray Canvas — no API key required. If tiles fail, the land outline above remains.
  const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/";
  const base = L.tileLayer(ESRI + "World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 16, detectRetina: true,
    attribution: 'Tiles &copy; <a href="https://www.esri.com">Esri</a> — Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
  });
  const labels = L.tileLayer(ESRI + "World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16 });
  let tileErrors = 0;
  base.on("tileerror", () => {
    if (++tileErrors === 4) { map.removeLayer(base); map.removeLayer(labels); }
  });
  base.once("load", () => { tilesOk = true; map.getContainer().style.background = "#dcdcdc"; if (land) { map.removeLayer(land); land = null; } });
  base.addTo(map); labels.addTo(map);

  function markerStyle(r, active) {
    return {
      radius: active ? 10 : 7,
      color: active ? "#1b1a18" : "#ffffff",
      weight: active ? 2 : 1.5,
      fillColor: groupColor(r.group),
      fillOpacity: 0.95
    };
  }

  function buildMarkers() {
    state.all.forEach((r) => {
      if (isNaN(r.lat) || isNaN(r.lng)) return;
      const m = L.circleMarker([r.lat, r.lng], markerStyle(r, false))
        .bindTooltip(`${esc(r.name)}<br><span style="font-size:.82em;color:#7a746c">${esc(r.city)}</span>`, { className: "atlas-tip", direction: "top", offset: [0, -8] })
        .on("click", () => select(r.id));
      state.markers.set(r.id, m);
    });
  }

  function buildLegend() {
    const present = new Set(state.all.map((r) => r.group));
    els.legend.innerHTML = '<div class="l-title">Climate group</div>' +
      Object.entries(CLIMATE_GROUPS).filter(([k]) => present.has(k))
        .map(([k, v]) => `<div class="row"><i style="background:${v.hex}"></i>${v.name}</div>`).join("");
  }

  /* ---------- Filtering ---------- */
  function applyFilters({ fit = false } = {}) {
    const q = els.search.value.trim().toLowerCase();
    const p = els.practice.value, c = els.crop.value, cl = els.climate.value, s = els.soil.value;
    state.filtered = state.all.filter((r) =>
      (!q || q.split(/\s+/).every((t) => r.haystack.includes(t))) &&
      (!p || r.practices.includes(p)) &&
      (!c || r.crops.includes(c)) &&
      (!cl || r.group === cl) &&
      (!s || r.soil_order === s)
    );

    const visible = new Set(state.filtered.map((r) => r.id));
    state.markers.forEach((m, id) => {
      if (visible.has(id)) m.addTo(map); else m.remove();
    });

    renderList();
    renderMatrix();
    const n = state.filtered.length;
    els.count.textContent = `${n} researcher${n === 1 ? "" : "s"}`;

    if (fit && n) {
      const b = L.latLngBounds(state.filtered.map((r) => [r.lat, r.lng]));
      map.flyToBounds(b.pad(0.35), { maxZoom: 6, duration: 0.6 });
    }
  }

  function renderList() {
    if (!state.filtered.length) {
      els.results.innerHTML = '<li class="empty">No researchers match these filters yet — perhaps a gap worth filling.</li>';
      return;
    }
    els.results.innerHTML = state.filtered
      .slice().sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => `
        <li data-id="${esc(r.id)}" tabindex="0">
          <span class="dot" style="background:${groupColor(r.group)}"></span>
          <div>
            <div class="r-name">${esc(r.name)}</div>
            <div class="r-inst">${esc(r.institution)} · ${esc(r.country)}</div>
            <div class="r-focus">${esc(r.focus)}</div>
          </div>
        </li>`).join("");
  }

  /* ---------- Detail ---------- */
  function select(id, { fly = true } = {}) {
    const r = state.all.find((x) => x.id === id);
    if (!r) return;
    if (state.selected) {
      const prev = state.all.find((x) => x.id === state.selected);
      const pm = state.markers.get(state.selected);
      if (prev && pm) pm.setStyle(markerStyle(prev, false));
    }
    state.selected = id;
    const m = state.markers.get(id);
    if (m) { m.setStyle(markerStyle(r, true)); m.bringToFront(); }
    if (fly && m) map.flyTo([r.lat, r.lng], Math.max(map.getZoom(), 5), { duration: 0.7 });

    const grp = CLIMATE_GROUPS[r.group];
    const tagList = (arr, field) => `<div class="tags">${arr.map((t) => `<button type="button" class="tag" data-field="${field}" data-value="${esc(t)}">${esc(t)}</button>`).join("")}</div>`;
    const website = safeUrl(r.website);
    els.detail.innerHTML = `
      <button type="button" class="link-btn back" id="back">← All researchers</button>
      <h3>${esc(r.name)}</h3>
      <div class="d-role">${esc(r.role)}${r.role ? ", " : ""}${esc(r.institution)}</div>
      <div class="d-place">${esc(r.city)}, ${esc(r.country)}</div>
      <p class="d-focus">${esc(r.focus)}</p>
      <dl class="facts">
        <dt>Climate</dt><dd><span class="climate-chip"><i style="background:${groupColor(r.group)}"></i>${esc(grp ? grp.name : "—")} · Köppen ${esc(r.climate_zone)}</span></dd>
        <dt>Soil</dt><dd>${esc(r.soil_order || "—")}</dd>
        <dt>Status</dt><dd>${esc(r.status || "—")}${r.start_year ? ` · since ${esc(r.start_year)}` : ""}</dd>
        <dt>Practices</dt><dd>${tagList(r.practices, "practice")}</dd>
        <dt>Crops</dt><dd>${tagList(r.crops, "crop")}</dd>
      </dl>
      <h4>Key findings</h4>
      <p class="finding">${esc(r.key_findings)}</p>
      ${r.pubs.length ? `<h4>Publications</h4><ul>${r.pubs.map((p) => {
        const u = safeUrl(p.url);
        return `<li>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(p.title)}</a>` : esc(p.title)}</li>`;
      }).join("")}</ul>` : ""}
      ${website ? `<h4>Website</h4><p><a href="${esc(website)}" target="_blank" rel="noopener">${esc(website.replace(/^https?:\/\//, ""))}</a></p>` : ""}
    `;
    els.detail.hidden = false;
    els.detail.scrollTop = 0;
    history.replaceState(null, "", `#r=${encodeURIComponent(id)}`);
  }

  function closeDetail() {
    els.detail.hidden = true;
    if (state.selected) {
      const r = state.all.find((x) => x.id === state.selected);
      const m = state.markers.get(state.selected);
      if (r && m) m.setStyle(markerStyle(r, false));
    }
    state.selected = null;
    history.replaceState(null, "", location.pathname + location.search);
  }

  /* ---------- Coverage matrix ---------- */
  function renderMatrix() {
    const rows = uniq(state.all.flatMap((r) => r.practices));
    let cols, colKey, colLabel;
    if (state.axis === "climate") {
      cols = Object.keys(CLIMATE_GROUPS).filter((k) => state.all.some((r) => r.group === k));
      colKey = (r) => r.group;
      colLabel = (k) => `<span class="th-dot" style="background:${CLIMATE_GROUPS[k].hex}"></span>${CLIMATE_GROUPS[k].name}<span class="sub">Köppen ${k}</span>`;
    } else {
      cols = uniq(state.all.map((r) => r.soil_order).filter(Boolean));
      colKey = (r) => r.soil_order;
      colLabel = (k) => esc(k);
    }
    const counts = {}; let max = 0;
    state.filtered.forEach((r) => r.practices.forEach((p) => {
      const k = `${p}||${colKey(r)}`; counts[k] = (counts[k] || 0) + 1; max = Math.max(max, counts[k]);
    }));
    const shade = (n) => {
      if (!n) return "";
      const a = 0.12 + 0.6 * (n / (max || 1));
      return `background: rgba(156, 74, 42, ${a.toFixed(2)}); color: ${a > 0.5 ? "#fff" : "#1b1a18"};`;
    };
    els.matrix.innerHTML =
      `<thead><tr><th></th>${cols.map((c) => `<th>${colLabel(c)}</th>`).join("")}</tr></thead>` +
      `<tbody>${rows.map((p) => `<tr><th scope="row">${esc(p)}</th>${cols.map((c) => {
        const n = counts[`${p}||${c}`] || 0;
        return n
          ? `<td class="has" style="${shade(n)}" data-practice="${esc(p)}" data-col="${esc(c)}" title="${n} researcher${n === 1 ? "" : "s"}">${n}</td>`
          : `<td class="zero" title="No researchers yet">·</td>`;
      }).join("")}</tr>`).join("")}</tbody>`;
  }

  /* ---------- Events ---------- */
  function wire() {
    let t;
    els.search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => applyFilters(), 150); });
    [els.practice, els.crop, els.climate, els.soil].forEach((s) => s.addEventListener("change", () => { closeDetail(); applyFilters({ fit: true }); }));
    $("reset").addEventListener("click", () => {
      els.search.value = ""; [els.practice, els.crop, els.climate, els.soil].forEach((s) => (s.value = ""));
      closeDetail(); applyFilters({ fit: true });
    });

    els.results.addEventListener("click", (e) => { const li = e.target.closest("li[data-id]"); if (li) select(li.dataset.id); });
    els.results.addEventListener("keydown", (e) => { const li = e.target.closest("li[data-id]"); if (li && e.key === "Enter") select(li.dataset.id); });
    els.results.addEventListener("mouseover", (e) => {
      const li = e.target.closest("li[data-id]"); if (!li) return;
      const m = state.markers.get(li.dataset.id); if (m) m.openTooltip();
    });
    els.results.addEventListener("mouseout", (e) => {
      const li = e.target.closest("li[data-id]"); if (!li) return;
      const m = state.markers.get(li.dataset.id); if (m) m.closeTooltip();
    });

    els.detail.addEventListener("click", (e) => {
      if (e.target.id === "back") { closeDetail(); return; }
      const tag = e.target.closest(".tag");
      if (tag) {
        (tag.dataset.field === "practice" ? els.practice : els.crop).value = tag.dataset.value;
        closeDetail(); applyFilters({ fit: true });
      }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !els.detail.hidden) closeDetail(); });

    document.querySelectorAll(".toggle button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll(".toggle button").forEach((x) => x.classList.toggle("active", x === b));
      state.axis = b.dataset.axis; renderMatrix();
    }));

    els.matrix.addEventListener("click", (e) => {
      const td = e.target.closest("td.has"); if (!td) return;
      els.practice.value = td.dataset.practice;
      if (state.axis === "climate") els.climate.value = td.dataset.col; else els.soil.value = td.dataset.col;
      closeDetail(); applyFilters({ fit: true });
      document.getElementById("atlas").scrollIntoView({ behavior: "smooth" });
    });

    if (CFG.submissionFormUrl) $("form-link").href = CFG.submissionFormUrl;
    if (CFG.githubRepo) $("issue-link").href = `https://github.com/${CFG.githubRepo}/issues/new?template=add-researcher.yml`;
    if (CFG.showSampleNotice === false) $("sample-notice").hidden = true;
  }

  /* ---------- Boot ---------- */
  fetch("data/researchers.csv")
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
    .then((text) => {
      state.all = parseCSV(text).map(normalise).filter((r) => r.id && r.name);
      fillSelect(els.practice, uniq(state.all.flatMap((r) => r.practices)));
      fillSelect(els.crop, uniq(state.all.flatMap((r) => r.crops)));
      fillSelect(els.climate, Object.keys(CLIMATE_GROUPS).filter((k) => state.all.some((r) => r.group === k)), (k) => CLIMATE_GROUPS[k].name);
      fillSelect(els.soil, uniq(state.all.map((r) => r.soil_order).filter(Boolean)));
      buildMarkers(); buildLegend(); wire(); applyFilters();
      const pts = state.all.filter((r) => !isNaN(r.lat)).map((r) => [r.lat, r.lng]);
      if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 5, animate: false });
      const m = location.hash.match(/^#r=(.+)$/);
      if (m) select(decodeURIComponent(m[1]));
    })
    .catch((err) => {
      els.results.innerHTML = `<li class="empty">Could not load data/researchers.csv (${esc(err.message)}). If you opened this file directly, serve it with a local web server or view it on GitHub Pages.</li>`;
    });
})();
