(() => {
  const $ = (id) => document.getElementById(id);
  const dataEl = $("trial-data");
  if (!dataEl) return;

  const payload = JSON.parse(dataEl.textContent);
  const trial = payload.project;
  const publications = payload.publications || [];
  const evidence = payload.evidence || [];
  const sources = new Map((payload.sources || []).map((s) => [s.id, s]));

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
  const fold = (v) => String(v ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const safeUrl = (u) => {
    try {
      const parsed = new URL(u);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
    } catch { return ""; }
  };
  const countLabel = (n, word) => n + " " + word + (n === 1 ? "" : "s");

  // Shared Agronomy & Soil Biology Synonym Engine (consistent with main Atlas workbench)
  const AG_SYNONYM_GROUPS = [
    {
      label: "AMF / arbuscular mycorrhizal & VAM fungi",
      triggers: ["amf", "vam", "mycorrhiza", "mycorrhizae", "mycorrhizal", "arbuscular", "glomalin"],
      terms: ["amf", "vam", "mycorrhiz", "arbuscular", "am fungi", "glomalin"],
    },
    {
      label: "microbial biomass, soil microbiomes, fungi & soil biota",
      triggers: ["microbe", "microbes", "microbial", "microbiome", "microbiomes", "bacteria", "bacterial", "fungi", "fungal", "soil biology", "soil biota", "biota", "rhizosphere"],
      terms: ["microb", "microbiom", "bacteri", "fungi", "fungal", "mycorrhiz", "vam", "amf", "soil biology", "soil biota", "biota", "earthworm", "nematode", "arthropod", "macrofauna", "rhizosphere"],
    },
    {
      label: "soil organic carbon (SOC) & SOM",
      triggers: ["soc", "som", "soil carbon", "carbon", "sequestration", "organic matter"],
      terms: ["soc", "som", "soil organic carbon", "soil carbon", "organic matter", "carbon sequestration", "carbon cycling"],
    },
    {
      label: "nitrogen, nitrate leaching & N cycling",
      triggers: ["nitrogen", "nitrate", "leaching", "n2o", "legume"],
      terms: ["nitrogen", "nitrate", "leach", "n2o", "nitrous", "15n", "n-15", "nitrogen-15", "legume"],
    },
    {
      label: "tillage, no-till & roller-crimper",
      triggers: ["tillage", "no-till", "notill", "reduced tillage", "roller", "crimper", "plow"],
      terms: ["tillage", "no-till", "notill", "reduced-till", "reduced till", "roller", "crimper", "plow"],
    },
    {
      label: "drought, water infiltration & moisture",
      triggers: ["drought", "water", "moisture", "infiltration", "compaction"],
      terms: ["drought", "water", "moisture", "infiltrat", "percolat", "leach", "compaction"],
    },
    {
      label: "weeds & weed seedbanks",
      triggers: ["weed", "weeds", "seedbank", "pigweed", "lambsquarters", "herbicide"],
      terms: ["weed", "seedbank", "seed persistence", "pigweed", "lambsquarters", "herbicide"],
    },
    {
      label: "grain nutrient density, protein & vitamins",
      triggers: ["grain quality", "nutrient density", "nutrition", "protein", "amino acid", "vitamin", "oat", "oats"],
      terms: ["nutrient density", "grain quality", "protein", "amino acid", "vitamin", "ergothioneine", "nutrition", "crop quality"],
    },
    {
      label: "profitability, economics & energy use",
      triggers: ["economics", "profit", "profitability", "cost", "costs", "energy", "income", "return", "returns"],
      terms: ["economic", "profit", "cost", "energy", "net return", "premium", "labor"],
    },
    {
      label: "greenhouse gases & carbon footprint",
      triggers: ["ghg", "emissions", "footprint", "climate", "warming"],
      terms: ["ghg", "greenhouse", "emission", "footprint", "methane", "nitrous", "warming", "climate"],
    },
  ];

  function expandAgQuery(raw) {
    const cleaned = fold((raw || "").trim());
    if (!cleaned) return { raw: "", groups: [], highlightTerms: [], expandedNotes: [] };
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    const groups = [];
    const highlightSet = new Set();
    const expandedNotes = [];
    const seenNotes = new Set();

    const matchedWhole = AG_SYNONYM_GROUPS.filter((g) => g.triggers.includes(cleaned));
    if (matchedWhole.length) {
      const alts = new Set([cleaned]);
      for (const g of matchedWhole) {
        g.terms.forEach((t) => alts.add(t));
        if (!seenNotes.has(g.label)) { seenNotes.add(g.label); expandedNotes.push(g.label); }
      }
      groups.push([...alts]);
      alts.forEach((t) => { if (t.length >= 2) highlightSet.add(t); });
      return { raw: cleaned, groups, highlightTerms: [...highlightSet], expandedNotes };
    }

    for (const tok of tokens) {
      const alts = new Set([tok]);
      for (const g of AG_SYNONYM_GROUPS) {
        if (g.triggers.includes(tok)) {
          g.terms.forEach((t) => alts.add(t));
          if (!seenNotes.has(g.label)) { seenNotes.add(g.label); expandedNotes.push(g.label); }
        }
      }
      groups.push([...alts]);
      alts.forEach((t) => { if (t.length >= 2) highlightSet.add(t); });
    }
    return { raw: cleaned, groups, highlightTerms: [...highlightSet], expandedNotes };
  }

  function matchesAgQuery(haystack, parsed) {
    if (!parsed || !parsed.groups.length) return true;
    return parsed.groups.every((alts) => alts.some((term) => haystack.includes(term)));
  }

  function highlightAgHtml(text, parsed) {
    const safe = esc(text);
    if (!parsed || !parsed.highlightTerms.length) return safe;
    const sorted = [...parsed.highlightTerms].sort((a, b) => b.length - a.length);
    const re = new RegExp("(" + sorted.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
    return safe.replace(re, '<mark class="search-hl">$1</mark>');
  }

  function pubTypeBadgeClass(docType) {
    if (docType === "Report / synthesis") return "report";
    if (docType === "Chapter / thesis") return "chapter";
    if (docType === "Preprint") return "preprint";
    if (docType === "Pending record") return "pending";
    return "";
  }

  function pubStatusMeta(pub) {
    if (pub.status === "verified") return { label: pub.evidence_basis || "Verified", cls: "verified" };
    if (pub.status === "measures_only") return { label: "Measures only", cls: "pending" };
    if (pub.status === "catalog_only") return { label: "Catalog title only", cls: "pending" };
    return { label: "Pending details", cls: "pending" };
  }

  function buildPubAPA(pub) {
    const authors = pub.authors?.length ? pub.authors.join("; ") : trial.name;
    const yr = pub.year ? ` (${pub.year}). ` : ". ";
    const venue = pub.venue ? ` ${pub.venue}.` : "";
    const link = pub.doi ? ` https://doi.org/${pub.doi}` : (pub.url ? ` ${pub.url}` : "");
    return `${authors}${yr}${pub.title}.${venue}${link}`.trim();
  }

  function buildPubBibTeX(pub) {
    const key = (pub.id || "pub").replace(/[^a-zA-Z0-9_-]/g, "");
    const entryType = pub.doc_type === "Chapter / thesis" ? "incollection" :
      pub.doc_type === "Report / synthesis" ? "techreport" : "article";
    const author = pub.authors?.length ? pub.authors.join(" and ") : trial.name;
    return [
      `@${entryType}{${key},`,
      `  title = {${String(pub.title || "").replace(/[{}]/g, "")}},`,
      `  author = {${author}},`,
      pub.year ? `  year = {${pub.year}},` : null,
      pub.venue ? `  journal = {${pub.venue.replace(/[{}]/g, "")}},` : null,
      pub.doi ? `  doi = {${pub.doi}},` : null,
      pub.url ? `  url = {${pub.url}},` : null,
      `  note = {Indexed in Organic Research Atlas (${trial.name})}`,
      "}",
    ].filter(Boolean).join("\n");
  }

  function buildEvidenceAPA(ev) {
    const s = sources.get(ev.source_id);
    const title = s?.title || ev.outcome;
    const yr = ev.year ? ` (${ev.year}). ` : ". ";
    const link = s?.doi ? `https://doi.org/${s.doi}` : (s?.url || "");
    return `${trial.name}${yr}${title}. ${link}`.trim();
  }

  function buildEvidenceBibTeX(ev) {
    const s = sources.get(ev.source_id);
    const key = (ev.id || trial.id).replace(/[^a-zA-Z0-9_-]/g, "");
    return [
      `@article{${key},`,
      `  title = {${(s?.title || ev.outcome).replace(/[{}]/g, "")}},`,
      ev.year ? `  year = {${ev.year}},` : null,
      s?.doi ? `  doi = {${s.doi}},` : null,
      s?.url ? `  url = {${s.url}},` : null,
      `  note = {Indexed in Organic Research Atlas (${trial.name})}`,
      "}",
    ].filter(Boolean).join("\n");
  }

  async function copyFeedback(btn, text) {
    try { await navigator.clipboard.writeText(text); } catch { /* noop */ }
    const prev = btn.textContent;
    btn.textContent = "Copied ✓";
    setTimeout(() => { btn.textContent = prev; }, 1500);
  }

  // 1. INTERACTIVE LEAFLET MINI SITE MAP (Clean & Satellite basemaps)
  const mapEl = $("trial-mini-map");
  if (mapEl && window.L) {
    const miniMap = L.map(mapEl, {
      center: [trial.lat, trial.lng],
      zoom: 11,
      minZoom: 4,
      maxZoom: 16,
      scrollWheelZoom: false,
      attributionControl: false,
    });
    const cleanTiles = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16 }
    ).addTo(miniMap);
    const cleanLabels = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16, opacity: 0.9 }
    ).addTo(miniMap);
    const satTiles = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16 }
    );
    const satLabels = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16, opacity: 0.85 }
    );

    const pinIcon = L.divIcon({
      className: "atlas-pin field active",
      html: "",
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([trial.lat, trial.lng], { icon: pinIcon, title: trial.name })
      .bindTooltip(esc(trial.name + " · " + trial.city), { direction: "top", offset: [0, -10] })
      .addTo(miniMap);

    document.querySelectorAll("[data-mini-bm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.miniBm;
        document.querySelectorAll("[data-mini-bm]").forEach((b) =>
          b.setAttribute("aria-pressed", String(b === btn))
        );
        if (mode === "satellite") {
          miniMap.removeLayer(cleanTiles); miniMap.removeLayer(cleanLabels);
          satTiles.addTo(miniMap); satLabels.addTo(miniMap);
          miniMap.setZoom(Math.max(miniMap.getZoom(), 13));
        } else {
          miniMap.removeLayer(satTiles); miniMap.removeLayer(satLabels);
          cleanTiles.addTo(miniMap); cleanLabels.addTo(miniMap);
          miniMap.setZoom(11);
        }
      });
    });
  }

  // 2. INTERACTIVE PUBLICATION ARCHIVE STATE & RENDERING
  const catalogedChron = publications
    .filter((p) => p.status !== "pending")
    .sort((a, b) => (a.year || 9999) - (b.year || 9999) || (a.catalog_id || 999) - (b.catalog_id || 999));
  const minPubYear = Math.min(1981, ...catalogedChron.map((p) => p.year || 2026));
  const maxPubYear = Math.max(2026, ...catalogedChron.map((p) => p.year || 2026));

  const filterState = {
    query: "",
    docType: "all",
    status: "all",
    decade: null, // [start, end, label]
    year: null,   // exact year from heatmap cell or thread click
    maxYear: maxPubYear,
    topic: null,
    author: null,
  };

  function getFilteredPublications() {
    const parsed = expandAgQuery(filterState.query);
    return publications
      .filter((pub) => {
        if (filterState.docType === "journal" && pub.doc_type !== "Journal article" && pub.doc_type !== "Preprint") return false;
        if (filterState.docType === "report" && pub.doc_type !== "Report / synthesis") return false;
        if (filterState.docType === "chapter" && pub.doc_type !== "Chapter / thesis") return false;
        if (filterState.docType === "pending" && pub.status !== "pending") return false;

        if (filterState.status === "verified" && pub.status !== "verified") return false;
        if (filterState.status === "review" && pub.status === "verified") return false;

        if (filterState.maxYear < maxPubYear && pub.year && pub.year > filterState.maxYear) return false;
        if (filterState.year != null && pub.year !== filterState.year) return false;
        if (filterState.decade) {
          const [y0, y1] = filterState.decade;
          if (!pub.year || pub.year < y0 || pub.year > y1) return false;
        }
        if (filterState.topic && !(pub.topics || []).includes(filterState.topic)) return false;
        if (filterState.author && !(pub.authors || []).includes(filterState.author)) return false;

        if (parsed.groups.length) {
          const hay = fold([
            pub.year, pub.doc_type, pub.title, (pub.authors || []).join(" "),
            pub.venue, pub.doi, (pub.topics || []).join(" "), (pub.crops || []).join(" "),
            pub.outcome, pub.finding, pub.evidence_basis,
          ].join(" "));
          if (!matchesAgQuery(hay, parsed)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.status === "pending") - (b.status === "pending") || (b.year || 0) - (a.year || 0) || (a.catalog_id || 999) - (b.catalog_id || 999));
  }

  // =========================================================
  // PLAYABLE 45-YEAR PUBLICATION "THREADS" SCRUBBER
  // =========================================================
  const THREAD_THEMES = [
    { key: "soil", label: "Soil health & carbon", color: "#2563eb", test: (p) => (p.topics || []).some((t) => /soil health|carbon|organic matter/i.test(t)) },
    { key: "bio", label: "Soil biology & AMF", color: "#0f766e", test: (p) => (p.topics || []).some((t) => /biology/i.test(t)) || /mycorrhiz|microb|amf|vam|biota/i.test(p.title || "") },
    { key: "nw", label: "Nitrogen, water & tillage", color: "#5b5bd6", test: (p) => (p.topics || []).some((t) => /nitrogen|water|tillage/i.test(t)) },
    { key: "yield", label: "Yield, weeds & transition", color: "#d97706", test: (p) => (p.topics || []).some((t) => /productivity|transition|weed/i.test(t)) },
    { key: "econ", label: "Economics, grain & climate", color: "#d94e28", test: (p) => (p.topics || []).some((t) => /economic|nutrition|quality|climate/i.test(t)) },
    { key: "other", label: "Systems overview & methods", color: "#64748b", test: () => true },
  ];
  const THREAD_MATCH_ORDER = [
    THREAD_THEMES[1], // Soil biology & AMF (specific) before broad Soil health
    THREAD_THEMES[0],
    THREAD_THEMES[2],
    THREAD_THEMES[3],
    THREAD_THEMES[4],
    THREAD_THEMES[5],
  ];
  const STATUS_COLORS = [
    { key: "verified", label: "Verified full finding", color: "#1d4ed8" },
    { key: "measures_only", label: "Measures documented", color: "#0f766e" },
    { key: "catalog_only", label: "Catalog title only", color: "#d97706" },
  ];
  const threadState = { colorBy: "theme", year: maxPubYear, playing: false, timer: null, activeId: null };

  function getThreadColor(pub) {
    if (threadState.colorBy === "status") {
      return (STATUS_COLORS.find((s) => s.key === pub.status) || STATUS_COLORS[2]).color;
    }
    return (THREAD_MATCH_ORDER.find((t) => t.test(pub)) || THREAD_THEMES[THREAD_THEMES.length - 1]).color;
  }

  function renderThreadsScrubber() {
    const gridEl = $("tp-threads-grid");
    const histEl = $("tp-threads-hist");
    const legendEl = $("tp-threads-legend");
    if (!gridEl || !histEl) return;

    const yrCap = threadState.year;
    gridEl.innerHTML = catalogedChron.map((pub) => {
      const color = getThreadColor(pub);
      const isFuture = pub.year && pub.year > yrCap;
      const isAct = threadState.activeId === pub.id;
      const tip = (pub.year || "—") + " · " + pub.title;
      return '<button type="button" class="thread-tile' + (isFuture ? " future" : "") + (isAct ? " active" : "") +
        '" data-thread-id="' + esc(pub.id) + '" style="background:' + color + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></button>';
    }).join("");

    // Yearly histogram bars across minPubYear..maxPubYear
    const histYears = [];
    for (let y = minPubYear; y <= maxPubYear; y++) histYears.push(y);
    const yrCounts = new Map();
    for (const p of catalogedChron) {
      if (p.year) yrCounts.set(p.year, (yrCounts.get(p.year) || 0) + 1);
    }
    const maxCnt = Math.max(1, ...yrCounts.values());
    histEl.style.gridTemplateColumns = "repeat(" + histYears.length + ", minmax(0,1fr))";
    histEl.innerHTML = histYears.map((y) => {
      const c = yrCounts.get(y) || 0;
      const hPct = c ? Math.max(14, Math.round((c / maxCnt) * 100)) : 5;
      const cls = y > yrCap ? "hist-bar future" : (c > 0 ? "hist-bar active" : "hist-bar");
      return '<span class="' + cls + '" style="height:' + hPct + '%" title="' + y + ": " + countLabel(c, "paper") + '"></span>';
    }).join("");

    const throughCount = catalogedChron.filter((p) => !p.year || p.year <= yrCap).length;
    const verifiedThrough = catalogedChron.filter((p) => (!p.year || p.year <= yrCap) && p.status === "verified").length;
    if ($("tp-threads-year")) $("tp-threads-year").textContent = String(yrCap);
    if ($("tp-threads-slider")) $("tp-threads-slider").value = String(yrCap);
    if ($("tp-threads-summary")) {
      $("tp-threads-summary").textContent =
        "Through " + yrCap + ": " + countLabel(throughCount, "cataloged paper") + " (" + verifiedThrough + " verified findings)";
    }

    const legendItems = threadState.colorBy === "status" ? STATUS_COLORS : THREAD_THEMES;
    if (legendEl) {
      legendEl.innerHTML = legendItems.map((it) =>
        '<span><i style="background:' + it.color + '"></i>' + esc(it.label) + "</span>"
      ).join("");
    }

    const previewEl = $("tp-threads-preview");
    gridEl.querySelectorAll("[data-thread-id]").forEach((btn) => {
      const pub = catalogedChron.find((x) => x.id === btn.dataset.threadId);
      if (!pub) return;
      const showPreview = () => {
        if (!previewEl) return;
        const auth = pub.authors?.length ? pub.authors[0] + (pub.authors.length > 1 ? " et al." : "") : trial.name;
        previewEl.innerHTML =
          '<span><strong>' + esc((pub.year || "—") + " · " + pub.title) + "</strong> — " + esc(auth) +
          (pub.finding ? " · " + esc(pub.finding.slice(0, 125)) + (pub.finding.length > 125 ? "…" : "") : "") + "</span>" +
          '<span class="meta">' + esc(pub.doc_type) + "</span>";
      };
      btn.addEventListener("mouseenter", showPreview);
      btn.addEventListener("focus", showPreview);
      btn.addEventListener("click", () => {
        threadState.activeId = threadState.activeId === pub.id ? null : pub.id;
        filterState.year = threadState.activeId ? pub.year : null;
        showPreview();
        renderThreadsScrubber();
        renderPublications();
      });
    });
  }

  function stopThreadPlayback() {
    threadState.playing = false;
    if (threadState.timer) { clearInterval(threadState.timer); threadState.timer = null; }
    const playBtn = $("tp-threads-play");
    if (playBtn) {
      playBtn.textContent = "▶ Play " + (maxPubYear - minPubYear) + " years";
      playBtn.setAttribute("aria-pressed", "false");
    }
  }

  // =========================================================
  // THEME x YEAR HEATMAP WITH MARGINAL TOTALS
  // =========================================================
  function renderTrialHeatmap() {
    const wrap = $("tp-heatmap");
    if (!wrap) return;
    const startYr = Math.min(1983, ...catalogedChron.map((p) => p.year || 2026));
    const endYr = maxPubYear;
    const years = [];
    for (let y = startYr; y <= endYr; y++) years.push(y);

    // Top 8 themes across cataloged publications
    const topicTotals = new Map();
    for (const pub of catalogedChron) {
      for (const t of (pub.topics || [])) {
        topicTotals.set(t, (topicTotals.get(t) || 0) + 1);
      }
    }
    const topThemes = [...topicTotals.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8);
    const maxTotal = Math.max(1, ...topThemes.map((x) => x[1]));
    const axisTicks = [1985, 1990, 2000, 2010, 2020, endYr];

    wrap.innerHTML =
      '<div class="hm-table">' +
      '<div class="hm-axis-row"><span class="meta" style="font-size:.69rem">Research theme</span>' +
      '<div class="hm-axis-years">' + axisTicks.map((y) => '<span style="left:' + (((y - startYr) / (endYr - startYr)) * 100).toFixed(1) + '%">' + y + "</span>").join("") + "</div>" +
      '<span class="meta" style="font-size:.69rem;text-align:right">Total</span></div>' +
      topThemes.map(([theme, total]) => {
        const byYr = new Map();
        for (const pub of catalogedChron) {
          if (pub.year && (pub.topics || []).includes(theme)) {
            byYr.set(pub.year, (byYr.get(pub.year) || 0) + 1);
          }
        }
        const cells = years.map((yr) => {
          const c = byYr.get(yr) || 0;
          const lvl = c === 0 ? "" : c === 1 ? " has l1" : c === 2 ? " has l2" : c === 3 ? " has l3" : " has l4";
          const pressed = filterState.topic === theme && filterState.year === yr;
          const tip = yr + " · " + theme + ": " + countLabel(c, "paper");
          return '<button type="button" class="hm-cell' + lvl + '" data-hm-theme="' + esc(theme) + '" data-hm-yr="' + yr +
            '" aria-pressed="' + String(pressed) + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></button>';
        }).join("");
        const pct = Math.max(6, Math.round((total / maxTotal) * 100));
        return '<div class="hm-row">' +
          '<button type="button" class="hm-row-label" data-hm-row="' + esc(theme) + '" aria-pressed="' + String(filterState.topic === theme && filterState.year == null) + '">' + esc(theme) + "</button>" +
          '<div class="hm-cells" style="grid-template-columns:repeat(' + years.length + ',minmax(0,1fr))">' + cells + "</div>" +
          '<div class="hm-total"><span class="hm-total-track"><span class="hm-total-bar" style="width:' + pct + '%"></span></span><span class="hm-total-num">' + total + "</span></div></div>";
      }).join("") + "</div>";

    wrap.querySelectorAll("[data-hm-row]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const t = btn.dataset.hmRow;
        if (filterState.topic === t && filterState.year == null) {
          filterState.topic = null;
        } else {
          filterState.topic = t;
          filterState.year = null;
        }
        renderTrialHeatmap();
        renderPublications();
      })
    );
    wrap.querySelectorAll("[data-hm-theme]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const t = btn.dataset.hmTheme;
        const yr = Number(btn.dataset.hmYr);
        if (filterState.topic === t && filterState.year === yr) {
          filterState.topic = null;
          filterState.year = null;
        } else {
          filterState.topic = t;
          filterState.year = yr;
        }
        renderTrialHeatmap();
        renderPublications();
      })
    );
  }

  // =========================================================
  // TRACK TERMS OVER TIME SPARKLINE COMPARATOR
  // =========================================================
  const TERM_COLORS = ["#1d4ed8", "#0f766e", "#d94e28", "#5b5bd6", "#b45309"];
  const tpTermState = { mode: "cumulative", terms: ["Soil carbon", "Microbes", "Tillage"] };

  function renderTrialTermTracker() {
    const chipsEl = $("tp-term-chips");
    const chartEl = $("tp-term-chart");
    if (!chipsEl || !chartEl) return;

    const startYr = Math.min(1983, ...catalogedChron.map((p) => p.year || 2026));
    const endYr = maxPubYear;
    const years = [];
    for (let y = startYr; y <= endYr; y++) years.push(y);

    const hayByPub = catalogedChron.map((pub) => ({
      year: pub.year,
      hay: fold([pub.title, (pub.authors || []).join(" "), (pub.topics || []).join(" "), (pub.crops || []).join(" "), pub.outcome, pub.finding].join(" ")),
    }));

    const series = tpTermState.terms.map((term, idx) => {
      const parsed = expandAgQuery(term);
      const color = TERM_COLORS[idx % TERM_COLORS.length];
      let cum = 0;
      const pts = years.map((yr) => {
        const ann = hayByPub.filter((r) => r.year === yr && matchesAgQuery(r.hay, parsed)).length;
        cum += ann;
        return { year: yr, annual: ann, cumulative: cum };
      });
      return { term, color, pts, total: cum };
    });

    chipsEl.innerHTML = series.map((s) =>
      '<span class="term-chip"><i style="background:' + s.color + '"></i>' + esc(s.term) +
      ' <span class="meta" style="font-family:var(--mono);font-size:.7rem">' + s.total + "</span>" +
      (series.length > 1 ? '<button type="button" data-tp-term-rm="' + esc(s.term) + '" aria-label="Remove ' + esc(s.term) + '">×</button>' : "") +
      "</span>"
    ).join("");

    chipsEl.querySelectorAll("[data-tp-term-rm]").forEach((btn) =>
      btn.addEventListener("click", () => {
        tpTermState.terms = tpTermState.terms.filter((t) => t !== btn.dataset.tpTermRm);
        renderTrialTermTracker();
      })
    );

    const mode = tpTermState.mode;
    const maxVal = Math.max(2, ...series.flatMap((s) => s.pts.map((p) => p[mode])));
    const W = 440, H = 205, pL = 34, pR = 26, pT = 16, pB = 26;
    const plotW = W - pL - pR, plotH = H - pT - pB;
    const toX = (yr) => pL + ((yr - startYr) / (endYr - startYr)) * plotW;
    const toY = (v) => pT + plotH - (v / maxVal) * plotH;

    const yTicks = [0, Math.round(maxVal / 2), maxVal];
    const xTicks = [1985, 1995, 2005, 2015, endYr];
    const gridSvg =
      yTicks.map((v) =>
        '<line x1="' + pL + '" y1="' + toY(v).toFixed(1) + '" x2="' + (W - pR) + '" y2="' + toY(v).toFixed(1) + '" stroke="#e2e8f0" stroke-width="1"/>' +
        '<text x="' + (pL - 6) + '" y="' + (toY(v) + 3.5).toFixed(1) + '" text-anchor="end" font-size="9.5" fill="#64748b" font-family="ui-monospace,monospace">' + v + "</text>"
      ).join("") +
      xTicks.map((yr) =>
        '<text x="' + toX(yr).toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="ui-monospace,monospace">' + yr + "</text>"
      ).join("");

    const linesSvg = series.map((s) => {
      const d = s.pts.map((p, i) => (i === 0 ? "M" : "L") + toX(p.year).toFixed(1) + "," + toY(p[mode]).toFixed(1)).join(" ");
      const last = s.pts[s.pts.length - 1];
      return '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>' +
        '<circle cx="' + toX(last.year).toFixed(1) + '" cy="' + toY(last[mode]).toFixed(1) + '" r="3.4" fill="' + s.color + '"/>' +
        '<text x="' + (toX(last.year) + 6).toFixed(1) + '" y="' + (toY(last[mode]) + 3.5).toFixed(1) + '" font-size="9.5" font-weight="700" fill="' + s.color + '" font-family="ui-monospace,monospace">' + last[mode] + "</text>";
    }).join("");

    chartEl.innerHTML =
      '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Tracked archive terms over time">' +
      gridSvg + linesSvg + "</svg>";
  }

  function renderPublications() {
    const listEl = $("trial-pub-list");
    if (!listEl) return;
    const parsed = expandAgQuery(filterState.query);
    const items = getFilteredPublications();

    const countEl = $("trial-pub-count");
    if (countEl) countEl.textContent = countLabel(items.length, "record") + " shown of " + publications.length;

    const clearSearchBtn = $("tp-search-clear");
    if (clearSearchBtn) clearSearchBtn.hidden = !filterState.query.trim();

    document.querySelectorAll("[data-tp-qchip]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(fold(btn.dataset.tpQchip) === fold(filterState.query.trim())))
    );

    const noteEl = $("tp-search-note");
    if (noteEl) {
      if (filterState.query.trim()) {
        const expText = parsed.expandedNotes.length
          ? " · Includes related terms: " + parsed.expandedNotes.join("; ")
          : "";
        noteEl.textContent = `Matched ${countLabel(items.length, "publication")} for "${filterState.query.trim()}"${expText}.`;
        noteEl.hidden = false;
      } else {
        noteEl.hidden = true;
      }
    }

    const bannerEl = $("tp-active-banner");
    const activeChips = [];
    if (filterState.maxYear < maxPubYear) activeChips.push("Through: " + filterState.maxYear);
    if (filterState.year != null) activeChips.push("Year: " + filterState.year);
    if (filterState.decade) activeChips.push("Era: " + filterState.decade[2]);
    if (filterState.topic) activeChips.push("Theme: " + filterState.topic);
    if (filterState.author) activeChips.push("Author: " + filterState.author);
    if (bannerEl) {
      if (activeChips.length) {
        $("tp-active-banner-text").textContent = "Filtered by " + activeChips.join(" · ");
        bannerEl.hidden = false;
      } else {
        bannerEl.hidden = true;
      }
    }

    if (!items.length) {
      listEl.innerHTML = '<p class="empty" style="grid-column:1/-1">No publications in this trial archive match the active filters.</p>';
      return;
    }

    listEl.innerHTML = items.map((pub) => {
      const st = pubStatusMeta(pub);
      const isPending = pub.status !== "verified";
      const linkHtml = pub.url
        ? '<a href="' + safeUrl(pub.url) + '" target="_blank" rel="noopener">' + (pub.doi ? "Open DOI ↗" : "View source ↗") + "</a>"
        : '<span class="meta">No URL indexed yet</span>';
      return '<article class="trial-pub-card' + (isPending ? " is-pending" : "") + '">' +
        '<div class="trial-pub-card-top">' +
        '<span class="pub-year-badge">' + esc(pub.year || "—") + "</span>" +
        '<span class="pub-type-badge ' + pubTypeBadgeClass(pub.doc_type) + '">' + esc(pub.doc_type) + "</span>" +
        '<span class="pub-status-badge ' + st.cls + '">' + esc(st.label) + "</span>" +
        (pub.catalog_id ? '<span class="meta" style="font-family:var(--mono);font-size:.7rem">#' + esc(pub.catalog_id) + "</span>" : "") +
        "</div>" +
        '<div class="trial-pub-title">' + highlightAgHtml(pub.title, parsed) + "</div>" +
        (pub.authors?.length ? '<div class="trial-pub-authors">' + highlightAgHtml(pub.authors.join("; "), parsed) + "</div>" : "") +
        (pub.venue ? '<div class="trial-pub-venue">' + esc(pub.venue) + "</div>" : "") +
        (pub.topics?.length
          ? '<div class="method-strip">' + pub.topics.slice(0, 4).map((t) => '<span class="method-pill">' + highlightAgHtml(t, parsed) + "</span>").join("") + "</div>"
          : "") +
        (pub.outcome ? '<div class="meta"><strong>Measured:</strong> ' + highlightAgHtml(pub.outcome, parsed) + "</div>" : "") +
        (pub.finding
          ? '<p class="trial-pub-finding">' + highlightAgHtml(pub.finding, parsed) + "</p>"
          : (pub.status === "pending"
            ? '<p class="trial-pub-finding" style="color:var(--muted)">Forthcoming / in-progress record — citation details pending verification.</p>'
            : '<p class="trial-pub-finding" style="color:var(--muted)">Catalog title indexed from trial bibliography — full-text finding pending verification.</p>')) +
        '<div class="trial-pub-foot">' + linkHtml +
        (pub.doi ? '<span class="doi-tag">doi:' + esc(pub.doi) + "</span>" : "") +
        (pub.status !== "pending"
          ? '<span class="foot-right">' +
            '<button type="button" class="copy-btn" data-copy-pub-apa="' + esc(pub.id) + '">Copy APA</button>' +
            '<button type="button" class="copy-btn" data-copy-pub-bib="' + esc(pub.id) + '">Copy BibTeX</button>' +
            "</span>"
          : "") +
        "</div></article>";
    }).join("");
  }

  function exportFilteredPubsCSV() {
    const items = getFilteredPublications();
    if (!items.length) return;
    const cols = ["catalog_id", "year", "doc_type", "status", "authors", "title", "venue", "doi", "url", "topics", "crops", "outcome", "finding"];
    const cell = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const rows = [
      cols.join(","),
      ...items.map((p) => [
        p.catalog_id ?? "", p.year ?? "", p.doc_type, p.status,
        (p.authors || []).join("; "), p.title, p.venue || "", p.doi || "", p.url || "",
        (p.topics || []).join("; "), (p.crops || []).join("; "), p.outcome || "", p.finding || "",
      ].map(cell).join(",")),
    ];
    const blob = new Blob([rows.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = trial.id + "-publications.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Bind Threads Scrubber controls
  document.querySelectorAll("[data-tp-color]").forEach((btn) =>
    btn.addEventListener("click", () => {
      threadState.colorBy = btn.dataset.tpColor;
      document.querySelectorAll("[data-tp-color]").forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );
      renderThreadsScrubber();
    })
  );
  $("tp-threads-slider")?.addEventListener("input", (e) => {
    stopThreadPlayback();
    threadState.year = Number(e.target.value);
    filterState.maxYear = threadState.year;
    renderThreadsScrubber();
    renderPublications();
  });
  $("tp-threads-play")?.addEventListener("click", () => {
    if (threadState.playing) {
      stopThreadPlayback();
      return;
    }
    if (threadState.year >= maxPubYear) threadState.year = minPubYear;
    threadState.playing = true;
    const playBtn = $("tp-threads-play");
    if (playBtn) {
      playBtn.textContent = "❚❚ Pause";
      playBtn.setAttribute("aria-pressed", "true");
    }
    filterState.maxYear = threadState.year;
    renderThreadsScrubber();
    renderPublications();
    threadState.timer = setInterval(() => {
      if (threadState.year < maxPubYear) {
        threadState.year++;
        filterState.maxYear = threadState.year;
        renderThreadsScrubber();
        renderPublications();
      } else {
        stopThreadPlayback();
      }
    }, 170);
  });

  // Bind Term Tracker controls
  document.querySelectorAll("[data-tp-term-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
      tpTermState.mode = btn.dataset.tpTermMode;
      document.querySelectorAll("[data-tp-term-mode]").forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );
      renderTrialTermTracker();
    })
  );
  $("tp-term-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = ($("tp-term-input")?.value || "").trim();
    if (!val) return;
    if (!tpTermState.terms.some((t) => fold(t) === fold(val))) {
      if (tpTermState.terms.length >= 5) tpTermState.terms.shift();
      tpTermState.terms.push(val);
    }
    $("tp-term-input").value = "";
    renderTrialTermTracker();
  });

  // Bind publication search & filters
  const searchInput = $("tp-search");
  if (searchInput) {
    let timer = null;
    searchInput.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        filterState.query = searchInput.value;
        renderPublications();
      }, 140);
    });
  }
  const jumpToSearch = () => {
    if (!searchInput) return;
    searchInput.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => searchInput.focus(), 220);
  };
  $("tp-cmd-trigger")?.addEventListener("click", jumpToSearch);
  document.addEventListener("keydown", (e) => {
    const inField = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
    if (((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !inField)) {
      e.preventDefault();
      jumpToSearch();
    }
  });

  $("tp-search-clear")?.addEventListener("click", () => {
    filterState.query = "";
    if (searchInput) { searchInput.value = ""; searchInput.focus(); }
    renderPublications();
  });
  document.querySelectorAll("[data-tp-qchip]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const target = btn.dataset.tpQchip || "";
      filterState.query = fold(filterState.query.trim()) === fold(target) ? "" : target;
      if (searchInput) searchInput.value = filterState.query;
      renderPublications();
    })
  );
  document.querySelectorAll("[data-tp-type]").forEach((btn) =>
    btn.addEventListener("click", () => {
      filterState.docType = btn.dataset.tpType;
      document.querySelectorAll("[data-tp-type]").forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );
      renderPublications();
    })
  );
  $("tp-status-filter")?.addEventListener("change", (e) => {
    filterState.status = e.target.value;
    renderPublications();
  });
  $("tp-clear-facets")?.addEventListener("click", () => {
    stopThreadPlayback();
    filterState.decade = null;
    filterState.year = null;
    filterState.maxYear = maxPubYear;
    filterState.topic = null;
    filterState.author = null;
    threadState.year = maxPubYear;
    threadState.activeId = null;
    renderThreadsScrubber();
    renderTrialHeatmap();
    renderPublications();
  });

  // Co-author chips -> jump to Publication Archive filtered to that co-author
  document.querySelectorAll("[data-tp-author]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const name = btn.dataset.tpAuthor;
      filterState.author = filterState.author === name ? null : name;
      renderPublications();
      $("publications")?.scrollIntoView({ behavior: "smooth", block: "start" });
    })
  );

  $("tp-download-csv")?.addEventListener("click", exportFilteredPubsCSV);
  $("tp-hero-csv")?.addEventListener("click", exportFilteredPubsCSV);

  // Delegated citation & SQL copy buttons
  const pubById = new Map(publications.map((p) => [p.id, p]));
  const evById = new Map(evidence.map((e) => [e.id, e]));
  document.addEventListener("click", (e) => {
    const pubApa = e.target.closest("[data-copy-pub-apa]");
    if (pubApa) {
      const pub = pubById.get(pubApa.dataset.copyPubApa);
      if (pub) copyFeedback(pubApa, buildPubAPA(pub));
      return;
    }
    const pubBib = e.target.closest("[data-copy-pub-bib]");
    if (pubBib) {
      const pub = pubById.get(pubBib.dataset.copyPubBib);
      if (pub) copyFeedback(pubBib, buildPubBibTeX(pub));
      return;
    }
    const evApa = e.target.closest("[data-copy-ev-apa]");
    if (evApa) {
      const ev = evById.get(evApa.dataset.copyEvApa);
      if (ev) copyFeedback(evApa, buildEvidenceAPA(ev));
      return;
    }
    const evBib = e.target.closest("[data-copy-ev-bib]");
    if (evBib) {
      const ev = evById.get(evBib.dataset.copyEvBib);
      if (ev) copyFeedback(evBib, buildEvidenceBibTeX(ev));
      return;
    }
    const copySql = e.target.closest("[data-copy-sql]");
    if (copySql) {
      const el = $(copySql.dataset.copySql);
      if (el) copyFeedback(copySql, el.textContent);
    }
  });

  // Sticky sub-nav active section spy
  const subnavLinks = [...document.querySelectorAll(".trial-subnav a[href^='#']")];
  if (subnavLinks.length && "IntersectionObserver" in window) {
    const linkById = new Map(subnavLinks.map((a) => [a.getAttribute("href").slice(1), a]));
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          subnavLinks.forEach((a) => a.classList.remove("active"));
          linkById.get(entry.target.id)?.classList.add("active");
        }
      }
    }, { rootMargin: "-22% 0px -62% 0px" });
    linkById.forEach((_, id) => {
      const sec = $(id);
      if (sec) observer.observe(sec);
    });
  }

  // Initial interactive hydration
  renderThreadsScrubber();
  renderTrialHeatmap();
  renderTrialTermTracker();
  renderPublications();
})();
