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
  const filterState = {
    query: "",
    docType: "all",
    status: "all",
    decade: null, // [start, end, label]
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
    document.querySelectorAll("[data-tp-decade]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(Boolean(filterState.decade && btn.dataset.tpDecade === filterState.decade[2])))
    );
    document.querySelectorAll("[data-tp-topic]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(filterState.topic === btn.dataset.tpTopic))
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
    if (filterState.decade) activeChips.push("Era: " + filterState.decade[2]);
    if (filterState.topic) activeChips.push("Topic: " + filterState.topic);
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
  document.querySelectorAll("[data-tp-decade]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const label = btn.dataset.tpDecade;
      if (filterState.decade && filterState.decade[2] === label) {
        filterState.decade = null;
      } else {
        filterState.decade = [Number(btn.dataset.y0), Number(btn.dataset.y1), label];
      }
      renderPublications();
    })
  );
  document.querySelectorAll("[data-tp-topic]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const t = btn.dataset.tpTopic;
      filterState.topic = filterState.topic === t ? null : t;
      renderPublications();
    })
  );
  $("tp-clear-facets")?.addEventListener("click", () => {
    filterState.decade = null;
    filterState.topic = null;
    filterState.author = null;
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

  // Initial archive render (hydrates interactive controls over static SSR HTML)
  renderPublications();
})();
