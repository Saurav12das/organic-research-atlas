(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const safeUrl = (url) => /^https?:\/\//i.test(url || "") ? esc(url) : "";
  const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
  const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const slugify = (s) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const trimText = (s, max) => (s && s.length > max ? s.slice(0, max - 1) + "…" : String(s ?? ""));
  const debounce = (fn, ms) => {
    let timer;
    return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
  };

  const VIEWS = ["atlas", "evidence", "trials", "network", "data"];
  const fieldFor = {
    topic: "topics",
    country: "country",
    region: "region",
    design: "design",
    practice: "practices",
    crop: "crops",
    climate: "climate_zone",
    soil: "soil_group",
  };
  const projectFilters = Object.keys(fieldFor);
  const moreFilterIds = ["design", "practice", "crop", "climate", "soil", "min_age"];
  const axisToFilter = { climate_zone: "climate", soil_group: "soil", design: "design", country: "country" };

  const BRIEFS = {
    all: null,
    "soil-carbon": {
      domain: "Soil carbon & quality",
      title: "Methodological synthesis · Soil organic carbon across depth, ESM & manure inputs",
      body: "Multi-decade trials (DOK, Rodale FST, Russell Ranch, WICST, Nafferton, Glenlea, Neely-Kinyon) show that organic systems receiving composted manure or cover-crop-rich rotations frequently gain surface soil organic carbon. However, deeper sampling (0–60 cm to 0–200 cm) and equivalent-soil-mass (ESM) standardization can attenuate or reverse surface-only gains—making depth, ESM, and nutrient source essential when interpreting soil carbon claims.",
    },
    yields: {
      domain: "Crop yield",
      title: "Methodological synthesis · Conversion gaps vs. mature multi-decade rotations",
      body: "Indexed long-term trials (DOK −20% mean arable yield over 21 years; Beltsville −19% soybean/maize over 9 years; SysCom India −29% seed cotton during conversion; SysCom Kenya +12% high-input organic maize over 15 years; Wiesengut 27-year temporal stability) show that yield contrasts vary sharply by transition phase, nutrient supply, weed pressure, and crop species.",
    },
    health: {
      domain: "Human health & biomarkers",
      title: "Methodological synthesis · Randomized exposure biomarkers vs. cohort disease risk",
      body: "The randomized school meal crossover trial (ORGANIKO) documents an immediate drop in urinary pyrethroid biomarkers (GMR 0.297, 95% CI 0.237–0.373) over 40 days. Prospective French cohort analyses (NutriNet-Santé) associate higher organic diet scores with lower type 2 diabetes (HR 0.65, 95% CI 0.43–0.97) and overall cancer risk (HR 0.75, 95% CI 0.63–0.88), though self-reported diets and residual socioeconomic confounding prevent causal attribution.",
    },
  };

  const DEFAULT_COMPARE = ["dok", "rodale-fst", "russell-ranch", "wicst"];
  const COMPARE_PRESETS = {
    carbon: ["dok", "rodale-fst", "russell-ranch", "wicst"],
    europe: ["dok", "nafferton", "foulum", "wiesengut"],
    syscom: ["dok", "syscom-kenya", "syscom-india", "syscom-bolivia"],
    health: ["organiko", "nutrinet"],
  };

  const NETWORK_ARCS = [
    { from: "dok", to: "syscom-kenya", label: "FiBL Systems Network · DOK ↔ SysCom Kenya", color: "#1d4ed8" },
    { from: "dok", to: "syscom-india", label: "FiBL Systems Network · DOK ↔ SysCom India", color: "#1d4ed8" },
    { from: "dok", to: "syscom-bolivia", label: "FiBL Systems Network · DOK ↔ SysCom Bolivia", color: "#1d4ed8" },
    { from: "dok", to: "wiesengut", label: "Central European Long-Term Trials · DOK ↔ Wiesengut", color: "#1d4ed8" },
    { from: "dok", to: "nafferton", label: "European Long-Term Organic Soil Trials · DOK ↔ Nafferton", color: "#1d4ed8" },
    { from: "nafferton", to: "foulum", label: "Northern European Long-Term Trials · Nafferton ↔ Foulum", color: "#1d4ed8" },
    { from: "rodale-fst", to: "wicst", label: "North American Long-Term Soil Carbon Trials · Rodale FST ↔ WICST", color: "#475569" },
    { from: "wicst", to: "neely-kinyon", label: "Midwest Organic Rotations · WICST ↔ Neely-Kinyon", color: "#475569" },
    { from: "wicst", to: "glenlea", label: "Northern Plains Long-Term Organic Trials · WICST ↔ Glenlea", color: "#475569" },
    { from: "neely-kinyon", to: "russell-ranch", label: "Multi-Decade Soil Carbon Trials · Neely-Kinyon ↔ Russell Ranch", color: "#475569" },
  ];

  // Verified published bibliographic fallback for the sample DOI if offline/CORS-blocked
  const SAMPLE_DOI = "10.1126/science.1071148";
  const SAMPLE_DOI_FALLBACK = {
    doi: SAMPLE_DOI,
    title: "Soil Fertility and Biodiversity in Organic Farming",
    journal: "Science",
    year: 2002,
    authors: ["Paul Mäder", "Andreas Fließbach", "David Dubois", "Lucie Gunst", "Padruot Fried", "Urs Niggli"],
    institution: "Research Institute of Organic Agriculture (FiBL)",
    orcid: "",
    abstract: "An understanding of agroecosystems is key to determining effective farming systems. Here we report results from a 21-year study of agronomic and ecological performance of biodynamic, bioorganic, and conventional farming systems in Central Europe. We found crop yields to be 20% lower in the organic systems, although input of fertilizer and energy was reduced by 34 to 53% and pesticide input by 97%. Enhanced soil fertility and higher biodiversity found in organic plots may render these systems less dependent on external inputs.",
  };

  // =========================================================
  // MAP & CARTOGRAPHIC LAYERS
  // =========================================================
  const map = L.map("map", {
    zoomControl: false, fadeAnimation: false, minZoom: 1, maxZoom: 16, zoomSnap: 0.25,
    scrollWheelZoom: true, doubleClickZoom: true,
  }).setView([24, -10], 2);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
  L.control.zoom({ position: "topright" }).addTo(map);

  map.createPane("geography").style.zIndex = 180;
  map.createPane("stateBorders").style.zIndex = 205;
  map.getPane("stateBorders").style.pointerEvents = "none";
  // Keep climateBands (215) & graticule (220) strictly ABOVE Leaflet tilePane (200) so they never vanish at zoom >= 5 or on Terrain/Satellite!
  map.createPane("climateBands").style.zIndex = 215;
  map.getPane("climateBands").style.pointerEvents = "none";
  map.createPane("graticule").style.zIndex = 220;
  map.getPane("graticule").style.pointerEvents = "none";
  map.createPane("networks").style.zIndex = 310;
  map.createPane("longevity").style.zIndex = 320;
  map.createPane("geographyLabels").style.zIndex = 350;
  map.getPane("geographyLabels").style.pointerEvents = "none";
  map.createPane("townNames").style.zIndex = 440;
  map.getPane("townNames").style.pointerEvents = "none";

  const worldLayer = L.layerGroup().addTo(map);
  const statesLayer = L.layerGroup();
  const stateLabels = L.layerGroup();
  const continentLabels = L.layerGroup();
  const graticuleLayer = L.layerGroup();
  const climateBandLayer = L.layerGroup();
  const networkLayer = L.layerGroup();
  const longevityLayer = L.layerGroup();
  const markers = L.layerGroup().addTo(map);
  const worldCredit = '<a href="https://www.naturalearthdata.com/">Natural Earth</a>';

  let worldGeoJSON = null;
  let statesGeoJSON = null;
  const climateBoundaryLines = [];
  let activeBasemap = "clean";
  const layerState = {
    graticule: true,
    climate: false,
    longevity: false,
    networks: false,
    labels: true,
  };

  async function readJSON(path) {
    const response = await fetch(path, { cache: "no-cache" });
    if (!response.ok) throw new Error("Could not load " + path);
    return response.json();
  }

  function vectorCountryStyle() {
    if (activeBasemap === "satellite") return { color: "rgba(255,255,255,0.42)", weight: 0.75, fillOpacity: 0 };
    if (activeBasemap === "terrain") return { color: "rgba(71,85,105,0.45)", weight: 0.75, fillOpacity: 0 };
    return { color: "#9fb3c8", weight: 0.85, fillColor: "#ffffff", fillOpacity: 1 };
  }

  function vectorStateStyle() {
    if (activeBasemap === "satellite") return { color: "rgba(255,255,255,0.35)", weight: 0.7, fill: false };
    return { color: "#cbd5e1", weight: 0.8, fill: false };
  }

  function restyleVectors() {
    if (worldGeoJSON) worldGeoJSON.setStyle(vectorCountryStyle());
    if (statesGeoJSON) statesGeoJSON.setStyle(vectorStateStyle());
    const sat = activeBasemap === "satellite";
    for (const item of climateBoundaryLines) {
      item.line.setStyle({
        opacity: sat ? 0.82 : 0.62,
        weight: sat ? 1.5 : 1.2,
      });
    }
  }

  async function drawWorld() {
    let geography;
    try { geography = await readJSON("data/countries.geojson"); }
    catch { geography = await readJSON("data/land.geojson"); }
    worldGeoJSON = L.geoJSON(geography, {
      pane: "geography", interactive: false, attribution: worldCredit, style: vectorCountryStyle,
    }).addTo(worldLayer);
  }
  drawWorld().catch(() => {});

  async function drawStates() {
    const boundaries = await readJSON("data/us-states.geojson");
    statesGeoJSON = L.geoJSON(boundaries, {
      pane: "stateBorders", interactive: false, style: vectorStateStyle,
    }).addTo(statesLayer);
    for (const feature of boundaries.features) {
      const { code, center } = feature.properties;
      L.marker(center, {
        pane: "geographyLabels", interactive: false, keyboard: false,
        icon: L.divIcon({ className: "state-label", html: esc(code), iconSize: [24, 12], iconAnchor: [12, 6] }),
      }).addTo(stateLabels);
    }
  }
  drawStates().catch(() => {});

  const labelPlaces = [
    [56, -104, "North America"], [-14, -61, "South America"], [57, 22, "Europe"], [11, 21, "Africa"],
    [47, 86, "Asia"], [-25, 134, "Australia"], [22, -41, "Atlantic Ocean", true], [-24, 75, "Indian Ocean", true], [8, -138, "Pacific Ocean", true],
  ];
  labelPlaces.forEach(([lat, lng, name, water]) => L.marker([lat, lng], {
    pane: "geographyLabels", interactive: false, keyboard: false,
    icon: L.divIcon({ className: "map-label" + (water ? " water" : ""), html: name, iconSize: [128, 16], iconAnchor: [64, 8] }),
  }).addTo(continentLabels));

  function buildGraticule() {
    for (let lng = -150; lng <= 180; lng += 30) {
      L.polyline([[-80, lng], [80, lng]], {
        pane: "graticule", interactive: false, color: "#7c95b0", weight: 0.6, opacity: 0.22,
      }).addTo(graticuleLayer);
    }
    for (const lat of [-60, -30, 0, 30, 60]) {
      const isEq = lat === 0;
      L.polyline([[lat, -180], [lat, 180]], {
        pane: "graticule", interactive: false,
        color: isEq ? "#475569" : "#7c95b0", weight: isEq ? 0.95 : 0.6,
        opacity: isEq ? 0.42 : 0.22, dashArray: isEq ? "5 5" : null,
      }).addTo(graticuleLayer);
    }
    const labelLngs = [-160, -96, 14, 106];
    for (const [lat, label] of [[23.44, "Tropic of Cancer"], [0, "Equator"], [-23.44, "Tropic of Capricorn"]]) {
      if (lat !== 0) {
        L.polyline([[lat, -180], [lat, 180]], {
          pane: "graticule", interactive: false, color: "#c2410c", weight: 0.85, opacity: 0.34, dashArray: "3 5",
        }).addTo(graticuleLayer);
      }
      for (const lng of labelLngs) {
        L.marker([lat, lng], {
          pane: "geographyLabels", interactive: false, keyboard: false,
          icon: L.divIcon({ className: "grat-label", html: label, iconSize: [116, 14], iconAnchor: [0, 7] }),
        }).addTo(graticuleLayer);
      }
    }
  }
  buildGraticule();

  function buildClimateBands() {
    const bands = [
      { bounds: [[-23.44, -180], [23.44, 180]], color: "#ea580c", opacity: 0.085, label: "Tropical belt", lat: 5 },
      { bounds: [[23.44, -180], [35, 180]], color: "#0284c7", opacity: 0.08, label: "Subtropical", lat: 29 },
      { bounds: [[-35, -180], [-23.44, 180]], color: "#0284c7", opacity: 0.08, label: "Subtropical", lat: -29 },
      { bounds: [[35, -180], [55, 180]], color: "#4f46e5", opacity: 0.065, label: "Temperate", lat: 45 },
      { bounds: [[-55, -180], [-35, 180]], color: "#4f46e5", opacity: 0.065, label: "Temperate", lat: -45 },
    ];
    const boundaryLines = [
      { lat: 55, color: "#4f46e5" },
      { lat: 35, color: "#0284c7" },
      { lat: 23.44, color: "#ea580c" },
      { lat: -23.44, color: "#ea580c" },
      { lat: -35, color: "#0284c7" },
      { lat: -55, color: "#4f46e5" },
    ];
    const labelLngs = [-160, -98, 12, 105];
    for (const b of bands) {
      L.rectangle(b.bounds, {
        pane: "climateBands", interactive: false, stroke: false, fillColor: b.color, fillOpacity: b.opacity,
      }).addTo(climateBandLayer);
      if (b.label) {
        for (const lng of labelLngs) {
          L.marker([b.lat, lng], {
            pane: "geographyLabels", interactive: false, keyboard: false,
            icon: L.divIcon({ className: "band-label", html: b.label, iconSize: [104, 15], iconAnchor: [0, 7] }),
          }).addTo(climateBandLayer);
        }
      }
    }
    for (const bl of boundaryLines) {
      const line = L.polyline([[bl.lat, -180], [bl.lat, 180]], {
        pane: "climateBands", interactive: false, color: bl.color,
        weight: 1.2, opacity: 0.62, dashArray: "6 5",
      }).addTo(climateBandLayer);
      climateBoundaryLines.push({ line, color: bl.color });
    }
  }
  buildClimateBands();

  const esriBase = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const lightGrayTiles = L.tileLayer(esriBase + "Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    noWrap: true, maxZoom: 16,
    attribution: 'Tiles © <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, OpenStreetMap contributors',
  });
  const terrainTiles = L.tileLayer(esriBase + "World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}", {
    noWrap: true, maxZoom: 13, attribution: 'Terrain © <a href="https://www.esri.com/">Esri</a>',
  });
  const satelliteTiles = L.tileLayer(esriBase + "World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    noWrap: true, maxZoom: 16, attribution: 'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar',
  });

  function updateOverlayLegend() {
    const parts = [];
    if (layerState.climate) {
      parts.push('<span class="ov-item"><i class="ov-swatch" style="background:rgba(234,88,12,.28)"></i>Tropical</span>');
      parts.push('<span class="ov-item"><i class="ov-swatch" style="background:rgba(2,132,199,.25)"></i>Subtropical</span>');
      parts.push('<span class="ov-item"><i class="ov-swatch" style="background:rgba(79,70,229,.22)"></i>Temperate</span>');
    }
    if (layerState.longevity) parts.push('<span class="ov-item"><i class="ov-ring"></i>Ring size = years running</span>');
    if (layerState.networks) parts.push('<span class="ov-item"><i class="ov-line"></i>Multi-site network</span>');
    const el = $("map-overlay-legend");
    el.innerHTML = parts.join("");
    el.hidden = parts.length === 0;
  }

  function setMapDetail() {
    const z = map.getZoom();
    lightGrayTiles.remove();
    terrainTiles.remove();
    satelliteTiles.remove();
    if (activeBasemap === "terrain") terrainTiles.addTo(map);
    else if (activeBasemap === "satellite") satelliteTiles.addTo(map);
    else if (z >= 5) lightGrayTiles.addTo(map);

    $("map").classList.toggle("map-dark-labels", activeBasemap === "satellite");
    $("map").classList.toggle("map-raster-mode", activeBasemap !== "clean" || z >= 5);
    restyleVectors();

    if (z >= 2.75) statesLayer.addTo(map); else statesLayer.remove();
    if (layerState.labels && z >= 3.25 && z < 5.5) stateLabels.addTo(map); else stateLabels.remove();
    if (layerState.labels && z < 5 && activeBasemap === "clean") continentLabels.addTo(map); else continentLabels.remove();
    if (layerState.graticule) graticuleLayer.addTo(map); else graticuleLayer.remove();
    if (layerState.climate) climateBandLayer.addTo(map); else climateBandLayer.remove();
    if (layerState.longevity) longevityLayer.addTo(map); else longevityLayer.remove();
    if (layerState.networks) networkLayer.addTo(map); else networkLayer.remove();

    $("layers-badge").textContent = String(Object.values(layerState).filter(Boolean).length);
    updateOverlayLegend();
  }

  // =========================================================
  // APPLICATION STATE & DOMAIN HELPERS
  // =========================================================
  let atlas, sources, projects, people;
  let publicationsById = new Map();
  let publicationsByProject = new Map();
  let pubByEvidenceId = new Map();
  let records = [], visible = [];
  let reviewedYear = 2026;
  let activeView = "atlas";
  let railMode = "trials";
  let railOpen = true;
  let activeBrief = "all";
  let timelineCat = "all";
  let openProjectId = null;
  let pinnedCompare = [...DEFAULT_COMPARE];
  const markerFor = new Map();

  // Bridges granular publication catalog topics into canonical cross-trial #Concept hubs
  const PUB_TOPIC_BRIDGE = {
    "Economics": "Farm economics",
    "Crop productivity": "Crop yield",
    "Weeds": "Pest & weed ecology",
    "Nitrogen": "Nutrient cycling",
    "Crop quality & nutrition": "Food composition",
    "Carbon cycling": "Soil carbon & quality",
    "Soil organic matter": "Soil carbon & quality",
    "Cover crops": "Cover cropping",
    "Tillage": "Reduced tillage",
  };
  const CANON_AUTHOR_TO_RES_ID = {
    "Das, S.": "saurav-das",
    "Smith, A.H.": "andrew-smith",
    "Drinkwater, L.E.": "laurie-drinkwater",
    "Ryan, M.R.": "matthew-ryan",
    "Cavigelli, M.A.": "michel-cavigelli",
  };
  const bridgeTopic = (t) => PUB_TOPIC_BRIDGE[t] || t;

  // Shared domain-aware agronomy search expansion (helps researchers find VAM/AM fungi when typing "AMF", microbiomes when typing "microbes", etc.)
  const AG_SYNONYM_GROUPS = [
    {
      triggers: ["amf", "vam", "mycorrhiza", "mycorrhizae", "mycorrhizal", "arbuscular"],
      terms: ["amf", "vam", "mycorrhiz", "arbuscular", "am fungi"],
      label: "AMF / arbuscular mycorrhizal & VAM fungi",
    },
    {
      triggers: ["microbe", "microbes", "microbial", "microbiome", "microbiomes", "microbiota", "biota"],
      terms: ["microb", "biota", "mycorrhiz", "fungi", "fungus", "fungal", "nematode", "earthworm", "rhizosphere", "bacteria", "soil biology"],
      label: "microbial biomass, soil microbiomes, fungi & soil biota",
    },
    {
      triggers: ["soc", "carbon"],
      terms: ["soc", "soil organic carbon", "soil carbon", "carbon"],
      label: "soil organic carbon (SOC) & carbon cycling",
    },
    {
      triggers: ["som"],
      terms: ["som", "soil organic matter", "organic matter"],
      label: "soil organic matter (SOM)",
    },
    {
      triggers: ["ghg", "emissions", "climate"],
      terms: ["ghg", "greenhouse", "emission", "carbon footprint", "global warming", "climate"],
      label: "greenhouse gas emissions & climate",
    },
    {
      triggers: ["nitrate", "nitrogen"],
      terms: ["nitrogen", "nitrate", "n-15", "leaching"],
      label: "nitrogen & nitrate cycling",
    },
    {
      triggers: ["tillage", "no-till", "notill", "plough", "plow"],
      terms: ["tillage", "no-till", "tilled", "plough", "plow"],
      label: "tillage & no-till systems",
    },
    {
      triggers: ["drought", "water", "infiltration"],
      terms: ["drought", "water", "infiltration", "hydraulic", "extreme climate"],
      label: "water infiltration, hydraulics & drought resilience",
    },
    {
      triggers: ["profit", "profitability", "economic", "economics"],
      terms: ["profit", "economic", "cost", "income", "return", "premium"],
      label: "profitability, costs & farm economics",
    },
    {
      triggers: ["corn", "maize"],
      terms: ["corn", "maize"],
      label: "maize / corn",
    },
    {
      triggers: ["weed", "weeds"],
      terms: ["weed", "weeds"],
      label: "weed ecology & competition",
    },
    {
      triggers: ["pesticide", "pesticides", "pyrethroid"],
      terms: ["pesticide", "pyrethroid", "biomarker", "herbicide"],
      label: "pesticides & exposure biomarkers",
    },
  ];

  function expandAgQuery(rawQuery) {
    const words = fold(String(rawQuery || "").trim()).split(/\s+/).filter(Boolean);
    if (!words.length) return { words: [], groups: [], expandedNotes: [], highlightTerms: [] };
    const groups = [];
    const expandedNotes = [];
    const highlightTerms = new Set();
    for (const w of words) {
      const matched = AG_SYNONYM_GROUPS.find((g) => g.triggers.includes(w));
      if (matched) {
        groups.push(matched.terms);
        if (!expandedNotes.includes(matched.label)) expandedNotes.push(matched.label);
        matched.terms.forEach((t) => { if (t.length >= 3) highlightTerms.add(t); });
      } else {
        groups.push([w]);
        if (w.length >= 2) highlightTerms.add(w);
      }
    }
    return { words, groups, expandedNotes, highlightTerms: [...highlightTerms] };
  }

  function matchesAgQuery(haystackFolded, parsed) {
    if (!parsed || !parsed.groups.length) return true;
    return parsed.groups.every((alts) => alts.some((term) => haystackFolded.includes(term)));
  }

  function highlightAgHtml(text, parsed) {
    const safe = esc(text);
    if (!parsed || !parsed.highlightTerms.length || !safe) return safe;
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

  function buildPubAPA(pub, project) {
    const authors = pub.authors?.length ? pub.authors.join("; ") : (project?.name || "Rodale Institute");
    const yr = pub.year ? ` (${pub.year}). ` : ". ";
    const venue = pub.venue ? ` ${pub.venue}.` : "";
    const link = pub.doi ? ` https://doi.org/${pub.doi}` : (pub.url ? ` ${pub.url}` : "");
    return `${authors}${yr}${pub.title}.${venue}${link}`.trim();
  }

  function buildPubBibTeX(pub, project) {
    const key = (pub.id || "pub").replace(/[^a-zA-Z0-9_-]/g, "");
    const entryType = pub.doc_type === "Chapter / thesis" ? "incollection" :
      pub.doc_type === "Report / synthesis" ? "techreport" : "article";
    const author = pub.authors?.length ? pub.authors.join(" and ") : (project?.name || "Unknown");
    return [
      `@${entryType}{${key},`,
      `  title = {${String(pub.title || "").replace(/[{}]/g, "")}},`,
      `  author = {${author}},`,
      pub.year ? `  year = {${pub.year}},` : null,
      pub.venue ? `  journal = {${pub.venue.replace(/[{}]/g, "")}},` : null,
      pub.doi ? `  doi = {${pub.doi}},` : null,
      pub.url ? `  url = {${pub.url}},` : null,
      project ? `  note = {Indexed in Organic Research Atlas (${project.name})}` : null,
      "}",
    ].filter(Boolean).join("\n");
  }

  const category = (p) => p.category || (
    p.design === "Randomized diet trial" ? "diet" :
    ["Prospective cohort", "Paired farm study"].includes(p.design) ? "cohort" : "field"
  );
  const categoryColor = (p) => {
    const c = category(p);
    return c === "diet" ? "#d94e28" : c === "cohort" ? "#5b5bd6" : "#2563eb";
  };
  const domainTone = (domain) => {
    if (/human health|food|crop yield/i.test(domain)) return "warm";
    if (/pest|nutrient|biodiversity/i.test(domain)) return "indigo";
    return "";
  };
  function domainMeta(domain) {
    if (/soil carbon/i.test(domain)) return { tag: "SOIL CARBON", short: "Soil carbon", color: "#2563eb", bg: "#eff6ff", border: "#bfdbfe", text: "#1d4ed8" };
    if (/crop yield/i.test(domain)) return { tag: "CROP YIELD", short: "Crop yield", color: "#d94e28", bg: "#fff3ef", border: "#fed7aa", text: "#b43b1a" };
    if (/food composition/i.test(domain)) return { tag: "FOOD COMP.", short: "Food comp.", color: "#5b5bd6", bg: "#eef2ff", border: "#c7d2fe", text: "#4338ca" };
    if (/human health/i.test(domain)) return { tag: "HEALTH", short: "Health", color: "#d94e28", bg: "#fff3ef", border: "#fed7aa", text: "#b43b1a" };
    if (/nutrient/i.test(domain)) return { tag: "NUTRIENTS", short: "Nutrients", color: "#0284c7", bg: "#f0f9ff", border: "#bae6fd", text: "#0369a1" };
    if (/economics/i.test(domain)) return { tag: "ECONOMICS", short: "Economics", color: "#475569", bg: "#f1f5f9", border: "#cbd5e1", text: "#334155" };
    return { tag: trimText(domain || "OUTCOME", 12).toUpperCase(), short: trimText(domain || "Outcome", 14), color: "#475569", bg: "#f1f5f9", border: "#cbd5e1", text: "#334155" };
  }

  const coord = (p) => [p.lat, p.lng];
  const countLabel = (n, s) => n + " " + s + (n === 1 ? "" : "s");
  const trialAge = (p) => (p.start_year != null && p.design === "Long-term field trial")
    ? Math.max(0, reviewedYear - p.start_year) : null;

  function sourceLink(id, label) {
    const s = sources.get(id);
    return s ? '<a href="' + safeUrl(s.url) + '" target="_blank" rel="noopener">' + esc(label || s.title) + " ↗</a>" : "";
  }

  function formatEstimate(e) {
    if (e.estimate == null) return "";
    const isPct = e.unit === "%" || /^percent/i.test(e.measure || "");
    const sign = isPct && e.estimate > 0 ? "+" : "";
    const val = sign + e.estimate + (isPct ? "%" : "");
    const ci = e.ci95_low != null
      ? " (95% CI " + e.ci95_low + "–" + e.ci95_high + (isPct ? "%" : "") + ")"
      : "";
    const measure = e.measure ? " · " + e.measure : "";
    return val + ci + measure;
  }

  function methodPillsHtml(e) {
    const pills = [];
    if (e.sampling_depth_cm) pills.push('<span class="method-pill">Depth: ' + esc(e.sampling_depth_cm) + "</span>");
    if (e.esm_standardized === true) pills.push('<span class="method-pill esm-yes">ESM standardized</span>');
    else if (e.esm_standardized === false) pills.push('<span class="method-pill">Fixed depth (non-ESM)</span>');
    if (e.transition_status && e.transition_status !== "Not applicable") {
      pills.push('<span class="method-pill">' + esc(e.transition_status) + "</span>");
    }
    return pills.length ? '<div class="method-strip">' + pills.join("") + "</div>" : "";
  }

  function buildAPA(e, project) {
    const linkedPub = pubByEvidenceId.get(e.id);
    if (linkedPub) return buildPubAPA(linkedPub, project);
    const s = sources.get(e.source_id);
    const rawTitle = s?.title || project.name;
    const yr = e.year ? ` (${e.year}). ` : ". ";
    const link = s?.doi ? `https://doi.org/${s.doi}` : (s?.url || "");
    const parts = rawTitle.split(/\s+[·—–]\s+/);
    if (parts.length >= 2) {
      const authors = parts[0].trim();
      const paperTitle = parts.slice(1).join(" — ").trim();
      return `${authors}${yr}${paperTitle}. Indexed in Organic Research Atlas (${project.name}). ${link}`.trim();
    }
    const team = records.filter((r) => r.project.id === project.id).map((r) => r.name);
    const authorStr = team.length ? team.join(", ") : project.name;
    return `${authorStr}${yr}${rawTitle}. Indexed in Organic Research Atlas (${project.name}). ${link}`.trim();
  }

  function buildBibTeX(e, project) {
    const linkedPub = pubByEvidenceId.get(e.id);
    if (linkedPub) return buildPubBibTeX(linkedPub, project);
    const s = sources.get(e.source_id);
    const key = (e.id || project.id).replace(/[^a-zA-Z0-9_-]/g, "");
    const team = records.filter((r) => r.project.id === project.id).map((r) => r.name);
    const author = team.length ? team.join(" and ") : "Organic Research Atlas contributors";
    return [
      `@article{${key},`,
      `  title = {${(s?.title || project.name).replace(/[{}]/g, "")}},`,
      `  author = {${author}},`,
      e.year ? `  year = {${e.year}},` : null,
      s?.doi ? `  doi = {${s.doi}},` : null,
      s?.url ? `  url = {${s.url}},` : null,
      `  note = {Indexed in Organic Research Atlas (${project.name})}`,
      "}",
    ].filter(Boolean).join("\n");
  }

  function visibleProjects() {
    const ids = [...new Set(visible.map((r) => r.project.id))];
    return ids.map((id) => projects.get(id)).sort((a, b) =>
      (a.start_year || 9999) - (b.start_year || 9999) || a.name.localeCompare(b.name)
    );
  }

  function setRailOpen(open) {
    railOpen = Boolean(open);
    $("view-atlas").classList.toggle("rail-collapsed", !railOpen);
    $("rail-open").setAttribute("aria-expanded", String(railOpen));
  }

  function updateCompareTrayUI() {
    $("compare-count").textContent = String(pinnedCompare.length);
    $("compare-tray-btn").classList.toggle("has-items", pinnedCompare.length > 0);
    if (openProjectId) {
      const pinned = pinnedCompare.includes(openProjectId);
      $("dossier-compare-btn").textContent = pinned ? "Pinned ✓" : "+ Compare";
      $("dossier-compare-btn").classList.toggle("pinned", pinned);
    }
  }

  function togglePinCompare(projectId) {
    const idx = pinnedCompare.indexOf(projectId);
    if (idx >= 0) {
      pinnedCompare.splice(idx, 1);
    } else {
      if (pinnedCompare.length >= 4) pinnedCompare.shift();
      pinnedCompare.push(projectId);
    }
    updateCompareTrayUI();
    renderRailList();
    renderComparator();
    renderTimeline();
    renderEvidenceView();
    syncURL();
  }

  // =========================================================
  // 5-VIEW WORKSPACE SWITCHER
  // =========================================================
  function switchView(viewName, sync = true) {
    if (!VIEWS.includes(viewName)) viewName = "atlas";
    activeView = viewName;
    for (const v of VIEWS) {
      $("view-" + v).hidden = v !== viewName;
      $("nav-" + v).setAttribute("aria-selected", String(v === viewName));
    }
    if (viewName === "atlas") {
      requestAnimationFrame(() => map.invalidateSize());
    } else if (viewName === "network") {
      window.scrollTo({ top: 0, behavior: "instant" });
      requestAnimationFrame(() => { resizeNetCanvas(); fitNetworkGraph(false); kickNetLoop(); });
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    if (sync) syncURL();
  }

  // =========================================================
  // GUIDED DATA OVERLAYS & MAP MARKERS
  // =========================================================
  function curvedArc(a, b, steps = 28) {
    const pts = [];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lift = Math.min(14, dist * 0.16);
    const midLat = (a[0] + b[0]) / 2 + lift;
    const midLng = (a[1] + b[1]) / 2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      pts.push([
        u * u * a[0] + 2 * u * t * midLat + t * t * b[0],
        u * u * a[1] + 2 * u * t * midLng + t * t * b[1],
      ]);
    }
    return pts;
  }

  function drawGuidedDataLayers() {
    longevityLayer.clearLayers();
    networkLayer.clearLayers();
    const visiblePids = new Set(visible.map((r) => r.project.id));

    for (const pid of visiblePids) {
      const p = projects.get(pid);
      const age = trialAge(p);
      if (age == null || age < 5) continue;
      L.circleMarker(coord(p), {
        pane: "longevity", radius: Math.min(34, 12 + age * 0.45),
        color: "#2563eb", weight: 1.5, opacity: 0.55, fillColor: "#2563eb", fillOpacity: 0.09,
      })
        .bindTooltip(esc(p.name + " · " + age + " yrs (Est. " + p.start_year + ")"), { direction: "top" })
        .addTo(longevityLayer);
    }

    for (const arc of NETWORK_ARCS) {
      if (!visiblePids.has(arc.from) || !visiblePids.has(arc.to)) continue;
      L.polyline(curvedArc(coord(projects.get(arc.from)), coord(projects.get(arc.to))), {
        pane: "networks", color: arc.color, weight: 1.6, opacity: 0.52, dashArray: "5 5",
      }).bindTooltip(esc(arc.label), { sticky: true }).addTo(networkLayer);
    }
  }

  function fitProjects(rows) {
    if (!rows.length) return;
    const isDesktop = window.innerWidth > 860;
    const leftPad = isDesktop && railOpen ? 426 : 52;
    const rightPad = isDesktop && !$("dossier").hidden ? 470 : 52;
    map.fitBounds(L.latLngBounds(rows.map((r) => coord(r.project))), {
      paddingTopLeft: [leftPad, 64], paddingBottomRight: [rightPad, 64], maxZoom: 6, animate: false,
    });
  }

  function zoomToProject(p, targetZoom = 9, animate = true) {
    if (!p) return;
    const z = Math.min(14, Math.max(map.getZoom(), targetZoom));
    const isDesktop = window.innerWidth > 860;
    const leftPad = isDesktop && railOpen ? 410 : 24;
    const rightPad = isDesktop && !$("dossier").hidden ? 456 : 24;
    const pt = map.project(coord(p), z);
    // Offset map center so the trial pin lands visually centered between the left rail & right dossier
    const adjusted = map.unproject(L.point(pt.x + (rightPad - leftPad) / 2, pt.y), z);
    map.setView(adjusted, z, { animate });
  }

  function openClusterPopup(group) {
    const html = '<div class="cluster-popup"><h4>' + group.projects.length + ' nearby trials</h4><ul class="cluster-list">' +
      group.projects.map((p) =>
        '<li><button type="button" class="cluster-item-btn" data-cluster-open="' + esc(p.id) + '">' +
        esc(p.name) + "<span>" + esc(p.city + " · " + p.period) + "</span></button></li>"
      ).join("") +
      '</ul><button type="button" class="popup-btn" data-zoom-cluster>Zoom in to separate</button></div>';
    const popup = L.popup({ maxWidth: 290, minWidth: 220, offset: [0, -8] })
      .setLatLng(group.marker.getLatLng()).setContent(html).openOn(map);
    const el = popup.getElement();
    el.querySelectorAll("[data-cluster-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        map.closePopup();
        openDossier(btn.dataset.clusterOpen, false);
      });
    });
    el.querySelector("[data-zoom-cluster]")?.addEventListener("click", () => {
      map.closePopup();
      map.fitBounds(L.latLngBounds(group.projects.map(coord)), {
        padding: [80, 80], maxZoom: Math.max(map.getZoom() + 3, 8), animate: true,
      });
    });
  }

  let lastPinClick = { key: null, time: 0 };

  function drawMarkers() {
    markers.clearLayers();
    markerFor.clear();
    const projectIdsOrdered = [...new Set(visible.map((r) => r.project.id))].sort();
    const groups = [];
    for (const id of projectIdsOrdered) {
      const p = projects.get(id), point = map.project(coord(p));
      let group = groups.find((g) => g.point.distanceTo(point) < 28);
      if (!group) { group = { point, projects: [] }; groups.push(group); }
      group.projects.push(p);
    }
    const townPositions = [];
    for (const g of groups) {
      const first = g.projects[0], n = g.projects.length;
      const projectIds = new Set(g.projects.map((p) => p.id));
      const groupKey = [...projectIds].sort().join("|");
      const centroid = [
        g.projects.reduce((s, p) => s + p.lat, 0) / n,
        g.projects.reduce((s, p) => s + p.lng, 0) / n,
      ];
      const title = g.projects.map((p) => p.name).join(" · ");
      const tipHtml = esc(title) + '<br><span style="opacity:.75;font-size:.69rem">' +
        (n > 1 ? "Click to list · Double-click to zoom in" : "Click for dossier · Double-click to zoom in") + "</span>";
      const cats = new Set(g.projects.map(category));
      const isSelected = openProjectId && projectIds.has(openProjectId);

      const handlePinZoom = () => {
        map.closePopup();
        if (n > 1) {
          const isDesktop = window.innerWidth > 860;
          const leftPad = isDesktop && railOpen ? 430 : 72;
          const rightPad = isDesktop && !$("dossier").hidden ? 470 : 72;
          map.fitBounds(L.latLngBounds(g.projects.map(coord)), {
            paddingTopLeft: [leftPad, 80],
            paddingBottomRight: [rightPad, 80],
            maxZoom: Math.max(map.getZoom() + 3, 8),
            animate: true,
          });
        } else {
          openDossier(first.id, false);
          zoomToProject(first, Math.max(map.getZoom() + 3, 9), true);
        }
      };

      const marker = L.marker(centroid, {
        title, alt: title,
        icon: L.divIcon({
          className: "atlas-pin " + category(first) + (n > 1 ? " group" : "") + (cats.size > 1 ? " mixed" : "") + (isSelected ? " active" : ""),
          html: n > 1 ? "<b>" + n + "</b>" : "", iconSize: [28, 28], iconAnchor: [14, 14],
        }),
      })
        .bindTooltip(tipHtml, { direction: "top", offset: [0, -10] })
        .on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          const now = Date.now();
          if (lastPinClick.key === groupKey && (now - lastPinClick.time) < 420) {
            lastPinClick = { key: null, time: 0 };
            handlePinZoom();
            return;
          }
          lastPinClick = { key: groupKey, time: now };
          if (n > 1) openClusterPopup(markerFor.get(first.id));
          else openDossier(first.id, false);
        })
        .on("dblclick", (ev) => {
          L.DomEvent.stopPropagation(ev);
          lastPinClick = { key: null, time: 0 };
          handlePinZoom();
        })
        .addTo(markers);
      marker.getElement().setAttribute("aria-label", title);

      if (layerState.labels && map.getZoom() >= 5 && n === 1 && townPositions.every((pt) =>
        Math.abs(g.point.x - pt.x) > 110 || Math.abs(g.point.y - pt.y) > 16)) {
        L.marker(centroid, {
          pane: "townNames", interactive: false, keyboard: false,
          icon: L.divIcon({ className: "town-label", html: esc(first.city.split(",")[0]), iconSize: [110, 16], iconAnchor: [-13, 8] }),
        }).addTo(markers);
        townPositions.push(g.point);
      }
      for (const id of projectIds) markerFor.set(id, { marker, projectIds, projects: g.projects });
    }
  }

  map.on("zoomend", () => { setMapDetail(); drawMarkers(); });

  // =========================================================
  // CANONICAL TRIAL DOSSIER DRAWER (SCHEMA V3 PROTOCOL + MULTI-PAPER)
  // =========================================================
  function renderDossierPubList(projectId, filterType = "all", query = "") {
    const container = $("dossier-pub-list");
    if (!container) return;
    const allPubs = publicationsByProject.get(projectId) || [];
    const parsed = expandAgQuery(query);
    const filtered = allPubs
      .filter((pub) => {
        if (filterType === "journal" && pub.doc_type !== "Journal article" && pub.doc_type !== "Preprint") return false;
        if (filterType === "report" && pub.doc_type !== "Report / synthesis") return false;
        if (filterType === "chapter" && pub.doc_type !== "Chapter / thesis") return false;
        if (filterType === "review" && pub.status === "verified") return false;
        if (parsed.groups.length) {
          const hay = fold([
            pub.year, pub.title, (pub.authors || []).join(" "), pub.venue, pub.doi,
            (pub.topics || []).join(" "), (pub.crops || []).join(" "), pub.outcome, pub.finding,
          ].join(" "));
          if (!matchesAgQuery(hay, parsed)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.status === "pending") - (b.status === "pending") || (b.year || 0) - (a.year || 0) || (a.catalog_id || 999) - (b.catalog_id || 999));

    if (!filtered.length) {
      container.innerHTML = '<p class="meta">No publications match this filter.</p>';
      return;
    }

    container.innerHTML = filtered.map((pub) => {
      const st = pubStatusMeta(pub);
      const isPending = pub.status !== "verified";
      const linkHtml = pub.url
        ? '<a href="' + safeUrl(pub.url) + '" target="_blank" rel="noopener">' + (pub.doi ? "DOI ↗" : "Source ↗") + "</a>"
        : '<span class="meta">No URL indexed yet</span>';
      return '<article class="pub-item' + (isPending ? " is-pending" : "") + '">' +
        '<div class="pub-item-head">' +
        '<span class="pub-year-badge">' + esc(pub.year || "—") + "</span>" +
        '<span class="pub-type-badge ' + pubTypeBadgeClass(pub.doc_type) + '">' + esc(pub.doc_type) + "</span>" +
        '<span class="pub-status-badge ' + st.cls + '">' + esc(st.label) + "</span></div>" +
        '<div class="pub-title">' + highlightAgHtml(pub.title, parsed) + "</div>" +
        (pub.authors?.length ? '<div class="pub-authors">' + esc(pub.authors.join("; ")) + "</div>" : "") +
        (pub.venue ? '<div class="pub-venue">' + esc(pub.venue) + "</div>" : "") +
        (pub.finding
          ? '<p class="pub-finding">' + highlightAgHtml(pub.finding, parsed) + "</p>"
          : (pub.status === "pending"
            ? '<p class="pub-finding" style="font-style:italic">Forthcoming / in-progress record — citation details pending verification.</p>'
            : '<p class="pub-finding" style="font-style:italic">Catalog title indexed — full-text finding pending verification.</p>')) +
        '<div class="pub-foot">' + linkHtml +
        (pub.doi ? '<span class="doi-tag">doi:' + esc(pub.doi) + "</span>" : "") +
        (pub.status !== "pending"
          ? '<span class="foot-right"><button type="button" class="copy-btn" data-copy-pub-apa="' + esc(pub.id) + '">APA</button>' +
            '<button type="button" class="copy-btn" data-copy-pub-bib="' + esc(pub.id) + '">BibTeX</button></span>'
          : "") +
        "</div></article>";
    }).join("");
  }

  function openDossier(projectId, panMap = true) {
    const p = projects.get(projectId);
    if (!p) return;
    openProjectId = projectId;
    if (activeView !== "atlas") switchView("atlas", false);
    if (!visible.some((r) => r.project.id === projectId)) {
      clearFilters();
      applyFilters(false);
    }
    if (window.innerWidth < 1180 && railOpen) {
      setRailOpen(false);
    }
    if (panMap) {
      $("dossier").hidden = false;
      zoomToProject(p, Math.max(map.getZoom(), 6), false);
    }
    const team = records.filter((r) => r.project.id === projectId);
    const findings = atlas.evidence
      .filter((e) => e.project_id === projectId)
      .sort((a, b) => (b.year || 0) - (a.year || 0));
    const pubList = publicationsByProject.get(projectId) || [];
    const catalogedCount = pubList.filter((x) => x.status !== "pending").length;
    const pendingCount = pubList.filter((x) => x.status === "pending").length;
    const journalCount = pubList.filter((x) => x.doc_type === "Journal article" || x.doc_type === "Preprint").length;
    const reportCount = pubList.filter((x) => x.doc_type === "Report / synthesis").length;
    const chapterCount = pubList.filter((x) => x.doc_type === "Chapter / thesis").length;
    const reviewCount = pubList.filter((x) => x.status !== "verified").length;

    const age = trialAge(p);
    const placeParts = [p.city, p.region && !p.city.includes(p.region) ? p.region : null, p.country].filter(Boolean);
    const soilText = [p.soil, p.soil_group && p.soil !== p.soil_group ? "(" + p.soil_group + ")" : null].filter(Boolean).join(" ") || "Not documented";
    const climateText = [p.climate_zone, p.climate && p.climate !== p.climate_zone ? "(" + p.climate + ")" : null].filter(Boolean).join(" ") || "Not applicable";

    const archiveHtml = pubList.length
      ? '<div class="dossier-sec">' +
        '<div class="pub-archive-head"><h4>Publication archive (' + catalogedCount + " cataloged" + (pendingCount ? " · " + pendingCount + " pending" : "") + ")</h4>" +
        '<button type="button" class="pub-graph-cta" data-open-net-trial="' + esc(p.id) + '">Explore in Knowledge Graph ↗</button></div>' +
        '<div class="pub-archive-controls">' +
        '<input type="search" id="dossier-pub-search" class="pub-archive-search" placeholder="Filter ' + pubList.length + ' records by title, author, year, topic…">' +
        '<div class="pub-filter-pills" role="group" aria-label="Filter trial publications">' +
        '<button type="button" class="pub-pill" data-pub-filter="all" aria-pressed="true">All (' + pubList.length + ")</button>" +
        '<button type="button" class="pub-pill" data-pub-filter="journal" aria-pressed="false">Journal &amp; preprint (' + journalCount + ")</button>" +
        '<button type="button" class="pub-pill" data-pub-filter="report" aria-pressed="false">Reports (' + reportCount + ")</button>" +
        '<button type="button" class="pub-pill" data-pub-filter="chapter" aria-pressed="false">Chapters / theses (' + chapterCount + ")</button>" +
        '<button type="button" class="pub-pill" data-pub-filter="review" aria-pressed="false">Needs verification (' + reviewCount + ")</button>" +
        '</div></div><div id="dossier-pub-list" class="pub-archive-list"></div></div>'
      : "";

    $("dossier-kicker").innerHTML = '<i class="record-dot ' + category(p) + '" style="margin-top:0"></i>' + esc(p.design);
    const trialPageCta = p.page_url
      ? '<div class="dossier-page-cta">' +
        '<a class="solid-link" href="' + esc(p.page_url) + '">Open full trial page →</a>' +
        '<span class="meta">Dedicated profile · treatments, 45-yr archive &amp; stewardship</span></div>'
      : "";
    $("dossier-body").innerHTML =
      '<h2 class="dossier-title">' + esc(p.name) + "</h2>" +
      '<p class="dossier-place">' + esc(p.location_type + " · " + placeParts.join(", ")) + "</p>" +
      '<div class="dossier-lifespan">' + esc(p.period) + (age ? " · " + age + " years running" : "") + (catalogedCount ? " · " + catalogedCount + " indexed papers" : "") + "</div>" +
      trialPageCta +
      '<p class="dossier-focus">' + esc(p.focus) + "</p>" +
      '<div class="dossier-sec"><h4>Protocol &amp; site context</h4>' +
      '<dl class="protocol-grid">' +
      "<dt>Climate</dt><dd>" + esc(climateText) + "</dd>" +
      "<dt>Soil</dt><dd>" + esc(soilText) + "</dd>" +
      (p.nutrient_source ? "<dt>Nutrients</dt><dd>" + esc(p.nutrient_source) + "</dd>" : "") +
      (p.control_arm ? "<dt>Control arm</dt><dd>" + esc(p.control_arm) + "</dd>" : "") +
      (p.practices.length ? "<dt>Practices</dt><dd>" + esc(p.practices.join(", ")) + "</dd>" : "") +
      (p.crops.length ? "<dt>Crops</dt><dd>" + esc(p.crops.join(", ")) + "</dd>" : "") +
      "</dl>" +
      '<div class="tag-row">' + p.topics.map((t) => '<span class="tag-chip">' + esc(t) + "</span>").join("") + "</div></div>" +
      '<div class="dossier-sec"><h4>Structured evidence findings (' + findings.length + ")</h4>" +
      (findings.map((e) => {
        const s = sources.get(e.source_id);
        const est = formatEstimate(e);
        const neg = e.estimate != null && e.estimate < 0;
        return '<div class="dossier-finding">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">' +
          '<span class="domain-pill ' + domainTone(e.outcome_domain) + '">' + esc(e.outcome_domain) + "</span>" +
          (est ? '<span class="estimate-badge' + (neg ? " neg" : "") + '">' + esc(est) + "</span>" : "") + "</div>" +
          methodPillsHtml(e) +
          '<div style="font-size:.8rem;color:var(--muted)"><strong>' + esc(e.outcome) + "</strong> · " + esc(e.exposure) + " vs. " + esc(e.comparator) + "</div>" +
          '<p class="finding-prose">' + esc(e.finding) + "</p>" +
          '<p class="limits"><strong>Limits.</strong> ' + esc(e.limitation) + "</p>" +
          '<div style="display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;font-size:.78rem">' +
          sourceLink(e.source_id, "Study source" + (e.year ? " · " + e.year : "")) +
          (s?.doi ? '<span class="doi-tag">doi:' + esc(s.doi) + "</span>" : "") +
          '<span class="foot-right">' +
          '<button type="button" class="copy-btn" data-copy-apa="' + esc(e.id) + '">Copy APA</button>' +
          '<button type="button" class="copy-btn" data-copy-bib="' + esc(e.id) + '">Copy BibTeX</button>' +
          "</span></div></div>";
      }).join("") || '<p class="meta">No findings indexed yet.</p>') + "</div>" +
      archiveHtml +
      '<div class="dossier-sec"><h4>Stewardship &amp; credited researchers (' + team.length + ')</h4><div class="team-list">' +
      team.map((r) => {
        const person = people.get(r.researcher_id);
        return '<div class="team-item"><strong>' + esc(r.name) + "</strong><span>" + esc(r.role) + " · " + esc(r.institution) + "</span>" +
          sourceLink(r.source_id, "Role source") +
          (person?.orcid ? ' · <a href="https://orcid.org/' + esc(person.orcid) + '" target="_blank" rel="noopener">ORCID ' + esc(person.orcid) + " ↗</a>" : "") +
          "</div>";
      }).join("") + "</div></div>" +
      '<div class="dossier-sec"><h4>Primary sources</h4><div class="source-list">' +
      p.sources.map((sid) => {
        const s = sources.get(sid);
        return "<div>" + sourceLink(sid) + (s?.doi ? ' <span class="doi-tag">doi:' + esc(s.doi) + "</span>" : "") + "</div>";
      }).join("") + "</div></div>";

    if (pubList.length) {
      let curPubFilter = "all";
      renderDossierPubList(projectId, curPubFilter, "");
      const pubSearchEl = $("dossier-pub-search");
      pubSearchEl?.addEventListener("input", () => renderDossierPubList(projectId, curPubFilter, pubSearchEl.value));
      $("dossier-body").querySelectorAll("[data-pub-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          curPubFilter = btn.dataset.pubFilter;
          $("dossier-body").querySelectorAll("[data-pub-filter]").forEach((b) =>
            b.setAttribute("aria-pressed", String(b === btn))
          );
          renderDossierPubList(projectId, curPubFilter, pubSearchEl?.value || "");
        });
      });
    }

    $("dossier").hidden = false;
    $("view-atlas").classList.add("dossier-open");
    updateCompareTrayUI();
    renderRailList();
    drawMarkers();
    history.replaceState(null, "", location.pathname + location.search + "#trial=" + encodeURIComponent(projectId));
  }

  function closeDossier() {
    openProjectId = null;
    $("dossier").hidden = true;
    $("view-atlas").classList.remove("dossier-open");
    renderRailList();
    drawMarkers();
    if (location.hash.startsWith("#trial=") || location.hash.startsWith("#r=")) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  // =========================================================
  // LEFT FLOATING DRAWER LIST
  // =========================================================
  function renderRailList() {
    const trialList = visibleProjects();
    $("rail-open-label").textContent = "Explore (" + trialList.length + ")";
    if (railMode === "trials") {
      $("result-count").textContent = countLabel(trialList.length, "trial");
      $("results").innerHTML = trialList.map((p) => {
        const teamCount = records.filter((r) => r.project.id === p.id).length;
        const findingCount = atlas.evidence.filter((e) => e.project_id === p.id).length;
        const archiveCount = (publicationsByProject.get(p.id) || []).filter((x) => x.status !== "pending").length;
        const age = trialAge(p);
        const pinned = pinnedCompare.includes(p.id);
        const paperSummary = archiveCount ? " · " + archiveCount + " papers" : (findingCount > 1 ? " · " + findingCount + " papers" : "");
        return '<li class="rail-card' + (openProjectId === p.id ? " active" : "") + '">' +
          '<button type="button" class="rail-card-main" data-open-trial="' + esc(p.id) + '">' +
          '<i aria-hidden="true" class="record-dot ' + category(p) + '"></i><span>' +
          '<span class="rail-title">' + esc(p.name) + "</span>" +
          '<span class="rail-sub">' + esc(p.city + " · " + p.country) + "</span></span></button>" +
          '<div class="rail-meta-row"><div class="rail-meta-left">' +
          (age ? '<span class="age-pill">Est. ' + esc(p.start_year) + " · " + age + "y</span>" : '<span class="age-pill">' + esc(p.design) + "</span>") +
          "<span>" + esc(countLabel(teamCount, "researcher") + paperSummary) + "</span></div>" +
          '<button type="button" class="pin-mini-btn' + (pinned ? " pinned" : "") + '" data-pin-compare="' + esc(p.id) + '">' +
          (pinned ? "Pinned ✓" : "+ Compare") + "</button></div></li>";
      }).join("") || '<li class="empty">No trials match these filters.</li>';
    } else {
      const distinct = new Set(visible.map((r) => r.researcher_id)).size;
      $("result-count").textContent = countLabel(distinct, "researcher");
      $("results").innerHTML = visible.map((r) => {
        const p = r.project;
        const person = people.get(r.researcher_id);
        return '<li class="rail-card' + (openProjectId === p.id ? " active" : "") + '">' +
          '<button type="button" class="rail-card-main" data-open-trial="' + esc(p.id) + '">' +
          '<i aria-hidden="true" class="record-dot ' + category(p) + '"></i><span>' +
          '<span class="rail-title">' + esc(r.name) + (person?.orcid ? " · ORCID" : "") + "</span>" +
          '<span class="rail-sub">' + esc(p.name) + " · " + esc(r.institution) + "</span></span></button>" +
          '<div class="rail-meta-row"><div class="rail-meta-left"><span>' + esc(p.city + ", " + p.country) + "</span></div></div></li>";
      }).join("") || '<li class="empty">No researchers match these filters.</li>';
    }
    $("export-csv").disabled = !visible.length;
  }

  // =========================================================
  // VIEW 2: EVIDENCE WORKBENCH (BOX-SHAPED ANNOTATED SVG PLOTS)
  // =========================================================
  function matchingEvidence(parsedQuery) {
    const visiblePids = new Set(visible.map((r) => r.project.id));
    const domain = $("outcome").value;
    const quantOnly = $("quant-only").checked;
    const parsed = parsedQuery || expandAgQuery($("evidence-search")?.value || "");
    return atlas.evidence.filter((e) => {
      if (!visiblePids.has(e.project_id)) return false;
      if (domain && e.outcome_domain !== domain) return false;
      if (quantOnly && e.estimate == null) return false;
      if (parsed.groups.length) {
        const p = projects.get(e.project_id);
        const s = sources.get(e.source_id);
        const lp = pubByEvidenceId.get(e.id);
        const hay = fold([
          p?.name, p?.country, p?.design, p?.focus, p?.nutrient_source, p?.control_arm,
          ...(p?.topics || []), ...(p?.practices || []), ...(p?.crops || []),
          e.year, e.outcome_domain, e.exposure, e.comparator, e.outcome, e.finding, e.limitation,
          e.measure, e.sampling_depth_cm, e.transition_status,
          s?.title, s?.doi,
          lp?.title, (lp?.authors || []).join(" "), lp?.venue, ...(lp?.topics || []), ...(lp?.crops || []),
        ].join(" "));
        if (!matchesAgQuery(hay, parsed)) return false;
      }
      return true;
    });
  }

  function matchingArchivePublications(parsed) {
    if (!parsed || !parsed.groups.length) return [];
    const visiblePids = new Set(visible.map((r) => r.project.id));
    const domain = $("outcome").value;
    return (atlas.publications || [])
      .filter((pub) => {
        if (!visiblePids.has(pub.project_id)) return false;
        if (domain) {
          const bridged = (pub.topics || []).map(bridgeTopic);
          if (!bridged.includes(domain)) return false;
        }
        const p = projects.get(pub.project_id);
        const hay = fold([
          p?.name, p?.country, pub.year, pub.doc_type, pub.title, (pub.authors || []).join(" "),
          pub.venue, pub.doi, ...(pub.topics || []), ...(pub.topics || []).map(bridgeTopic),
          ...(pub.crops || []), pub.outcome, pub.finding, pub.evidence_basis,
        ].join(" "));
        return matchesAgQuery(hay, parsed);
      })
      .sort((a, b) => (a.status === "pending") - (b.status === "pending") || (b.year || 0) - (a.year || 0));
  }

  function renderEvidenceOverview(items) {
    const matchedProjects = [...new Set(items.map((e) => e.project_id))].map((id) => projects.get(id));

    const catCounts = { field: 0, diet: 0, cohort: 0 };
    for (const p of matchedProjects) catCounts[category(p)]++;
    const segSlices = [
      { key: "field", label: "Field trials", count: catCounts.field, color: "#2563eb" },
      { key: "diet", label: "Diet RCTs", count: catCounts.diet, color: "#d94e28" },
      { key: "cohort", label: "Observational", count: catCounts.cohort, color: "#5b5bd6" },
    ].filter((s) => s.count > 0);

    const card1 = '<div class="ov-card"><div class="ov-card-head"><h3>Study designs</h3><span class="ov-card-total">' +
      matchedProjects.length + '</span></div><div class="seg-bar">' +
      segSlices.map((s) => '<div class="seg-slice" style="flex:' + s.count + ";background:" + s.color + '" title="' + esc(s.label + ": " + s.count) + '"></div>').join("") +
      '</div><div class="seg-legend">' +
      segSlices.map((s) => '<span><i style="background:' + s.color + '"></i>' + esc(s.label) + " (" + s.count + ")</span>").join("") +
      "</div></div>";

    const domainMap = new Map();
    for (const e of items) domainMap.set(e.outcome_domain, (domainMap.get(e.outcome_domain) || 0) + 1);
    const topDomains = [...domainMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const maxDom = topDomains[0]?.[1] || 1;
    const card2 = '<div class="ov-card"><div class="ov-card-head"><h3>Top outcome domains</h3><span class="ov-card-total">' +
      items.length + '</span></div><div class="mini-bars">' +
      (topDomains.map(([d, n]) =>
        '<div class="mini-bar-row"><span class="mini-bar-label" title="' + esc(d) + '">' + esc(d) + "</span>" +
        '<div class="mini-bar-track"><div class="mini-bar-fill" style="width:' + Math.round((n / maxDom) * 100) + '%;background:' +
        domainMeta(d).color + '"></div></div>' +
        '<span class="mini-bar-num">' + n + "</span></div>"
      ).join("") || '<span class="meta">No findings match</span>') + "</div></div>";

    const climMap = new Map();
    for (const p of matchedProjects) {
      const k = p.climate_zone || "Human diet / cohort";
      climMap.set(k, (climMap.get(k) || 0) + 1);
    }
    const topClim = [...climMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const maxClim = topClim[0]?.[1] || 1;
    const card3 = '<div class="ov-card"><div class="ov-card-head"><h3>Climate coverage</h3><span class="ov-card-total">' +
      climMap.size + '</span></div><div class="mini-bars">' +
      (topClim.map(([c, n]) =>
        '<div class="mini-bar-row"><span class="mini-bar-label" title="' + esc(c) + '">' + esc(c) + "</span>" +
        '<div class="mini-bar-track"><div class="mini-bar-fill" style="width:' + Math.round((n / maxClim) * 100) + '%;background:#0284c7"></div></div>' +
        '<span class="mini-bar-num">' + n + "</span></div>"
      ).join("") || '<span class="meta">No sites match</span>') + "</div></div>";

    $("evidence-overview").innerHTML = card1 + card2 + card3;
  }

  function renderEffectStrip(items) {
    const pctItems = items
      .filter((e) => e.estimate != null && (e.unit === "%" || /^percent/i.test(e.measure || "")))
      .sort((a, b) => b.estimate - a.estimate);
    const ratioItems = items
      .filter((e) => e.estimate != null && !(e.unit === "%" || /^percent/i.test(e.measure || "")))
      .sort((a, b) => a.estimate - b.estimate);

    // Panel A: Box-Shaped Annotated Diverging Bar Chart (% Contrasts & Baseline Changes)
    function pctSvgPanel() {
      if (!pctItems.length) {
        return '<div class="effect-panel"><div class="effect-panel-head"><div><h3>Percentage differences &amp; baseline changes</h3><p class="effect-caption">No percentage estimates match the active filter.</p></div><span class="scale-tag">% scale</span></div></div>';
      }
      const presentDomains = unique(pctItems.map((e) => e.outcome_domain));
      const legendHtml = '<div class="seg-legend" aria-label="Outcome domains represented">' +
        presentDomains.map((d) => {
          const dm = domainMeta(d);
          return '<span><i style="background:' + dm.color + '"></i>' + esc(d) + "</span>";
        }).join("") + "</div>";

      const W = 640, labelW = 248, plotL = labelW + 10, plotR = W - 104, plotW = plotR - plotL;
      const topPad = 30, rowH = 58, botPad = 26;
      const H = topPad + pctItems.length * rowH + botPad;
      const minV = -40, maxV = 40;
      const xOf = (v) => plotL + ((Math.max(minV, Math.min(maxV, v)) - minV) / (maxV - minV)) * plotW;
      const xZero = xOf(0);
      const ticks = [-40, -20, 0, 20, 40];

      const zones =
        '<rect x="' + plotL + '" y="' + (topPad - 4) + '" width="' + (xZero - plotL) + '" height="' + (H - botPad - topPad + 4) + '" fill="#fff7f5" opacity="0.7" rx="2"/>' +
        '<rect x="' + xZero + '" y="' + (topPad - 4) + '" width="' + (plotR - xZero) + '" height="' + (H - botPad - topPad + 4) + '" fill="#f0f7ff" opacity="0.75" rx="2"/>' +
        '<rect x="' + plotL + '" y="' + (topPad - 4) + '" width="' + plotW + '" height="' + (H - botPad - topPad + 4) + '" fill="none" stroke="#e2e8f0" stroke-width="1" rx="2"/>' +
        '<text class="svg-zone-lbl" x="' + (plotL + 6) + '" y="' + (topPad - 12) + '">← Lower in organic</text>' +
        '<text class="svg-zone-lbl" x="' + (plotR - 6) + '" y="' + (topPad - 12) + '" text-anchor="end">Higher in organic →</text>';

      const grid = ticks.map((t) => {
        const x = xOf(t);
        const isZ = t === 0;
        return '<line x1="' + x + '" y1="' + (topPad - 4) + '" x2="' + x + '" y2="' + (H - botPad) +
          '" stroke="' + (isZ ? "#475569" : "#e2e8f0") + '" stroke-width="' + (isZ ? 1.5 : 1) +
          '"' + (isZ ? ' stroke-dasharray="4 3"' : "") + "/>" +
          '<text class="svg-axis-lbl" x="' + x + '" y="' + (H - 8) + '" text-anchor="middle">' + (t > 0 ? "+" + t : t) + "%</text>";
      }).join("");

      const rows = pctItems.map((e, i) => {
        const p = projects.get(e.project_id);
        const dm = domainMeta(e.outcome_domain);
        const ry = topPad + i * rowH;
        const barY = ry + 18, barH = 18;
        const xVal = xOf(e.estimate);
        const bx = Math.min(xZero, xVal);
        const bw = Math.max(4, Math.abs(xVal - xZero));
        const valText = (e.estimate > 0 ? "+" : "") + e.estimate + "%";
        const isBaseline = /baseline/i.test(e.measure || "");
        const basisNote = (isBaseline ? "vs. baseline" : "org vs. conv.") +
          (e.sampling_depth_cm && /soil/i.test(e.outcome_domain) ? " · " + e.sampling_depth_cm : "") +
          (e.esm_standardized === true ? " · ESM" : "") +
          (e.transition_status && /conversion/i.test(e.transition_status) ? " · conversion" : "");
        const tagW = Math.max(58, dm.tag.length * 5.8 + 12);
        const shortOutcome = trimText(
          e.outcome.replace(/\s*\([^)]*\)/g, "").replace(/concentration/i, "").replace(/across rotation/i, "").replace(/grain /i, "").trim(),
          26
        );
        const divider = i > 0
          ? '<line x1="4" y1="' + ry + '" x2="' + (W - 4) + '" y2="' + ry + '" stroke="#f1f5f9" stroke-width="1"/>'
          : "";

        return '<g class="svg-row-hit" data-jump-atlas="' + esc(p.id) + '" role="button" tabindex="0">' +
          '<title>' + esc(p.name + " (" + (e.year || "") + ") · [" + dm.tag + "] " + e.outcome + " (" + valText + ", " + (e.measure || "") + ")") + "</title>" +
          divider +
          '<rect class="svg-row-bg" x="0" y="' + (ry + 1) + '" width="' + W + '" height="' + (rowH - 2) + '" rx="3"/>' +
          '<text class="svg-title" x="6" y="' + (ry + 16) + '">' + esc(trimText(p.name, 31)) + (e.year ? " (" + e.year + ")" : "") + "</text>" +
          '<rect x="6" y="' + (ry + 22) + '" width="' + tagW + '" height="14" rx="2" fill="' + dm.bg + '" stroke="' + dm.border + '" stroke-width="1"/>' +
          '<text class="svg-tag-txt" x="' + (6 + tagW / 2) + '" y="' + (ry + 32) + '" text-anchor="middle" fill="' + dm.text + '">' + esc(dm.tag) + "</text>" +
          '<text class="svg-bar-note" x="' + (6 + tagW + 7) + '" y="' + (ry + 32) + '">' + esc(shortOutcome) + "</text>" +
          '<text class="svg-sub" x="6" y="' + (ry + 49) + '">' + esc(trimText(basisNote, 40)) + "</text>" +
          '<rect x="' + bx + '" y="' + barY + '" width="' + bw + '" height="' + barH + '" rx="2" fill="' + dm.color + '" opacity="0.92"/>' +
          '<line x1="' + xVal + '" y1="' + barY + '" x2="' + xVal + '" y2="' + (barY + barH) + '" stroke="#0f172a" stroke-width="1.6" opacity="0.4"/>' +
          '<text class="svg-val" x="' + (W - 6) + '" y="' + (ry + 27) + '" text-anchor="end" fill="' + dm.color + '">' + esc(valText) + "</text>" +
          '<text class="svg-bar-note" x="' + (W - 6) + '" y="' + (ry + 41) + '" text-anchor="end">' + esc(dm.short) + "</text>" +
          "</g>";
      }).join("");

      return '<div class="effect-panel"><div class="effect-panel-head"><div><h3>Percentage differences &amp; baseline changes</h3>' +
        '<p class="effect-caption">Box bars colored by outcome domain (not direction) so yield, soil carbon, and food quality are immediately distinct.</p></div>' +
        '<span class="scale-tag">% scale</span></div>' + legendHtml +
        '<div class="svg-chart-wrap"><svg class="effect-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Annotated box bar chart of percentage contrasts">' +
        zones + grid + rows + "</svg></div></div>";
    }

    // Panel B: Box-Marker Forest Plot for Ratio & Hazard Scales (with 95% CI)
    function ratioSvgPanel() {
      if (!ratioItems.length) {
        return '<div class="effect-panel"><div class="effect-panel-head"><div><h3>Ratio &amp; hazard scales (95% CI)</h3><p class="effect-caption">No ratio or hazard-ratio estimates match the active filter.</p></div><span class="scale-tag">Ratio / HR</span></div></div>';
      }
      const legendHtml = '<div class="seg-legend" aria-label="Study designs represented">' +
        '<span><i style="background:#d94e28"></i>Urinary biomarker · Diet RCT</span>' +
        '<span><i style="background:#5b5bd6"></i>Disease incidence · Prospective cohort</span></div>';

      const W = 640, labelW = 248, plotL = labelW + 10, plotR = W - 122, plotW = plotR - plotL;
      const topPad = 30, rowH = 62, botPad = 26;
      const H = topPad + ratioItems.length * rowH + botPad;
      const minV = 0, maxV = 1.4;
      const xOf = (v) => plotL + ((Math.max(minV, Math.min(maxV, v)) - minV) / (maxV - minV)) * plotW;
      const xOne = xOf(1.0);
      const ticks = [0, 0.5, 1.0, 1.4];

      const zones =
        '<rect x="' + plotL + '" y="' + (topPad - 4) + '" width="' + (xOne - plotL) + '" height="' + (H - botPad - topPad + 4) + '" fill="#f0f7ff" opacity="0.75" rx="2"/>' +
        '<rect x="' + plotL + '" y="' + (topPad - 4) + '" width="' + plotW + '" height="' + (H - botPad - topPad + 4) + '" fill="none" stroke="#e2e8f0" stroke-width="1" rx="2"/>' +
        '<text class="svg-zone-lbl" x="' + (plotL + 6) + '" y="' + (topPad - 12) + '">← Lower exposure / risk (&lt; 1.0)</text>';

      const grid = ticks.map((t) => {
        const x = xOf(t);
        const isNull = t === 1.0;
        return '<line x1="' + x + '" y1="' + (topPad - 4) + '" x2="' + x + '" y2="' + (H - botPad) +
          '" stroke="' + (isNull ? "#475569" : "#e2e8f0") + '" stroke-width="' + (isNull ? 1.5 : 1) +
          '"' + (isNull ? ' stroke-dasharray="4 3"' : "") + "/>" +
          '<text class="svg-axis-lbl" x="' + x + '" y="' + (H - 8) + '" text-anchor="middle">' + (isNull ? "1.0 (null)" : t.toFixed(1)) + "</text>";
      }).join("");

      const rows = ratioItems.map((e, i) => {
        const p = projects.get(e.project_id);
        const ry = topPad + i * rowH;
        const cy = ry + 30;
        const x = xOf(e.estimate);
        const isRct = category(p) === "diet";
        const color = isRct ? "#d94e28" : "#5b5bd6";
        const badgeBg = isRct ? "#fff3ef" : "#eef2ff";
        const badgeBorder = isRct ? "#fed7aa" : "#c7d2fe";
        const badgeTxt = isRct ? "#b43b1a" : "#4338ca";
        const tag = isRct ? "BIOMARKER · RCT" : "DISEASE · COHORT";
        const tagW = isRct ? 92 : 96;
        const prefix = e.unit === "HR" ? "HR " : /geometric/i.test(e.measure || "") ? "GMR " : "";
        let ciSvg = "";
        if (e.ci95_low != null && e.ci95_high != null) {
          const xL = xOf(e.ci95_low), xH = xOf(e.ci95_high);
          ciSvg = '<line x1="' + xL + '" y1="' + cy + '" x2="' + xH + '" y2="' + cy + '" stroke="' + color + '" stroke-width="2.4"/>' +
            '<line x1="' + xL + '" y1="' + (cy - 6) + '" x2="' + xL + '" y2="' + (cy + 6) + '" stroke="' + color + '" stroke-width="2"/>' +
            '<line x1="' + xH + '" y1="' + (cy - 6) + '" x2="' + xH + '" y2="' + (cy + 6) + '" stroke="' + color + '" stroke-width="2"/>';
        }
        const ciLabel = e.ci95_low != null ? "95% CI " + e.ci95_low + "–" + e.ci95_high : "";
        const divider = i > 0
          ? '<line x1="4" y1="' + ry + '" x2="' + (W - 4) + '" y2="' + ry + '" stroke="#f1f5f9" stroke-width="1"/>'
          : "";
        return '<g class="svg-row-hit" data-jump-atlas="' + esc(p.id) + '" role="button" tabindex="0">' +
          '<title>' + esc(p.name + " (" + (e.year || "") + ") · " + e.outcome + " · " + prefix + e.estimate + " (" + ciLabel + ")") + "</title>" +
          divider +
          '<rect class="svg-row-bg" x="0" y="' + (ry + 1) + '" width="' + W + '" height="' + (rowH - 2) + '" rx="3"/>' +
          '<text class="svg-title" x="6" y="' + (ry + 16) + '">' + esc(trimText(p.name, 30)) + (e.year ? " (" + e.year + ")" : "") + "</text>" +
          '<rect x="6" y="' + (ry + 22) + '" width="' + tagW + '" height="14" rx="2" fill="' + badgeBg + '" stroke="' + badgeBorder + '" stroke-width="1"/>' +
          '<text class="svg-tag-txt" x="' + (6 + tagW / 2) + '" y="' + (ry + 32) + '" text-anchor="middle" fill="' + badgeTxt + '">' + esc(tag) + "</text>" +
          '<text class="svg-bar-note" x="' + (6 + tagW + 7) + '" y="' + (ry + 32) + '">' + esc(trimText(e.outcome.replace(/exposure biomarker/i, "").replace(/Incident /i, "").replace(/incident /i, "").trim(), 22)) + "</text>" +
          '<text class="svg-sub" x="6" y="' + (ry + 50) + '">' + esc(trimText((e.measure || "") + " · " + (isRct ? "40d crossover" : "prospective cohort"), 42)) + "</text>" +
          ciSvg +
          '<rect x="' + (x - 5.5) + '" y="' + (cy - 5.5) + '" width="11" height="11" rx="1.5" fill="' + color + '" stroke="#ffffff" stroke-width="1.8"/>' +
          '<text class="svg-val" x="' + (W - 6) + '" y="' + (ry + 25) + '" text-anchor="end" fill="' + color + '">' + esc(prefix + e.estimate) + "</text>" +
          (ciLabel ? '<text class="svg-sub" x="' + (W - 6) + '" y="' + (ry + 39) + '" text-anchor="end">' + esc(ciLabel) + "</text>" : "") +
          '<text class="svg-bar-note" x="' + (W - 6) + '" y="' + (ry + 52) + '" text-anchor="end">' + esc(isRct ? "Biomarker RCT" : "Observational") + "</text>" +
          "</g>";
      }).join("");

      return '<div class="effect-panel"><div class="effect-panel-head"><div><h3>Ratio &amp; hazard scales (95% CI)</h3>' +
        '<p class="effect-caption">Square forest markers and 95% confidence intervals vs. 1.0 null, separating RCT biomarkers from observational cohorts.</p></div>' +
        '<span class="scale-tag">Ratio / HR</span></div>' + legendHtml +
        '<div class="svg-chart-wrap"><svg class="effect-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Annotated square-marker forest plot of ratio and hazard estimates">' +
        zones + grid + rows + "</svg></div></div>";
    }

    $("effect-strip").innerHTML = pctSvgPanel() + ratioSvgPanel();
  }

  function renderEvidenceView() {
    const rawQ = ($("evidence-search")?.value || "").trim();
    const parsed = expandAgQuery(rawQ);
    const items = matchingEvidence(parsed);
    const archMatches = matchingArchivePublications(parsed);
    const projIds = new Set([...items.map((e) => e.project_id), ...archMatches.map((pub) => pub.project_id)]);
    $("evidence-count").textContent =
      countLabel(items.length, "finding") +
      (archMatches.length ? " · " + countLabel(archMatches.length, "archived paper") : "") +
      " · " + countLabel(projIds.size, "trial");

    const clearBtn = $("evidence-search-clear");
    if (clearBtn) clearBtn.hidden = !rawQ;
    document.querySelectorAll(".ev-qchip").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(fold(btn.dataset.evQuery) === fold(rawQ)))
    );

    const noteEl = $("evidence-search-note");
    if (noteEl) {
      if (rawQ) {
        const expText = parsed.expandedNotes.length
          ? " · Includes related terms: " + parsed.expandedNotes.join("; ")
          : "";
        noteEl.textContent = `Matched ${countLabel(items.length, "structured finding")} and ${countLabel(archMatches.length, "archived trial paper")} for "${rawQ}"${expText}.`;
        noteEl.hidden = false;
      } else {
        noteEl.hidden = true;
      }
    }

    const synth = BRIEFS[activeBrief];
    if (synth) {
      $("brief-synthesis").innerHTML = "<strong>" + esc(synth.title) + "</strong><p>" + esc(synth.body) + "</p>";
      $("brief-synthesis").hidden = false;
    } else {
      $("brief-synthesis").hidden = true;
    }

    // Matching Trial Archive Papers section (surfaces immediately when searching terms like AMF or microbes!)
    const archSec = $("evidence-archive-sec");
    if (archSec) {
      if (archMatches.length) {
        $("ev-archive-title").textContent = "Matching trial archive papers (" + archMatches.length + ")";
        $("evidence-archive-list").innerHTML = archMatches.map((pub) => {
          const p = projects.get(pub.project_id);
          const st = pubStatusMeta(pub);
          return '<article class="compare-card">' +
            '<div class="compare-card-top"><div>' +
            '<button type="button" class="compare-project-btn" data-jump-atlas="' + esc(p.id) + '">' + highlightAgHtml(pub.title, parsed) + "</button>" +
            '<div class="meta">' + esc(p.name + " · " + (pub.year || "n.d.") + (pub.venue ? " · " + pub.venue : "")) + "</div></div>" +
            '<span class="pub-type-badge ' + pubTypeBadgeClass(pub.doc_type) + '">' + esc(pub.doc_type) + "</span></div>" +
            '<div class="method-strip">' +
            '<span class="pub-status-badge ' + st.cls + '" style="margin-left:0">' + esc(st.label) + "</span>" +
            (pub.topics || []).slice(0, 4).map((t) => '<span class="method-pill">' + highlightAgHtml(t, parsed) + "</span>").join("") +
            (pub.crops?.length ? '<span class="method-pill">Crops: ' + highlightAgHtml(pub.crops.join(", "), parsed) + "</span>" : "") +
            "</div>" +
            (pub.authors?.length ? '<div class="meta"><strong>Authors:</strong> ' + highlightAgHtml(pub.authors.join("; "), parsed) + "</div>" : "") +
            (pub.outcome ? '<div class="meta"><strong>Outcome measured:</strong> ' + highlightAgHtml(pub.outcome, parsed) + "</div>" : "") +
            (pub.finding
              ? '<p class="finding-prose">' + highlightAgHtml(pub.finding, parsed) + "</p>"
              : '<p class="meta" style="font-style:italic">Catalog record indexed — full-text finding pending verification.</p>') +
            '<div class="evidence-foot">' +
            (pub.url ? '<a href="' + safeUrl(pub.url) + '" target="_blank" rel="noopener">' + (pub.doi ? "Open DOI" : "Source") + " ↗</a>" : '<span class="meta">No URL indexed yet</span>') +
            (pub.doi ? '<span class="doi-tag">doi:' + esc(pub.doi) + "</span>" : "") +
            '<div class="foot-right">' +
            '<button type="button" class="pin-mini-btn" data-jump-atlas="' + esc(p.id) + '">Trial dossier</button>' +
            (pub.status !== "pending"
              ? '<button type="button" class="copy-btn" data-copy-pub-apa="' + esc(pub.id) + '">Copy APA</button>' +
                '<button type="button" class="copy-btn" data-copy-pub-bib="' + esc(pub.id) + '">Copy BibTeX</button>'
              : "") +
            "</div></div></article>";
        }).join("");
        archSec.hidden = false;
      } else {
        archSec.hidden = true;
      }
    }

    renderEvidenceOverview(items);
    renderEffectStrip(items);

    const sorted = [...items].sort((a, b) => (b.estimate != null) - (a.estimate != null) || (b.year || 0) - (a.year || 0));
    $("compare-list").innerHTML = sorted.map((e) => {
      const p = projects.get(e.project_id);
      const s = sources.get(e.source_id);
      const est = formatEstimate(e);
      const neg = e.estimate != null && e.estimate < 0;
      const pinned = pinnedCompare.includes(p.id);
      const dTone = domainTone(e.outcome_domain);
      const isCohort = category(p) === "cohort";
      const cardTone = dTone === "warm" ? " tone-warm"
        : (dTone === "indigo" || isCohort) ? " tone-indigo"
        : /biology|biodiversity|food/i.test(e.outcome_domain || "") ? " tone-teal" : "";
      let pullMetricHtml = "";
      if (e.estimate != null) {
        const u = e.unit || "";
        const valTxt = u === "%"
          ? (e.estimate > 0 ? "+" : "") + e.estimate + "%"
          : u === "HR"
            ? "HR " + e.estimate
            : e.estimate + (u ? " " + u : "");
        const ciTxt = e.ci95_low != null && e.ci95_high != null ? "95% CI " + e.ci95_low + "–" + e.ci95_high : "";
        const metaParts = [ciTxt, e.measure || e.outcome, e.year].filter(Boolean);
        const metricTone = neg ? " neg" : (dTone === "indigo" || isCohort) ? " indigo" : /biology|biodiversity|food/i.test(e.outcome_domain || "") ? " teal" : "";
        pullMetricHtml = '<div class="finding-metric-hero' + metricTone + '">' +
          '<strong class="finding-metric-val">' + esc(valTxt) + "</strong>" +
          '<span class="finding-metric-meta">' + esc(metaParts.join(" · ")) + "</span></div>";
      }
      return '<article class="compare-card' + cardTone + '">' +
        '<div class="compare-card-top"><div>' +
        '<button type="button" class="compare-project-btn" data-jump-atlas="' + esc(p.id) + '">' + highlightAgHtml(p.name, parsed) + "</button>" +
        '<div class="meta">' + esc(p.design + " · " + p.country + (e.year ? " · " + e.year : "")) + "</div></div>" +
        '<span class="domain-pill ' + dTone + '">' + esc(e.outcome_domain) + "</span></div>" +
        pullMetricHtml +
        methodPillsHtml(e) +
        "<dl><dt>Exposure</dt><dd>" + highlightAgHtml(e.exposure, parsed) + "</dd>" +
        "<dt>Comparator</dt><dd>" + highlightAgHtml(e.comparator, parsed) + "</dd>" +
        "<dt>Outcome</dt><dd>" + highlightAgHtml(e.outcome, parsed) + "</dd>" +
        '</dl><p class="finding-prose">' + highlightAgHtml(e.finding, parsed) + "</p>" +
        '<p class="limits"><strong>Limits.</strong> ' + highlightAgHtml(e.limitation, parsed) + "</p>" +
        '<div class="evidence-foot">' +
        sourceLink(e.source_id, "Study source" + (e.year ? " · " + e.year : "")) +
        (s?.doi ? '<span class="doi-tag">doi:' + esc(s.doi) + "</span>" : "") +
        '<div class="foot-right">' +
        '<button type="button" class="pin-mini-btn' + (pinned ? " pinned" : "") + '" data-pin-compare="' + esc(p.id) + '">' + (pinned ? "Pinned ✓" : "+ Compare") + "</button>" +
        '<button type="button" class="copy-btn" data-copy-apa="' + esc(e.id) + '">Copy APA</button>' +
        '<button type="button" class="copy-btn" data-copy-bib="' + esc(e.id) + '">Copy BibTeX</button>' +
        "</div></div></article>";
    }).join("") || (archMatches.length
      ? '<p class="empty">No structured quantitative evidence cards match "' + esc(rawQ) + '" yet — see the ' + countLabel(archMatches.length, "matching archived trial paper") + " above.</p>"
      : '<p class="empty">No findings or archived publications match the current filters.</p>');

    renderEvidenceFlow(items, archMatches);
    renderEvidenceTrends();
    renderMatrix();
  }

  // =========================================================
  // BIPARTITE PRACTICE -> OUTCOME FLOW + SYNCHRONIZED READER
  // =========================================================
  const evFlowState = { selected: null }; // { kind: "practice"|"outcome"|"edge", practice?, outcome? }

  function mapPracticeBuckets(text, project) {
    const out = new Set();
    const t = fold(text || "");
    const pList = project?.practices || [];
    if (project && category(project) !== "field") {
      out.add("Organic diet & cohorts");
      return [...out];
    }
    if (pList.includes("Crop rotation") || /rotat|diversif/.test(t)) out.add("Crop rotation");
    if (pList.includes("Cover cropping") || /cover crop|vetch|clover|legume|green manure/.test(t)) out.add("Cover crops & legumes");
    if (pList.includes("Manure management") || /manure|compost|slurry/.test(t)) out.add("Manure & compost");
    if (/till|no-till|notill|roller|crimper|plow/.test(t)) out.add("Reduced tillage");
    if (!out.size) out.add("Organic grain systems");
    return [...out];
  }

  function mapOutcomeBucket(domain, text, project) {
    const d = fold(domain || "");
    const t = fold(text || "");
    if (/human health|biomarker/.test(d) || (project && category(project) !== "field") || /cancer|urine|urinary|metabolic|dietary/.test(t)) return "Human health";
    if (/food composition/.test(d) || /nutrient density|grain quality|protein|amino acid|vitamin|ergothioneine/.test(t)) return "Grain & food quality";
    if (/soil biology|biodiversity/.test(d) || /microb|mycorrhiz|amf|vam|biota|earthworm|nematode|arthropod|fungi/.test(t)) return "Soil biology & AMF";
    if (/soil carbon/.test(d) || /carbon|organic matter|\bsoc\b|\bsom\b|soil health/.test(t)) return "Soil carbon & SOM";
    if (/crop yield/.test(d) || /yield|productivity|drought/.test(t)) return "Crop yield";
    if (/nutrient/.test(d) || /nitrogen|nitrate|leach|phosphorus|water|infiltrat|compaction/.test(t)) return "Nutrients & water";
    if (/pest|weed/.test(d) || /weed|seedbank|pest|herbicide|pesticide/.test(t)) return "Weeds & pests";
    if (/economic/.test(d) || /profit|cost|energy|labor|emission|footprint|climate/.test(t)) return "Economics & energy";
    return "Soil carbon & SOM";
  }

  function renderEvidenceFlow(structuredItems, archiveItems) {
    const svgWrap = $("ev-flow-svg");
    const readerEl = $("ev-flow-reader");
    const resetBtn = $("ev-flow-reset");
    if (!svgWrap || !readerEl) return;

    // Build unified flow items (always show full visible archive context when search is empty)
    const rawQ = ($("evidence-search")?.value || "").trim();
    const visiblePids = new Set(visible.map((r) => r.project.id));
    const domainFilter = $("outcome").value;
    const archPool = rawQ
      ? archiveItems
      : (atlas.publications || []).filter((pub) => {
          if (pub.status === "pending" || !visiblePids.has(pub.project_id)) return false;
          if (domainFilter && !(pub.topics || []).map(bridgeTopic).includes(domainFilter)) return false;
          return true;
        });

    const recordsList = [];
    for (const ev of structuredItems) {
      const p = projects.get(ev.project_id);
      const s = sources.get(ev.source_id);
      const text = [ev.exposure, ev.comparator, ev.outcome, ev.finding, ...(p?.practices || [])].join(" ");
      recordsList.push({
        isArchive: false,
        id: ev.id,
        project: p,
        year: ev.year,
        title: ev.outcome,
        subtitle: p.name + (ev.year ? " · " + ev.year : ""),
        prose: ev.finding,
        badge: formatEstimate(ev) || ev.outcome_domain,
        url: s?.url || "",
        practices: mapPracticeBuckets(text, p),
        outcome: mapOutcomeBucket(ev.outcome_domain, text, p),
      });
    }
    for (const pub of archPool) {
      if (pub.evidence_id) continue; // avoid double counting structured findings
      const p = projects.get(pub.project_id);
      const text = [pub.title, pub.outcome, pub.finding, ...(pub.topics || [])].join(" ");
      recordsList.push({
        isArchive: true,
        id: pub.id,
        project: p,
        year: pub.year,
        title: pub.title,
        subtitle: p.name + (pub.year ? " · " + pub.year : "") + (pub.venue ? " · " + trimText(pub.venue, 32) : ""),
        prose: pub.finding || (pub.outcome ? "Measured: " + pub.outcome : "Indexed trial archive record."),
        badge: pub.doc_type,
        url: pub.url || "",
        practices: mapPracticeBuckets(text, p),
        outcome: mapOutcomeBucket((pub.topics || [])[0] || "", text, p),
      });
    }

    if (!recordsList.length) {
      svgWrap.innerHTML = '<p class="empty" style="width:100%">No practice-to-outcome links match the current filters.</p>';
      readerEl.innerHTML = '<p class="meta">Adjust search or filters to inspect practice → outcome evidence.</p>';
      if (resetBtn) resetBtn.hidden = true;
      return;
    }

    const pCounts = new Map(), oCounts = new Map(), edgeMap = new Map();
    for (const rec of recordsList) {
      oCounts.set(rec.outcome, (oCounts.get(rec.outcome) || 0) + 1);
      for (const pr of rec.practices) {
        pCounts.set(pr, (pCounts.get(pr) || 0) + 1);
        const key = pr + "||" + rec.outcome;
        if (!edgeMap.has(key)) edgeMap.set(key, { practice: pr, outcome: rec.outcome, structured: 0, archive: 0, records: [] });
        const e = edgeMap.get(key);
        if (rec.isArchive) e.archive++;
        else e.structured++;
        e.records.push(rec);
      }
    }

    const leftNodes = [...pCounts.entries()].sort((a, b) => b[1] - a[1]);
    const rightNodes = [...oCounts.entries()].sort((a, b) => b[1] - a[1]);
    const edges = [...edgeMap.values()].sort((a, b) => (b.structured + b.archive) - (a.structured + a.archive));

    // Clear stale selection if no longer present
    const sel = evFlowState.selected;
    if (sel) {
      const valid =
        (sel.kind === "practice" && pCounts.has(sel.practice)) ||
        (sel.kind === "outcome" && oCounts.has(sel.outcome)) ||
        (sel.kind === "edge" && edgeMap.has(sel.practice + "||" + sel.outcome));
      if (!valid) evFlowState.selected = null;
    }
    const activeSel = evFlowState.selected;
    if (resetBtn) resetBtn.hidden = !activeSel;

    // SVG layout coordinates
    const W = 648, padT = 18, padB = 18;
    const nodeH = 30, nodeGap = 11;
    const leftCount = leftNodes.length, rightCount = rightNodes.length;
    const H = Math.max(300, padT + padB + Math.max(leftCount, rightCount) * (nodeH + nodeGap));
    const leftX = 10, leftW = 192, rightW = 178, rightX = W - rightW - 10;

    const placeCol = (list, x, w) => {
      const totalH = list.length * nodeH + Math.max(0, list.length - 1) * nodeGap;
      const startY = (H - totalH) / 2;
      const map = new Map();
      list.forEach(([name, count], idx) => {
        const y = startY + idx * (nodeH + nodeGap);
        map.set(name, { name, count, x, y, w, h: nodeH, cy: y + nodeH / 2 });
      });
      return map;
    };
    const leftMap = placeCol(leftNodes, leftX, leftW);
    const rightMap = placeCol(rightNodes, rightX, rightW);
    const maxEdge = Math.max(1, ...edges.map((e) => e.structured + e.archive));

    const isEdgeHighlighted = (e) => {
      if (!activeSel) return true;
      if (activeSel.kind === "practice") return e.practice === activeSel.practice;
      if (activeSel.kind === "outcome") return e.outcome === activeSel.outcome;
      return e.practice === activeSel.practice && e.outcome === activeSel.outcome;
    };

    const x1 = leftX + leftW, x2 = rightX, mx = (x1 + x2) / 2;
    const ribbonsSvg = edges.map((e) => {
      const a = leftMap.get(e.practice), b = rightMap.get(e.outcome);
      if (!a || !b) return "";
      const tot = e.structured + e.archive;
      const sw = Math.max(1.8, Math.min(13, 1.8 + (tot / maxEdge) * 11));
      const hi = isEdgeHighlighted(e);
      const color = e.structured > 0 ? "#2563eb" : "#d97706";
      const opacity = activeSel ? (hi ? 0.78 : 0.08) : (e.structured > 0 ? 0.34 : 0.24);
      const d = `M ${x1} ${a.cy.toFixed(1)} C ${mx.toFixed(1)} ${a.cy.toFixed(1)}, ${mx.toFixed(1)} ${b.cy.toFixed(1)}, ${x2} ${b.cy.toFixed(1)}`;
      return '<path class="flow-ribbon" d="' + d + '" stroke="' + color + '" stroke-width="' + sw.toFixed(1) +
        '" stroke-opacity="' + opacity + '" data-flow-edge="' + esc(e.practice + "||" + e.outcome) + '">' +
        "<title>" + esc(e.practice + " → " + e.outcome + ": " + countLabel(tot, "record") + " (" + e.structured + " structured, " + e.archive + " archived)") + "</title></path>";
    }).join("");

    const drawNode = (node, side) => {
      const isSelected = activeSel && (
        (side === "left" && activeSel.kind === "practice" && activeSel.practice === node.name) ||
        (side === "right" && activeSel.kind === "outcome" && activeSel.outcome === node.name) ||
        (activeSel.kind === "edge" && (activeSel.practice === node.name || activeSel.outcome === node.name))
      );
      const fill = isSelected ? "#1d4ed8" : "#f8fafc";
      const stroke = isSelected ? "#1d4ed8" : "#cbd5e1";
      const txtFill = isSelected ? "#ffffff" : "#0f172a";
      const countFill = isSelected ? "#dbeafe" : "#64748b";
      const attr = side === "left" ? 'data-flow-practice="' + esc(node.name) + '"' : 'data-flow-outcome="' + esc(node.name) + '"';
      return '<g class="flow-node" ' + attr + ' tabindex="0" role="button" aria-label="' + esc(node.name + ", " + node.count + " records") + '">' +
        '<rect x="' + node.x + '" y="' + node.y.toFixed(1) + '" width="' + node.w + '" height="' + node.h + '" rx="6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.2"/>' +
        '<text x="' + (node.x + 10) + '" y="' + (node.cy + 4).toFixed(1) + '" font-size="11.3" font-weight="600" fill="' + txtFill + '">' + esc(trimText(node.name, 26)) + "</text>" +
        '<text x="' + (node.x + node.w - 9) + '" y="' + (node.cy + 4).toFixed(1) + '" font-size="10.5" font-weight="700" text-anchor="end" fill="' + countFill + '">' + node.count + "</text></g>";
    };

    svgWrap.innerHTML =
      '<svg viewBox="0 0 ' + W + " " + H + '" aria-label="Practice to outcome bipartite flow">' +
      '<text x="' + (leftX + 2) + '" y="12" font-size="9.5" font-weight="700" fill="#64748b" letter-spacing="0.06em">MANAGEMENT PRACTICE</text>' +
      '<text x="' + (rightX + rightW - 2) + '" y="12" font-size="9.5" font-weight="700" text-anchor="end" fill="#64748b" letter-spacing="0.06em">MEASURED OUTCOME</text>' +
      ribbonsSvg +
      [...leftMap.values()].map((n) => drawNode(n, "left")).join("") +
      [...rightMap.values()].map((n) => drawNode(n, "right")).join("") +
      "</svg>";

    // Bind clicks on SVG nodes & ribbons
    svgWrap.querySelectorAll("[data-flow-practice]").forEach((el) => {
      const activate = () => {
        const name = el.dataset.flowPractice;
        evFlowState.selected = (evFlowState.selected?.kind === "practice" && evFlowState.selected.practice === name)
          ? null : { kind: "practice", practice: name };
        renderEvidenceFlow(structuredItems, archiveItems);
      };
      el.addEventListener("click", activate);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
    });
    svgWrap.querySelectorAll("[data-flow-outcome]").forEach((el) => {
      const activate = () => {
        const name = el.dataset.flowOutcome;
        evFlowState.selected = (evFlowState.selected?.kind === "outcome" && evFlowState.selected.outcome === name)
          ? null : { kind: "outcome", outcome: name };
        renderEvidenceFlow(structuredItems, archiveItems);
      };
      el.addEventListener("click", activate);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
    });
    svgWrap.querySelectorAll("[data-flow-edge]").forEach((el) => {
      el.addEventListener("click", () => {
        const [practice, outcome] = el.dataset.flowEdge.split("||");
        evFlowState.selected = (evFlowState.selected?.kind === "edge" && evFlowState.selected.practice === practice && evFlowState.selected.outcome === outcome)
          ? null : { kind: "edge", practice, outcome };
        renderEvidenceFlow(structuredItems, archiveItems);
      });
    });

    // Synchronized right-hand evidence reader
    let matched = [];
    let readerTitle = "All practice → outcome links";
    let readerSub = countLabel(recordsList.length, "indexed record") + " across " + leftNodes.length + " practices & " + rightNodes.length + " outcome domains · Click any node or ribbon to focus";
    if (!activeSel) {
      matched = [...recordsList].sort((a, b) => Number(a.isArchive) - Number(b.isArchive) || (b.year || 0) - (a.year || 0));
    } else if (activeSel.kind === "practice") {
      matched = recordsList.filter((r) => r.practices.includes(activeSel.practice));
      readerTitle = activeSel.practice;
      readerSub = countLabel(matched.length, "matching record") + " across " + unique(matched.map((m) => m.outcome)).length + " outcome domains";
    } else if (activeSel.kind === "outcome") {
      matched = recordsList.filter((r) => r.outcome === activeSel.outcome);
      readerTitle = activeSel.outcome;
      readerSub = countLabel(matched.length, "matching record") + " linked from management practices";
    } else {
      matched = edgeMap.get(activeSel.practice + "||" + activeSel.outcome)?.records || [];
      readerTitle = activeSel.practice + " → " + activeSel.outcome;
      readerSub = countLabel(matched.length, "matching record");
    }
    matched.sort((a, b) => Number(a.isArchive) - Number(b.isArchive) || (b.year || 0) - (a.year || 0));

    readerEl.innerHTML =
      '<div class="flow-reader-head"><strong>' + esc(readerTitle) + "</strong><span>" + esc(readerSub) + "</span></div>" +
      matched.slice(0, 16).map((rec) =>
        '<article class="flow-card">' +
        '<div class="flow-card-top"><span class="pub-status-badge ' + (rec.isArchive ? "pending" : "verified") + '" style="margin-left:0">' +
        (rec.isArchive ? "Archive paper" : "Structured finding") + "</span>" +
        '<span class="meta" style="font-family:var(--mono)">' + esc(rec.year || "—") + "</span></div>" +
        '<div class="flow-card-title">' + esc(trimText(rec.title, 110)) + "</div>" +
        '<div class="meta">' + esc(rec.subtitle) + "</div>" +
        '<p class="flow-card-prose">' + esc(trimText(rec.prose, 170)) + "</p>" +
        '<div class="flow-card-foot">' +
        '<button type="button" class="trial-jump-chip" data-jump-atlas="' + esc(rec.project.id) + '">Open trial</button>' +
        (rec.url ? '<a href="' + safeUrl(rec.url) + '" target="_blank" rel="noopener">Source ↗</a>' : "") +
        "</div></article>"
      ).join("") +
      (matched.length > 16 ? '<p class="meta" style="text-align:center">Showing 16 of ' + matched.length + " matching records — use the Evidence search bar above to explore all.</p>" : "");
  }

  // =========================================================
  // THEME x YEAR HEATMAP + TRACK TERMS OVER TIME (EVIDENCE)
  // =========================================================
  const TERM_COLORS = ["#1d4ed8", "#0f766e", "#d94e28", "#5b5bd6", "#b45309"];
  const evTrendsState = {
    mode: "cumulative", // "cumulative" | "annual"
    terms: ["Soil carbon", "Microbes", "Tillage"],
  };

  function getDatedCorpusRecords() {
    const out = [];
    for (const ev of atlas.evidence) {
      if (!ev.year) continue;
      const p = projects.get(ev.project_id);
      out.push({
        year: ev.year,
        themes: [ev.outcome_domain],
        haystack: fold([p?.name, ev.outcome_domain, ev.exposure, ev.outcome, ev.finding, ...(p?.topics || []), ...(p?.practices || [])].join(" ")),
      });
    }
    for (const pub of (atlas.publications || [])) {
      if (pub.status === "pending" || !pub.year || pub.evidence_id) continue;
      out.push({
        year: pub.year,
        themes: pub.topics?.length ? pub.topics : ["Farming systems overview"],
        haystack: fold([pub.title, pub.outcome, pub.finding, ...(pub.topics || []), ...(pub.crops || [])].join(" ")),
      });
    }
    return out;
  }

  function renderEvidenceTrends() {
    renderEvidenceHeatmap();
    renderEvidenceTermTracker();
  }

  function renderEvidenceHeatmap() {
    const wrap = $("ev-heatmap");
    if (!wrap) return;
    const corpus = getDatedCorpusRecords();
    if (!corpus.length) { wrap.innerHTML = ""; return; }

    const startYr = 1983, endYr = reviewedYear;
    const years = [];
    for (let y = startYr; y <= endYr; y++) years.push(y);

    const themeBuckets = [
      { label: "Soil health & SOC", query: "soil carbon", test: (r) => /soil carbon|soil health|carbon cycling|organic matter/.test(r.haystack) },
      { label: "Soil biology & AMF", query: "microbes", test: (r) => /microb|mycorrhiz|amf|vam|soil biology|soil biota|earthworm|nematode|biodiversity/.test(r.haystack) },
      { label: "Nitrogen & water", query: "nitrogen", test: (r) => /nitrogen|nitrate|leach|water|infiltrat|compaction|nutrient/.test(r.haystack) },
      { label: "Tillage & no-till", query: "tillage", test: (r) => /tillage|no-till|notill|roller|crimper/.test(r.haystack) },
      { label: "Crop yield & drought", query: "drought", test: (r) => /yield|productivity|drought/.test(r.haystack) },
      { label: "Weeds & ecology", query: "weeds", test: (r) => /weed|seedbank|pest/.test(r.haystack) },
      { label: "Grain & human health", query: "pesticide", test: (r) => /grain quality|nutrient density|food composition|human health|pesticide|vitamin|protein/.test(r.haystack) },
      { label: "Economics & emissions", query: "profitability", test: (r) => /economic|profit|cost|energy|emission|footprint|climate/.test(r.haystack) },
    ];

    const gridRows = themeBuckets.map((tb) => {
      const byYr = new Map();
      let total = 0;
      for (const rec of corpus) {
        if (rec.year < startYr || rec.year > endYr) continue;
        if (tb.test(rec)) {
          byYr.set(rec.year, (byYr.get(rec.year) || 0) + 1);
          total++;
        }
      }
      return { ...tb, byYr, total };
    });
    const maxTotal = Math.max(1, ...gridRows.map((r) => r.total));
    const axisTicks = [1985, 1990, 2000, 2010, 2020, endYr];
    const activeQ = fold(($("evidence-search")?.value || "").trim());

    wrap.innerHTML =
      '<div class="hm-table">' +
      '<div class="hm-axis-row"><span class="meta" style="font-size:.69rem">Theme</span>' +
      '<div class="hm-axis-years">' + axisTicks.map((y) => '<span style="left:' + (((y - startYr) / (endYr - startYr)) * 100).toFixed(1) + '%">' + y + "</span>").join("") + "</div>" +
      '<span class="meta" style="font-size:.69rem;text-align:right">Total</span></div>' +
      gridRows.map((row) => {
        const cellsHtml = years.map((yr) => {
          const c = row.byYr.get(yr) || 0;
          const lvl = c === 0 ? "" : c === 1 ? " has l1" : c === 2 ? " has l2" : c === 3 ? " has l3" : " has l4";
          const tip = yr + " · " + row.label + ": " + countLabel(c, "indexed study");
          return '<button type="button" class="hm-cell' + lvl + '" data-hm-query="' + esc(c ? row.query + " " + yr : row.query) + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></button>';
        }).join("");
        const pct = Math.max(4, Math.round((row.total / maxTotal) * 100));
        return '<div class="hm-row">' +
          '<button type="button" class="hm-row-label" data-hm-query="' + esc(row.query) + '" aria-pressed="' + String(activeQ === fold(row.query)) + '">' + esc(row.label) + "</button>" +
          '<div class="hm-cells" style="grid-template-columns:repeat(' + years.length + ',minmax(0,1fr))">' + cellsHtml + "</div>" +
          '<div class="hm-total"><span class="hm-total-track"><span class="hm-total-bar" style="width:' + pct + '%"></span></span><span class="hm-total-num">' + row.total + "</span></div></div>";
      }).join("") + "</div>";

    wrap.querySelectorAll("[data-hm-query]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const q = btn.dataset.hmQuery || "";
        const cur = fold(($("evidence-search")?.value || "").trim());
        const nextQ = cur === fold(q) ? "" : q;
        $("evidence-search").value = nextQ;
        renderEvidenceView();
        syncURL();
        if (nextQ && btn.classList.contains("hm-cell")) {
          $("evidence-search")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      })
    );
  }

  function renderEvidenceTermTracker() {
    const chipsEl = $("ev-term-chips");
    const chartEl = $("ev-term-chart");
    if (!chipsEl || !chartEl) return;

    const corpus = getDatedCorpusRecords();
    const startYr = 1983, endYr = reviewedYear;
    const years = [];
    for (let y = startYr; y <= endYr; y++) years.push(y);

    const series = evTrendsState.terms.map((term, idx) => {
      const parsed = expandAgQuery(term);
      const color = TERM_COLORS[idx % TERM_COLORS.length];
      let cum = 0;
      const pts = years.map((yr) => {
        const ann = corpus.filter((r) => r.year === yr && matchesAgQuery(r.haystack, parsed)).length;
        cum += ann;
        return { year: yr, annual: ann, cumulative: cum };
      });
      return { term, color, pts, total: cum };
    });

    chipsEl.innerHTML = series.map((s) =>
      '<span class="term-chip"><i style="background:' + s.color + '"></i>' + esc(s.term) +
      ' <span class="meta" style="font-family:var(--mono);font-size:.7rem">' + s.total + "</span>" +
      (series.length > 1 ? '<button type="button" data-ev-term-rm="' + esc(s.term) + '" aria-label="Remove ' + esc(s.term) + '">×</button>' : "") +
      "</span>"
    ).join("");

    chipsEl.querySelectorAll("[data-ev-term-rm]").forEach((btn) =>
      btn.addEventListener("click", () => {
        evTrendsState.terms = evTrendsState.terms.filter((t) => t !== btn.dataset.evTermRm);
        renderEvidenceTermTracker();
      })
    );

    const mode = evTrendsState.mode;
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
      const pathD = s.pts.map((p, i) => (i === 0 ? "M" : "L") + toX(p.year).toFixed(1) + "," + toY(p[mode]).toFixed(1)).join(" ");
      const last = s.pts[s.pts.length - 1];
      return '<path d="' + pathD + '" fill="none" stroke="' + s.color + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>' +
        '<circle cx="' + toX(last.year).toFixed(1) + '" cy="' + toY(last[mode]).toFixed(1) + '" r="3.4" fill="' + s.color + '"/>' +
        '<text x="' + (toX(last.year) + 6).toFixed(1) + '" y="' + (toY(last[mode]) + 3.5).toFixed(1) + '" font-size="9.5" font-weight="700" fill="' + s.color + '" font-family="ui-monospace,monospace">' + last[mode] + "</text>";
    }).join("");

    chartEl.innerHTML =
      '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Tracked research terms from 1983 to ' + endYr + '">' +
      gridSvg + linesSvg + "</svg>";
  }

  function renderMatrix() {
    const axis = $("axis").value;
    const cols = unique(visible.map((r) => r.project[axis]));
    const rows = unique(visible.filter((r) => r.project[axis]).flatMap((r) => r.project.practices));
    $("matrix").innerHTML = rows.length
      ? '<thead><tr><th scope="col">Practice</th>' + cols.map((c) => '<th scope="col">' + esc(c) + "</th>").join("") + "</tr></thead><tbody>" +
        rows.map((practice) => '<tr><th scope="row">' + esc(practice) + "</th>" + cols.map((col) => {
          const count = new Set(
            visible.filter((r) => r.project[axis] === col && r.project.practices.includes(practice)).map((r) => r.researcher_id)
          ).size;
          if (!count) return '<td class="zero" title="Research gap in current index"><span class="gap-zero-dot" aria-label="0"></span></td>';
          const size = Math.min(38, 24 + count * 3.5);
          const lvl = count >= 3 ? " lvl3" : count === 2 ? " lvl2" : "";
          return '<td><button type="button" class="gap-bubble' + lvl + '" style="width:' + size + "px;height:" + size + 'px" data-practice="' + esc(practice) + '" data-context="' + esc(col) +
            '" aria-label="' + esc(practice + ", " + col + ", " + countLabel(count, "researcher")) + '">' + count + "</button></td>";
        }).join("") + "</tr>").join("") + "</tbody>"
      : "<caption>No matching trials have both a recorded practice and this context.</caption>";
  }

  // =========================================================
  // VIEW 3: TRIALS TIMELINE (BOX-SHAPED) & PROTOCOL COMPARATOR
  // =========================================================
  function renderComparator() {
    const selectedProjects = pinnedCompare.map((id) => projects.get(id)).filter(Boolean);
    $("share-compare").disabled = !selectedProjects.length;
    if (!selectedProjects.length) {
      $("comparator-body").innerHTML = '<div class="comparator-empty">No trials pinned yet. Click <strong>+ Compare</strong> on any trial in the Atlas or Timeline, or choose a preset above.</div>';
      return;
    }

    const evsFor = (p) => atlas.evidence
      .filter((ev) => ev.project_id === p.id)
      .sort((a, b) => (b.year || 0) - (a.year || 0));

    const rowsDef = [
      ["Location", (p) => esc([p.city, p.region && !p.city.includes(p.region) ? p.region : null, p.country].filter(Boolean).join(", "))],
      ["Design & period", (p) => esc(p.design + " · " + p.period + (trialAge(p) ? " (" + trialAge(p) + " yrs)" : ""))],
      ["Climate zone", (p) => esc(p.climate_zone || "Not applicable")],
      ["Soil context", (p) => esc([p.soil, p.soil_group && p.soil !== p.soil_group ? "(" + p.soil_group + ")" : null].filter(Boolean).join(" ") || "Not documented")],
      ["Nutrient source", (p) => esc(p.nutrient_source || "Not applicable")],
      ["Control arm", (p) => esc(p.control_arm || "Not documented")],
      ["Sampling depth & ESM", (p) => {
        const items = evsFor(p).map((e) => {
          const bits = [];
          if (e.sampling_depth_cm) bits.push(e.sampling_depth_cm);
          if (e.esm_standardized === true) bits.push("ESM standardized");
          else if (e.esm_standardized === false) bits.push("Fixed depth");
          return bits.length ? (e.year ? e.year + ": " : "") + bits.join(" · ") : null;
        }).filter(Boolean);
        return items.length ? items.map((s) => "<div>" + esc(s) + "</div>").join("") : "—";
      }],
      ["Transition status", (p) => {
        const statuses = unique(evsFor(p).map((e) => e.transition_status));
        return esc(statuses.join("; ") || "—");
      }],
      ["Practices", (p) => esc(p.practices.length ? p.practices.join(", ") : "—")],
      ["Crops", (p) => esc(p.crops.length ? p.crops.join(", ") : "—")],
      ["Indexed findings", (p) => {
        const evs = evsFor(p);
        if (!evs.length) return "—";
        return evs.map((e) => {
          const est = formatEstimate(e);
          return '<div class="comp-ev-block">' +
            '<strong>' + esc((e.year ? e.year + " · " : "") + e.outcome_domain) + "</strong>" +
            (est ? ' <span class="estimate-badge' + (e.estimate < 0 ? " neg" : "") + '" style="font-size:.73rem;padding:1px 6px">' + esc(est) + "</span>" : "") +
            '<div style="margin-top:3px">' + esc(e.finding) + "</div></div>";
        }).join("");
      }],
      ["Key limitations", (p) => {
        const evs = evsFor(p);
        if (!evs.length) return "—";
        return evs.map((e) => '<div class="comp-ev-block">' + (evs.length > 1 && e.year ? "<strong>" + esc(e.year) + ":</strong> " : "") + esc(e.limitation) + "</div>").join("");
      }],
      ["Credited team", (p) => esc(records.filter((r) => r.project.id === p.id).map((r) => r.name + " (" + r.institution + ")").join("; "))],
    ];

    $("comparator-body").innerHTML = '<div class="comparator-scroll"><table class="comp-table"><thead><tr><th>Dimension</th>' +
      selectedProjects.map((p) =>
        '<th><div class="comp-head-cell"><div><button type="button" class="comp-head-title" data-jump-atlas="' + esc(p.id) + '">' + esc(p.name) + "</button>" +
        (p.page_url ? '<div><a class="trial-page-mini-link" href="' + esc(p.page_url) + '">Full trial page ↗</a></div>' : "") + "</div>" +
        '<button type="button" class="icon-close" data-pin-compare="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">×</button></div></th>'
      ).join("") +
      "</tr></thead><tbody>" +
      rowsDef.map(([label, fn]) =>
        "<tr><th>" + esc(label) + "</th>" + selectedProjects.map((p) => "<td>" + fn(p) + "</td>").join("") + "</tr>"
      ).join("") + "</tbody></table></div>";
  }

  const TRIAL_EXPANSIONS = {
    "rodale-fst": { year: 2008, label: "2008 Split-Plot Reduced-Tillage Expansion (FT vs. RT)" },
  };

  function renderTimeline() {
    const startMin = 1975, endMax = reviewedYear;
    const span = endMax - startMin;
    const toPct = (yr) => Math.max(0, Math.min(100, ((yr - startMin) / span) * 100));
    const ticks = [1980, 1990, 2000, 2010, 2020, endMax];
    const parsedTl = expandAgQuery($("tl-search")?.value || "");

    const sorted = [...atlas.projects]
      .filter((p) => {
        const evs = atlas.evidence.filter((e) => e.project_id === p.id);
        const archPubs = (publicationsByProject.get(p.id) || []).filter((x) => x.status !== "pending");
        const age = trialAge(p) || 0;
        if (timelineCat === "field" && category(p) !== "field") return false;
        if (timelineCat === "diet" && category(p) !== "diet") return false;
        if (timelineCat === "cohort" && category(p) !== "cohort") return false;
        if (timelineCat === "20plus" && age < 20) return false;
        if (timelineCat === "esm" && !evs.some((e) => e.esm_standardized === true)) return false;
        if (timelineCat === "archive" && !archPubs.length) return false;
        if (timelineCat === "page" && !p.page_url) return false;
        if (parsedTl.groups.length) {
          const hay = fold([p.name, p.city, p.country, p.region, p.design, p.soil, p.soil_group, p.climate_zone, ...(p.crops || []), ...(p.practices || [])].join(" "));
          if (!matchesAgQuery(hay, parsedTl)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.start_year || 9999) - (b.start_year || 9999));

    const header = '<div class="tl-axis-row"><span class="meta"><strong>Trial / Study (' + sorted.length + ')</strong></span>' +
      '<div class="tl-axis-labels">' + ticks.map((t) => '<span class="' + (t === endMax ? "now-tick" : "") + '" style="left:' + toPct(t) + '%">' + t + "</span>").join("") + "</div>" +
      '<div class="tl-nums-head"><span>Yrs</span><span>Fnd</span><span>Pubs</span><span>ESM</span></div>' +
      '<span class="meta" style="text-align:right">Compare</span></div>';

    const rows = sorted.map((p) => {
      const sYr = p.start_year || 2010;
      const isOngoing = p.design === "Long-term field trial";
      const evs = atlas.evidence.filter((e) => e.project_id === p.id).sort((a, b) => (a.year || 0) - (b.year || 0));
      const archPubs = (publicationsByProject.get(p.id) || []).filter((x) => x.status !== "pending" && x.year);
      const maxEvYr = Math.max(sYr + 2, ...evs.map((e) => e.year || sYr + 2), ...archPubs.map((x) => x.year || sYr + 2));
      const endYr = isOngoing ? endMax : Math.min(endMax, maxEvYr);
      const left = toPct(sYr), width = Math.max(2, toPct(endYr) - left);
      const age = trialAge(p);
      const hasEsm = evs.some((e) => e.esm_standardized === true);
      const color = categoryColor(p);
      const pinned = pinnedCompare.includes(p.id);
      const grids = ticks.map((t) => '<div class="tl-gridline' + (t === endMax ? " now-line" : "") + '" style="left:' + toPct(t) + '%"></div>').join("");

      // Phase-segmented bar for ongoing long-term field trials: Transition (yrs 1-5) -> Mature -> Documented protocol expansion
      let barInner = "";
      let barTitle = p.period;
      if (isOngoing && endYr > sYr) {
        const dur = endYr - sYr;
        const transEnd = Math.min(endYr, sYr + 5);
        const transW = ((transEnd - sYr) / dur) * 100;
        const exp = TRIAL_EXPANSIONS[p.id];
        if (exp && exp.year > transEnd && exp.year < endYr) {
          const matW = ((exp.year - transEnd) / dur) * 100;
          const expW = ((endYr - exp.year) / dur) * 100;
          barInner =
            '<span class="tl-bar-seg transition" style="left:0;width:' + transW.toFixed(2) + '%"></span>' +
            '<span class="tl-bar-seg mature" style="left:' + transW.toFixed(2) + "%;width:" + matW.toFixed(2) + '%"></span>' +
            '<span class="tl-bar-seg expanded" style="left:' + (transW + matW).toFixed(2) + "%;width:" + expW.toFixed(2) + '%"></span>';
          barTitle = p.period + " · Transition (" + sYr + "–" + transEnd + ") · Mature (" + transEnd + "–" + exp.year + ") · " + exp.label;
        } else {
          const matW = Math.max(0, 100 - transW);
          barInner =
            '<span class="tl-bar-seg transition" style="left:0;width:' + transW.toFixed(2) + '%"></span>' +
            (matW > 0 ? '<span class="tl-bar-seg mature" style="left:' + transW.toFixed(2) + "%;width:" + matW.toFixed(2) + '%"></span>' : "");
          barTitle = p.period + " · Transition (" + sYr + "–" + transEnd + ") · Mature (" + transEnd + "–" + endYr + ")";
        }
      }

      // Subtle vertical amber barcode ticks for each year with cataloged trial archive publications
      const pubsByYear = new Map();
      for (const pub of archPubs) {
        if (!pubsByYear.has(pub.year)) pubsByYear.set(pub.year, []);
        pubsByYear.get(pub.year).push(pub);
      }
      const pubTicks = [...pubsByYear.entries()].map(([yr, list]) => {
        const tip = yr + " · " + countLabel(list.length, "archived publication") + ": " +
          list.slice(0, 3).map((x) => trimText(x.title, 48)).join("; ") + (list.length > 3 ? "…" : "");
        return '<button type="button" class="tl-pub-tick" data-open-net-trial="' + esc(p.id) + '" style="left:' + toPct(yr) + '%" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></button>';
      }).join("");

      const datedEvs = evs.filter((e) => e.year);
      const dots = datedEvs.map((e, idx) => {
        let pct = toPct(e.year);
        if (idx > 0 && Math.abs(e.year - datedEvs[idx - 1].year) <= 1) {
          pct = Math.min(99, pct + 1.1);
        }
        return '<button type="button" class="tl-dot" data-jump-atlas="' + esc(p.id) + '" style="left:' + pct + '%" title="' +
          esc(e.year + " · [" + e.outcome_domain + "] " + e.outcome + " — " + e.finding) +
          '" aria-label="View ' + esc(e.outcome_domain) + " finding from " + esc(e.year) + '"></button>';
      }).join("");

      const totalPubCount = archPubs.length || evs.length;

      return '<div class="tl-row">' +
        '<div><button type="button" class="tl-name-btn" data-jump-atlas="' + esc(p.id) + '"><strong>' + esc(p.name) + "</strong><small>" +
        esc(p.country + " · " + (p.soil_group || p.climate_zone || p.design)) + "</small></button>" +
        (p.page_url ? '<a class="trial-page-mini-link" href="' + esc(p.page_url) + '">Full trial page ↗</a>' : "") + "</div>" +
        '<div class="tl-track">' + grids +
        '<span class="tl-start-tag" style="left:' + left + '%">' + esc(sYr) + "</span>" +
        '<div class="tl-bar' + (isOngoing ? "" : " fixed") + '" style="left:' + left + "%;width:" + width + "%;background:" + (isOngoing ? "#2563eb" : color) + ";color:" + color + '" title="' + esc(barTitle) + '">' + barInner + "</div>" +
        pubTicks + dots + "</div>" +
        '<div class="tl-nums">' +
        '<span title="Years running">' + (age != null ? age + "y" : '<span class="num-zero">—</span>') + "</span>" +
        '<span title="Structured findings">' + evs.length + "</span>" +
        '<span title="Indexed papers">' + totalPubCount + "</span>" +
        '<span title="' + (hasEsm ? "Has ESM-standardized soil carbon finding" : "No ESM soil carbon finding indexed") + '">' + (hasEsm ? '<span class="esm-ok">✓</span>' : '<span class="num-zero">—</span>') + "</span>" +
        "</div>" +
        '<div class="tl-actions"><button type="button" class="pin-mini-btn' + (pinned ? " pinned" : "") + '" data-pin-compare="' + esc(p.id) + '">' +
        (pinned ? "Pinned ✓" : "+ Compare") + "</button></div></div>";
    }).join("");

    $("timeline-chart").innerHTML = header + (rows || '<p class="empty">No trials match this timeline filter.</p>');
  }

  // =========================================================
  // VIEW 4: OBSIDIAN-STYLE LIVE KNOWLEDGE GRAPH & NETWORK
  // =========================================================
  const netState = {
    lens: "knowledge",   // "knowledge" | "institutions" | "teams" | "themes"
    recipe: "full",      // "full" | "core" | "bridges" | "microbes" | "carbon" | "rodale" | "custom"
    dirMode: "people",   // "people" | "institutions"
    scope: "global",     // "global" | "1" | "2" (Obsidian Local Graph depth)
    darkCanvas: false,
    orcidOnly: false,
    groups: { trial: true, paper: true, archive: true, researcher: true, institution: true, tag: true, orphans: true },
    display: { fade: 36, nodeScale: 1.0, linkWidth: 1.0 },
    forces: { center: 30, repel: 108, link: 62, dist: 84 },
    timelapse: { active: false, playing: false, year: 2026, lastTick: 0 },
    selectedId: null,
    pathTargetId: null,
    pathOrder: [],
    pathNodes: null,
    pathEdges: null,
    hoveredId: null,
    dragNode: null,
    tx: 440,
    ty: 320,
    scale: 1,
    camTarget: null,     // { tx, ty, scale } for smooth fly-to animation
    alpha: 0,
    rafId: null,
    nodes: [],
    edges: [],
    nodeById: new Map(),
    neighbors: new Map(),
    slice: null,
    canvasW: 880,
    canvasH: 640,
    canvasBound: false,
  };

  function computeSharedProjectPairs(contribList = atlas.contributions) {
    const pairs = new Map();
    const byProject = new Map();
    for (const c of contribList) {
      if (!byProject.has(c.project_id)) byProject.set(c.project_id, []);
      byProject.get(c.project_id).push(c.researcher_id);
    }
    let pairCount = 0;
    const seenPairs = new Set();
    for (const [pid, ids] of byProject.entries()) {
      const uniqIds = [...new Set(ids)].sort();
      for (let i = 0; i < uniqIds.length; i++) {
        for (let j = i + 1; j < uniqIds.length; j++) {
          const a = uniqIds[i], b = uniqIds[j];
          const key = a + "|" + b;
          if (!seenPairs.has(key)) { seenPairs.add(key); pairCount++; }
          if (!pairs.has(a)) pairs.set(a, new Map());
          if (!pairs.has(b)) pairs.set(b, new Map());
          if (!pairs.get(a).has(b)) pairs.get(a).set(b, new Set());
          if (!pairs.get(b).has(a)) pairs.get(b).set(a, new Set());
          pairs.get(a).get(b).add(pid);
          pairs.get(b).get(a).add(pid);
        }
      }
    }
    return { pairs, pairCount };
  }

  function instKey(name) {
    return "inst:" + slugify(name || "institution");
  }

  function tagKey(name) {
    return "tag:" + slugify(name || "concept");
  }

  function coauthorKey(name) {
    return "co:" + slugify(name || "author");
  }

  function getFilteredNetworkSlice() {
    const rawSearch = ($("network-search").value || "").trim();
    const parsed = expandAgQuery(rawSearch);
    const hasQuery = parsed.groups.length > 0;
    const trialVal = $("net-trial").value;
    const topicVal = $("net-topic").value;
    const eraVal = $("net-era")?.value || "";
    const countryVal = $("net-country").value;
    const bridgesOnly = netState.recipe === "bridges";

    let eraMin = 0, eraMax = 9999;
    if (eraVal && eraVal.includes("-")) {
      const [a, b] = eraVal.split("-").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b)) { eraMin = a; eraMax = b; }
    }
    const inEra = (yr) => !eraVal || (yr != null && yr >= eraMin && yr <= eraMax);

    // Identify cross-trial bridged researchers & their trials dynamically from atlas data
    const bridgedResIds = new Set();
    const bridgedProjIds = new Set();
    if (bridgesOnly) {
      for (const pub of (atlas.publications || [])) {
        for (const rid of (pub.researcher_ids || [])) {
          const credits = atlas.contributions.filter((c) => c.researcher_id === rid);
          if (credits.some((c) => c.project_id !== pub.project_id)) {
            bridgedResIds.add(rid);
            bridgedProjIds.add(pub.project_id);
            credits.forEach((c) => bridgedProjIds.add(c.project_id));
          }
        }
      }
    }

    const allArchivePubs = (atlas.publications || []).filter((pub) => pub.status !== "pending");
    const pubMatches = (pub) => {
      const p = projects.get(pub.project_id);
      if (!p) return false;
      if (bridgesOnly && !(pub.researcher_ids || []).some((rid) => bridgedResIds.has(rid))) return false;
      if (trialVal && p.id !== trialVal) return false;
      if (countryVal && p.country !== countryVal) return false;
      if (!inEra(pub.year)) return false;
      if (netState.orcidOnly && !(pub.researcher_ids || []).some((rid) => people.get(rid)?.orcid)) return false;
      if (topicVal) {
        const themes = new Set([...(pub.topics || []), ...(pub.topics || []).map(bridgeTopic)]);
        if (!themes.has(topicVal)) return false;
      }
      if (hasQuery) {
        const hay = fold([
          pub.year, pub.title, (pub.authors || []).join(" "), pub.venue, pub.doi,
          ...(pub.topics || []), ...(pub.topics || []).map(bridgeTopic), ...(pub.crops || []),
          pub.outcome, pub.finding, p.name, p.country,
        ].join(" "));
        if (!matchesAgQuery(hay, parsed)) return false;
      }
      return true;
    };

    const matchedPublications = allArchivePubs.filter(pubMatches);
    const pubMatchedProjectIds = new Set(matchedPublications.map((pub) => pub.project_id));
    const pubMatchedResIds = new Set(matchedPublications.flatMap((pub) => pub.researcher_ids || []));

    // Filter structured evidence precisely when searching or slicing by era/topic
    const matchedEvidence = atlas.evidence.filter((e) => {
      const p = projects.get(e.project_id);
      if (!p) return false;
      if (bridgesOnly && !bridgedProjIds.has(p.id)) return false;
      if (trialVal && p.id !== trialVal) return false;
      if (countryVal && p.country !== countryVal) return false;
      if (!inEra(e.year || p.start_year)) return false;
      if (topicVal && e.outcome_domain !== topicVal) {
        const lp = pubByEvidenceId.get(e.id);
        const themes = new Set([...p.topics, ...(lp?.topics || []).map(bridgeTopic)]);
        if (!themes.has(topicVal)) return false;
      }
      if (hasQuery) {
        const s = sources.get(e.source_id);
        const lp = pubByEvidenceId.get(e.id);
        const teamNames = atlas.contributions
          .filter((c) => c.project_id === p.id)
          .map((c) => [people.get(c.researcher_id)?.name, c.institution].join(" "))
          .join(" ");
        const hay = fold([
          p.name, p.city, p.country, p.design, p.focus, ...p.topics, ...p.practices, ...p.crops,
          e.year, e.outcome_domain, e.exposure, e.comparator, e.outcome, e.finding, e.limitation,
          s?.title, s?.doi, teamNames,
          lp?.title, (lp?.authors || []).join(" "), lp?.venue, ...(lp?.topics || []),
        ].join(" "));
        if (!matchesAgQuery(hay, parsed)) return false;
      }
      return true;
    });
    const evMatchedProjectIds = new Set(matchedEvidence.map((e) => e.project_id));

    const contribs = atlas.contributions.filter((c) => {
      const p = projects.get(c.project_id);
      const person = people.get(c.researcher_id);
      if (!p || !person) return false;
      if (bridgesOnly && !bridgedProjIds.has(p.id)) return false;
      if (trialVal && p.id !== trialVal) return false;
      if (countryVal && p.country !== countryVal) return false;
      if (netState.orcidOnly && !person.orcid) return false;
      if (eraVal && !evMatchedProjectIds.has(p.id) && !pubMatchedProjectIds.has(p.id) && !inEra(p.start_year)) return false;
      if (topicVal) {
        const pEvs = atlas.evidence.filter((e) => e.project_id === p.id);
        const pThemes = new Set([...p.topics, ...pEvs.map((e) => e.outcome_domain)]);
        if (!pThemes.has(topicVal) && !pubMatchedProjectIds.has(p.id)) return false;
      }
      if (hasQuery) {
        const hay = fold([
          person.name, person.orcid || "", c.institution, c.role,
          p.name, p.city, p.country, p.design, ...p.topics, ...p.practices, ...p.crops,
        ].join(" "));
        const directMatch = matchesAgQuery(hay, parsed);
        if (!directMatch && !evMatchedProjectIds.has(p.id) && !pubMatchedProjectIds.has(p.id) && !pubMatchedResIds.has(c.researcher_id)) return false;
      }
      return true;
    });

    const researcherIds = unique([
      ...contribs.map((c) => c.researcher_id),
      ...matchedPublications.flatMap((pub) => (pub.researcher_ids || []).filter((rid) => !netState.orcidOnly || people.get(rid)?.orcid)),
    ]);
    const projectIds = unique([
      ...contribs.map((c) => c.project_id),
      ...matchedEvidence.map((e) => e.project_id),
      ...matchedPublications.map((pub) => pub.project_id),
    ]);
    const projectSet = new Set(projectIds);
    const evidenceList = matchedEvidence.filter((e) => projectSet.has(e.project_id));

    const instMap = new Map();
    const projectInsts = new Map();
    for (const c of contribs) {
      const p = projects.get(c.project_id);
      const ik = instKey(c.institution);
      if (!instMap.has(ik)) {
        instMap.set(ik, {
          id: ik,
          name: c.institution,
          researchers: new Set(),
          projects: new Set(),
          countries: new Set(),
          partners: new Set(),
        });
      }
      const entry = instMap.get(ik);
      entry.researchers.add(c.researcher_id);
      entry.projects.add(c.project_id);
      if (p?.country) entry.countries.add(p.country);
      if (!projectInsts.has(c.project_id)) projectInsts.set(c.project_id, new Set());
      projectInsts.get(c.project_id).add(ik);
    }
    for (const ikSet of projectInsts.values()) {
      const arr = [...ikSet];
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          instMap.get(arr[i]).partners.add(arr[j]);
          instMap.get(arr[j]).partners.add(arr[i]);
        }
      }
    }

    const { pairs, pairCount } = computeSharedProjectPairs(contribs);
    return { contribs, researcherIds, projectIds, evidenceList, publications: matchedPublications, instMap, pairs, pairCount, hasQuery };
  }

  function buildKnowledgeGraph(slice) {
    const g = netState.groups;
    const nodes = [];
    const edges = [];
    const nodeMap = new Map();
    const edgeSeen = new Set();
    const prevPos = new Map(netState.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));

    const addNode = (node) => {
      if (nodeMap.has(node.id)) return nodeMap.get(node.id);
      const old = prevPos.get(node.id);
      const item = {
        degree: 0,
        x: old ? old.x : 0,
        y: old ? old.y : 0,
        vx: 0,
        vy: 0,
        hasPrev: Boolean(old),
        year: 2000,
        ...node,
      };
      nodeMap.set(item.id, item);
      nodes.push(item);
      return item;
    };

    const addEdge = (from, to, kind, relation, meta = {}) => {
      if (from === to || !nodeMap.has(from) || !nodeMap.has(to)) return;
      const key = from < to ? `${from}|${to}|${kind}` : `${to}|${from}|${kind}`;
      if (edgeSeen.has(key)) {
        const existing = edges.find((e) => e.key === key);
        if (existing) existing.weight = (existing.weight || 1) + 1;
        return;
      }
      edgeSeen.add(key);
      edges.push({ key, from, to, kind, relation, weight: 1, ...meta });
      nodeMap.get(from).degree++;
      nodeMap.get(to).degree++;
    };

    const byPerson = new Map();
    for (const c of slice.contribs) {
      if (!byPerson.has(c.researcher_id)) byPerson.set(c.researcher_id, []);
      byPerson.get(c.researcher_id).push(c);
    }

    // Active archive publications (only standalone ones not already merged with an evidence node, plus merged list for author links)
    const activePubs = g.archive ? slice.publications : [];
    const standalonePubs = activePubs.filter((pub) => !pub.evidence_id || !slice.evidenceList.some((e) => e.id === pub.evidence_id));
    const singleTrialIsolated = Boolean($("net-trial").value);
    const minCoauthorPapers = (slice.hasQuery && activePubs.length <= 14) ? 1 : (singleTrialIsolated || netState.recipe === "bridges" || activePubs.length <= 25) ? 2 : 3;

    // Tally recurring non-canonical archive co-authors across active publications
    const coauthorStats = new Map();
    if (g.archive && g.researcher && !netState.orcidOnly) {
      for (const pub of activePubs) {
        for (const aName of (pub.authors || [])) {
          if (!aName || aName === "Rodale Institute" || CANON_AUTHOR_TO_RES_ID[aName]) continue;
          if (!coauthorStats.has(aName)) {
            coauthorStats.set(aName, { name: aName, papers: [], minYear: 9999, projectIds: new Set() });
          }
          const st = coauthorStats.get(aName);
          st.papers.push(pub);
          st.projectIds.add(pub.project_id);
          if (pub.year && pub.year < st.minYear) st.minYear = pub.year;
        }
      }
    }

    // 1. Trials & Studies
    if (g.trial) {
      for (const pid of slice.projectIds) {
        const p = projects.get(pid);
        addNode({
          id: "p:" + pid,
          kind: "trial",
          label: p.name,
          shortLabel: trimText(p.name, 26),
          color: categoryColor(p),
          year: p.start_year || 2010,
          meta: p,
        });
      }
    }

    // 2. Institutions
    if (g.institution) {
      for (const inst of slice.instMap.values()) {
        const minYr = Math.min(...[...inst.projects].map((id) => projects.get(id)?.start_year || 2010));
        addNode({
          id: inst.id,
          kind: "institution",
          label: inst.name,
          shortLabel: trimText(inst.name, 26),
          color: "#7c3aed",
          year: Number.isFinite(minYr) ? minYr : 2005,
          meta: inst,
        });
      }
    }

    // 3. Canonical Researchers + Recurring Archive Co-Authors
    if (g.researcher) {
      for (const rid of slice.researcherIds) {
        const person = people.get(rid);
        const credits = byPerson.get(rid) || [];
        const pubYears = activePubs.filter((pub) => (pub.researcher_ids || []).includes(rid) && pub.year).map((pub) => pub.year);
        const minYr = Math.min(
          ...credits.map((c) => projects.get(c.project_id)?.start_year || 2010),
          ...pubYears
        );
        addNode({
          id: "r:" + rid,
          kind: "researcher",
          label: person.name,
          shortLabel: trimText(person.name, 22),
          color: person.orcid ? "#0284c7" : "#475569",
          orcid: Boolean(person.orcid),
          year: Number.isFinite(minYr) ? minYr : 2010,
          meta: person,
        });
      }

      for (const st of coauthorStats.values()) {
        if (st.papers.length < minCoauthorPapers) continue;
        addNode({
          id: coauthorKey(st.name),
          kind: "researcher",
          archiveAuthor: true,
          label: st.name,
          shortLabel: st.name,
          color: "#64748b",
          orcid: false,
          year: Number.isFinite(st.minYear) && st.minYear < 9000 ? st.minYear : 2000,
          meta: st,
        });
      }
    }

    // 4. Primary Evidence Findings & Trial Archive Publications
    if (g.paper) {
      for (const ev of slice.evidenceList) {
        const p = projects.get(ev.project_id);
        const s = sources.get(ev.source_id);
        const linkedPub = pubByEvidenceId.get(ev.id);
        const leadTitle = linkedPub
          ? (linkedPub.authors?.[0]?.split(",")[0] || "Paper") + " · " + trimText(linkedPub.title, 20)
          : (s?.title ? s.title.split(/\s+[·—–]\s+/)[0] : p?.name);
        const short = (ev.year ? ev.year + " · " : "") + trimText(leadTitle || ev.outcome, 24);
        addNode({
          id: "ev:" + ev.id,
          kind: "paper",
          isArchive: false,
          label: (ev.year ? ev.year + " · " : "") + (linkedPub?.title || s?.title || ev.outcome),
          shortLabel: short,
          color: "#d97706",
          year: ev.year || p?.start_year || 2015,
          meta: ev,
          linkedPub: linkedPub || null,
        });
      }
    }

    if (g.archive) {
      for (const pub of standalonePubs) {
        const p = projects.get(pub.project_id);
        const lead = pub.authors?.[0] ? pub.authors[0].split(",")[0] : (p?.name?.split(" ")[0] || "Paper");
        const short = (pub.year ? pub.year + " · " : "") + trimText(lead + " — " + pub.title, 24);
        const isPrimaryDoc = pub.doc_type === "Journal article" || pub.doc_type === "Preprint";
        addNode({
          id: "pub:" + pub.id,
          kind: "paper",
          isArchive: true,
          unverified: pub.status !== "verified",
          label: (pub.year ? pub.year + " · " : "") + pub.title,
          shortLabel: short,
          color: isPrimaryDoc ? "#ea8c15" : "#b45309",
          year: pub.year || p?.start_year || 2000,
          meta: pub,
        });
      }
    }

    // 5. Concept & Outcome Domain #Tags (Obsidian signature bridges!)
    if (g.tag) {
      const tagYears = new Map();
      const registerTag = (name, yr) => {
        if (!name || name === "Organic agriculture") return;
        const prev = tagYears.get(name);
        if (prev == null || yr < prev) tagYears.set(name, yr);
      };
      for (const ev of slice.evidenceList) {
        registerTag(ev.outcome_domain, ev.year || projects.get(ev.project_id)?.start_year || 2010);
      }
      // Cross-cutting practices on >= 3 trials
      const pracCounts = new Map();
      for (const pid of slice.projectIds) {
        const p = projects.get(pid);
        for (const pr of p.practices) {
          pracCounts.set(pr, (pracCounts.get(pr) || 0) + 1);
        }
      }
      for (const [pr, cnt] of pracCounts.entries()) {
        if (cnt >= 3 || singleTrialIsolated) {
          const minYr = Math.min(...slice.projectIds
            .filter((pid) => projects.get(pid).practices.includes(pr))
            .map((pid) => projects.get(pid).start_year || 2010));
          registerTag(pr, minYr);
        }
      }
      // Archive publication topics (bridged into canonical hubs, plus distinctive topics with >= 3 papers)
      if (g.archive) {
        const pubTopicCounts = new Map();
        const pubTopicMinYr = new Map();
        for (const pub of activePubs) {
          const yr = pub.year || 2000;
          for (const rawT of (pub.topics || [])) {
            const bridged = bridgeTopic(rawT);
            pubTopicCounts.set(bridged, (pubTopicCounts.get(bridged) || 0) + 1);
            const prev = pubTopicMinYr.get(bridged);
            if (prev == null || yr < prev) pubTopicMinYr.set(bridged, yr);
          }
        }
        for (const [tName, cnt] of pubTopicCounts.entries()) {
          if (tagYears.has(tName) || cnt >= 3) {
            registerTag(tName, pubTopicMinYr.get(tName) || 2000);
          }
        }
      }

      for (const [tName, yr] of tagYears.entries()) {
        addNode({
          id: tagKey(tName),
          kind: "tag",
          label: "#" + tName,
          shortLabel: "#" + trimText(tName, 22),
          color: "#0f766e",
          year: yr,
          meta: { name: tName },
        });
      }
    }

    // === EDGES (Obsidian Bidirectional Links) ===
    // Institution <-> Trial & Institution <-> Researcher
    for (const c of slice.contribs) {
      const ik = instKey(c.institution);
      const pid = "p:" + c.project_id;
      const rid = "r:" + c.researcher_id;
      const sUrl = sources.get(c.source_id)?.url || "";
      if (g.institution && g.trial) addEdge(ik, pid, "inst-trial", "Institution leads/collaborates on trial", { projectId: c.project_id, sourceUrl: sUrl });
      if (g.institution && g.researcher) addEdge(ik, rid, "inst-res", "Institutional affiliation", { projectId: c.project_id, sourceUrl: sUrl });
      if (g.trial && g.researcher && (!g.institution || netState.lens === "knowledge")) {
        addEdge(pid, rid, "trial-res", "Credited researcher on trial", { projectId: c.project_id, sourceUrl: sUrl });
      }
    }

    // Primary Evidence Papers <-> Trials, #Tags, and Researchers
    for (const ev of slice.evidenceList) {
      const evId = "ev:" + ev.id;
      const pid = "p:" + ev.project_id;
      const sUrl = sources.get(ev.source_id)?.url || "";
      if (g.paper && g.trial) addEdge(evId, pid, "paper-trial", "Published finding from trial", { projectId: ev.project_id, sourceUrl: sUrl });
      if (g.paper && g.tag) addEdge(evId, tagKey(ev.outcome_domain), "paper-tag", "Outcome domain: " + ev.outcome_domain, { projectId: ev.project_id, sourceUrl: sUrl });
      const linkedPub = pubByEvidenceId.get(ev.id);
      if (linkedPub && g.paper) {
        if (g.tag) {
          for (const rawT of (linkedPub.topics || [])) {
            addEdge(evId, tagKey(bridgeTopic(rawT)), "paper-tag", "Research topic: #" + bridgeTopic(rawT), { projectId: ev.project_id, sourceUrl: sUrl });
          }
        }
        if (g.researcher) {
          for (const rid of (linkedPub.researcher_ids || [])) {
            addEdge(evId, "r:" + rid, "paper-res", "Paper author", { projectId: ev.project_id, sourceUrl: sUrl });
          }
          for (const aName of (linkedPub.authors || [])) {
            if (!CANON_AUTHOR_TO_RES_ID[aName] && nodeMap.has(coauthorKey(aName))) {
              addEdge(evId, coauthorKey(aName), "paper-res", "Paper co-author", { projectId: ev.project_id, sourceUrl: sUrl });
            }
          }
        }
      } else if (g.paper && g.researcher && !g.trial) {
        const team = slice.contribs.filter((c) => c.project_id === ev.project_id);
        for (const c of team) {
          addEdge(evId, "r:" + c.researcher_id, "paper-res", "Trial investigator / paper credit", { projectId: ev.project_id, sourceUrl: sUrl });
        }
      }
    }

    // Archive Publications <-> Trials, #Tags, Canonical Researchers (Cross-Trial Bridges!), Co-Authors, & Institution
    if (g.archive) {
      for (const pub of standalonePubs) {
        const pubNodeId = "pub:" + pub.id;
        const pid = "p:" + pub.project_id;
        const sUrl = pub.url || "";
        if (g.trial) addEdge(pubNodeId, pid, "paper-trial", pub.doc_type + " from trial (" + (pub.year || "n.d.") + ")", { projectId: pub.project_id, sourceUrl: sUrl });
        if (g.tag) {
          const seenT = new Set();
          for (const rawT of (pub.topics || [])) {
            const bt = bridgeTopic(rawT);
            if (seenT.has(bt)) continue;
            seenT.add(bt);
            addEdge(pubNodeId, tagKey(bt), "paper-tag", "Topic: #" + bt, { projectId: pub.project_id, sourceUrl: sUrl });
          }
        }
        if (g.researcher) {
          for (const rid of (pub.researcher_ids || [])) {
            addEdge(pubNodeId, "r:" + rid, "paper-res", "Authored publication (" + (pub.year || "n.d.") + ")", { projectId: pub.project_id, sourceUrl: sUrl });
          }
          for (const aName of (pub.authors || [])) {
            if (!CANON_AUTHOR_TO_RES_ID[aName] && nodeMap.has(coauthorKey(aName))) {
              addEdge(pubNodeId, coauthorKey(aName), "paper-res", "Co-authored publication (" + (pub.year || "n.d.") + ")", { projectId: pub.project_id, sourceUrl: sUrl });
            }
          }
        }
        if (g.institution && (pub.authors || []).includes("Rodale Institute")) {
          addEdge(pubNodeId, instKey("Rodale Institute"), "paper-inst", "Institutional report", { projectId: pub.project_id, sourceUrl: sUrl });
        }
      }
    }

    // Trials <-> #Tags (Outcome domains if papers hidden, plus cross-cutting practice tags!)
    if (g.trial && g.tag) {
      for (const pid of slice.projectIds) {
        const p = projects.get(pid);
        if (!g.paper) {
          for (const dom of unique(atlas.evidence.filter((e) => e.project_id === pid).map((e) => e.outcome_domain))) {
            addEdge("p:" + pid, tagKey(dom), "trial-tag", "Outcome domain: " + dom, { projectId: pid });
          }
        }
        for (const pr of p.practices) {
          if (nodeMap.has(tagKey(pr))) {
            addEdge("p:" + pid, tagKey(pr), "trial-tag", "Shared practice: #" + pr, { projectId: pid });
          }
        }
      }
    }

    // Direct Co-Investigator & Co-Authorship edges in Co-investigators lens (or when trials & institutions are hidden)
    if (g.researcher && (netState.lens === "teams" || (!g.trial && !g.institution))) {
      for (const [a, mapB] of slice.pairs.entries()) {
        for (const [b, pidSet] of mapB.entries()) {
          if (a < b) {
            addEdge("r:" + a, "r:" + b, "team", "Shared project (" + [...pidSet].map((id) => projects.get(id)?.name).join(", ") + ")", {
              projectId: [...pidSet][0],
              weight: pidSet.size,
            });
          }
        }
      }
      if (g.archive) {
        for (const pub of activePubs) {
          const authorNodes = [];
          for (const rid of (pub.researcher_ids || [])) {
            if (nodeMap.has("r:" + rid)) authorNodes.push("r:" + rid);
          }
          for (const aName of (pub.authors || [])) {
            if (!CANON_AUTHOR_TO_RES_ID[aName] && nodeMap.has(coauthorKey(aName))) {
              authorNodes.push(coauthorKey(aName));
            }
          }
          const uniqAuth = [...new Set(authorNodes)].sort();
          for (let i = 0; i < uniqAuth.length; i++) {
            for (let j = i + 1; j < uniqAuth.length; j++) {
              addEdge(uniqAuth[i], uniqAuth[j], "team", "Co-authored FST publication", { projectId: pub.project_id, sourceUrl: pub.url || "" });
            }
          }
        }
      }
    }

    // Multi-site trial network bridges (subtle dashed links)
    if (g.trial) {
      for (const arc of NETWORK_ARCS) {
        addEdge("p:" + arc.from, "p:" + arc.to, "network", arc.label, { projectId: arc.from });
      }
    }

    // Filter out isolated nodes if "Show isolated nodes" is unchecked
    let finalNodes = nodes;
    let finalEdges = edges;
    if (!g.orphans) {
      finalNodes = nodes.filter((n) => n.degree > 0);
      const keep = new Set(finalNodes.map((n) => n.id));
      finalEdges = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
    }

    // Obsidian-style degree-proportional node radii + deterministic initial spiral seeding for new nodes
    const golden = 2.399963229728653;
    finalNodes.forEach((n, idx) => {
      n.baseR = n.kind === "trial" ? 6.5 + Math.min(8.5, Math.sqrt(n.degree) * 1.65) :
        n.kind === "tag" ? 6.2 + Math.min(8, Math.sqrt(n.degree) * 1.9) :
        n.kind === "institution" ? 5.8 + Math.min(7, Math.sqrt(n.degree) * 2.0) :
        n.kind === "paper" ? (n.isArchive ? 3.8 + Math.min(3.2, Math.sqrt(n.degree) * 1.15) : 5.0 + Math.min(4, Math.sqrt(n.degree) * 1.4)) :
        (n.archiveAuthor ? 4.2 + Math.min(4.8, Math.sqrt(n.degree) * 1.45) : 4.6 + Math.min(5.2, Math.sqrt(n.degree) * 1.6));
      if (!n.hasPrev) {
        const dist = 34 * Math.sqrt(idx + 1);
        const ang = idx * golden;
        n.x = Math.cos(ang) * dist * 1.3;
        n.y = Math.sin(ang) * dist * 0.9;
      }
    });

    const finalMap = new Map(finalNodes.map((n) => [n.id, n]));
    return { nodes: finalNodes, edges: finalEdges, nodeMap: finalMap };
  }

  function getActiveGraphSubset() {
    const tlActive = netState.timelapse.active;
    const maxYr = netState.timelapse.year;
    let allowed = null;

    if (netState.selectedId && netState.scope !== "global" && netState.nodeById.has(netState.selectedId)) {
      const maxHops = Number(netState.scope) || 1;
      allowed = new Set([netState.selectedId]);
      let frontier = [netState.selectedId];
      for (let hop = 0; hop < maxHops; hop++) {
        const next = [];
        for (const id of frontier) {
          for (const nb of (netState.neighbors.get(id) || [])) {
            if (!allowed.has(nb)) { allowed.add(nb); next.push(nb); }
          }
        }
        frontier = next;
      }
    }

    const visNodes = netState.nodes.filter((n) =>
      (!allowed || allowed.has(n.id)) && (!tlActive || n.year <= maxYr)
    );
    const visSet = new Set(visNodes.map((n) => n.id));
    const visEdges = netState.edges.filter((e) => visSet.has(e.from) && visSet.has(e.to));
    return { visNodes, visEdges, visSet };
  }

  function stepKnowledgePhysics(iterations = 1) {
    const { visNodes, visEdges } = getActiveGraphSubset();
    const nCount = visNodes.length;
    if (!nCount) return;

    const fCenter = netState.forces.center * 0.00072;
    const fRepel = netState.forces.repel * 30;
    const fLink = netState.forces.link * 0.00145;
    const targetDist = netState.forces.dist;
    const nodeScale = netState.display.nodeScale;

    for (let step = 0; step < iterations; step++) {
      const alpha = Math.max(netState.alpha, netState.dragNode ? 0.25 : 0);
      if (alpha < 0.002) break;

      // 1. Center gravity (gentle horizontally for landscape framing)
      for (let i = 0; i < nCount; i++) {
        const n = visNodes[i];
        if (n === netState.dragNode) continue;
        n.vx -= n.x * fCenter * 0.68 * alpha;
        n.vy -= n.y * fCenter * 1.02 * alpha;
      }

      // 2. Many-body repulsion + collision padding (exact pairwise up to 360 nodes = <0.6ms/frame in V8)
      if (nCount <= 360) {
        for (let i = 0; i < nCount; i++) {
          const a = visNodes[i];
          for (let j = i + 1; j < nCount; j++) {
            const b = visNodes[j];
            let dx = b.x - a.x, dy = b.y - a.y;
            let d2 = dx * dx + dy * dy;
            if (d2 < 0.25) { dx = 0.6; dy = 0.4; d2 = 0.52; }
            const d = Math.sqrt(d2);
            const ux = dx / d, uy = dy / d;
            const rep = Math.min(18, (fRepel / (d2 + 52)) * alpha);
            const minD = (a.baseR + b.baseR) * nodeScale + (nCount > 150 ? 14 : 18);
            const col = d < minD ? (minD - d) * 0.22 : 0;
            const total = rep + col;
            if (a !== netState.dragNode) { a.vx -= ux * total; a.vy -= uy * total; }
            if (b !== netState.dragNode) { b.vx += ux * total; b.vy += uy * total; }
          }
        }
      } else {
        // Spatial-hash local repulsion & collision for 360+ node datasets
        const cell = 88;
        const grid = new Map();
        for (let i = 0; i < nCount; i++) {
          const gx = Math.floor(visNodes[i].x / cell), gy = Math.floor(visNodes[i].y / cell);
          const gk = gx + "," + gy;
          if (!grid.has(gk)) grid.set(gk, []);
          grid.get(gk).push(i);
        }
        for (let i = 0; i < nCount; i++) {
          const a = visNodes[i];
          const gx = Math.floor(a.x / cell), gy = Math.floor(a.y / cell);
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              const bucket = grid.get((gx + ox) + "," + (gy + oy));
              if (!bucket) continue;
              for (const j of bucket) {
                if (j <= i) continue;
                const b = visNodes[j];
                let dx = b.x - a.x, dy = b.y - a.y;
                let d2 = dx * dx + dy * dy;
                if (d2 < 0.25) { dx = 0.6; dy = 0.4; d2 = 0.52; }
                const d = Math.sqrt(d2);
                const ux = dx / d, uy = dy / d;
                const rep = Math.min(16, (fRepel / (d2 + 54)) * alpha);
                const minD = (a.baseR + b.baseR) * nodeScale + 14;
                const col = d < minD ? (minD - d) * 0.22 : 0;
                const total = rep + col;
                if (a !== netState.dragNode) { a.vx -= ux * total; a.vy -= uy * total; }
                if (b !== netState.dragNode) { b.vx += ux * total; b.vy += uy * total; }
              }
            }
          }
        }
      }

      // 3. Elastic Hooke spring links
      for (let i = 0; i < visEdges.length; i++) {
        const e = visEdges[i];
        const a = netState.nodeById.get(e.from), b = netState.nodeById.get(e.to);
        if (!a || !b) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const distMult = e.kind === "network" ? 1.75 : e.kind === "paper-tag" ? 1.24 : e.kind === "trial-tag" ? 1.2 : e.kind === "paper-trial" ? 0.86 : 0.92;
        const kMult = e.kind === "network" ? 0.3 : e.kind === "paper-tag" ? 0.48 : e.kind === "trial-tag" ? 0.62 : 0.95;
        const pull = (d - targetDist * distMult) * fLink * kMult * alpha;
        const ux = dx / d, uy = dy / d;
        if (a !== netState.dragNode) { a.vx += ux * pull; a.vy += uy * pull; }
        if (b !== netState.dragNode) { b.vx -= ux * pull; b.vy -= uy * pull; }
      }

      // 4. Damped velocity integration
      for (let i = 0; i < nCount; i++) {
        const n = visNodes[i];
        if (n === netState.dragNode) { n.vx = 0; n.vy = 0; continue; }
        n.vx *= 0.82;
        n.vy *= 0.82;
        const speed = Math.hypot(n.vx, n.vy);
        if (speed > 26) { n.vx = (n.vx / speed) * 26; n.vy = (n.vy / speed) * 26; }
        n.x += n.vx;
        n.y += n.vy;
      }

      if (!netState.dragNode) {
        netState.alpha *= 0.972;
        if (netState.alpha < 0.002) netState.alpha = 0;
      }
    }
  }

  function resizeNetCanvas() {
    const canvas = $("network-canvas");
    const wrap = $("network-graph-wrap");
    if (!canvas || !wrap) return;
    const W = wrap.clientWidth || netState.canvasW || 880;
    const H = wrap.clientHeight || netState.canvasH || 640;
    netState.canvasW = W;
    netState.canvasH = H;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
  }

  function drawKnowledgeCanvas() {
    const canvas = $("network-canvas");
    if (!canvas) return;
    resizeNetCanvas();
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = netState.canvasW, H = netState.canvasH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const { visNodes, visEdges } = getActiveGraphSubset();
    const dark = netState.darkCanvas;
    const pathNodes = netState.pathNodes && netState.pathNodes.size >= 2 ? netState.pathNodes : null;
    const pathEdges = pathNodes ? netState.pathEdges : null;
    const focusId = netState.hoveredId || netState.selectedId;
    const focusNeighbors = focusId ? (netState.neighbors.get(focusId) || new Set()) : null;
    const hasFocus = Boolean(pathNodes || (focusId && netState.nodeById.has(focusId)));
    const nodeScale = netState.display.nodeScale;
    const linkScale = netState.display.linkWidth;

    const toScreenX = (x) => x * netState.scale + netState.tx;
    const toScreenY = (y) => y * netState.scale + netState.ty;

    if (!visNodes.length) {
      ctx.font = "500 14px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = dark ? "#94a3b8" : "#64748b";
      ctx.textAlign = "center";
      ctx.fillText("No nodes match the active knowledge graph filters.", W / 2, H / 2);
      return;
    }

    const pairKey = (a, b) => (a < b ? a + "|" + b : b + "|" + a);

    // 1. Draw Edges (background dimmed edges first, lit Obsidian glow & path edges on top!)
    const litEdges = [];
    const pathHitEdges = [];
    ctx.lineCap = "round";
    for (let i = 0; i < visEdges.length; i++) {
      const e = visEdges[i];
      if (pathEdges && pathEdges.has(pairKey(e.from, e.to))) { pathHitEdges.push(e); continue; }
      const isLit = !pathNodes && focusId && (e.from === focusId || e.to === focusId);
      if (isLit) { litEdges.push(e); continue; }
      const a = netState.nodeById.get(e.from), b = netState.nodeById.get(e.to);
      if (!a || !b) continue;
      const isDashed = e.kind === "network" || e.kind === "trial-tag" || e.kind === "paper-tag";
      ctx.beginPath();
      ctx.setLineDash(isDashed ? [4, 4] : []);
      ctx.moveTo(toScreenX(a.x), toScreenY(a.y));
      ctx.lineTo(toScreenX(b.x), toScreenY(b.y));
      ctx.lineWidth = (e.weight > 1 ? 1.55 : 0.95) * linkScale;
      ctx.strokeStyle = hasFocus
        ? (dark ? "rgba(148,163,184,0.06)" : "rgba(148,163,184,0.10)")
        : (dark
          ? (e.kind === "network" ? "rgba(96,165,250,0.28)" : e.kind === "paper-tag" ? "rgba(148,163,184,0.13)" : "rgba(148,163,184,0.21)")
          : (e.kind === "network" ? "rgba(59,130,246,0.34)" : e.kind === "paper-tag" ? "rgba(148,163,184,0.24)" : "rgba(148,163,184,0.38)"));
      ctx.stroke();
    }
    for (let i = 0; i < litEdges.length; i++) {
      const e = litEdges[i];
      const a = netState.nodeById.get(e.from), b = netState.nodeById.get(e.to);
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.setLineDash(e.kind === "network" ? [5, 4] : []);
      ctx.moveTo(toScreenX(a.x), toScreenY(a.y));
      ctx.lineTo(toScreenX(b.x), toScreenY(b.y));
      ctx.lineWidth = 2.0 * linkScale;
      ctx.strokeStyle = dark ? "rgba(96,165,250,0.92)" : "rgba(29,78,216,0.85)";
      ctx.stroke();
    }
    for (let i = 0; i < pathHitEdges.length; i++) {
      const e = pathHitEdges[i];
      const a = netState.nodeById.get(e.from), b = netState.nodeById.get(e.to);
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.setLineDash([]);
      ctx.moveTo(toScreenX(a.x), toScreenY(a.y));
      ctx.lineTo(toScreenX(b.x), toScreenY(b.y));
      ctx.lineWidth = 3.2 * linkScale;
      ctx.strokeStyle = dark ? "#38bdf8" : "#1d4ed8";
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 2. Draw Nodes (Obsidian luminous circles with crisp halo on focus/selection/path/timelapse)
    const tlActive = netState.timelapse.active;
    const tlYear = netState.timelapse.year;
    for (let i = 0; i < visNodes.length; i++) {
      const n = visNodes[i];
      const sx = toScreenX(n.x), sy = toScreenY(n.y);
      const r = Math.max(3.0, n.baseR * nodeScale * Math.min(1.45, Math.max(0.65, netState.scale * 0.92)));
      const isFocus = n.id === focusId;
      const isSel = n.id === netState.selectedId;
      const isOnPath = Boolean(pathNodes && pathNodes.has(n.id));
      const isLit = !hasFocus || isOnPath || (!pathNodes && (isFocus || focusNeighbors?.has(n.id))) || (pathNodes && isFocus);

      let fill = n.color;
      if (n.kind === "researcher" && !n.orcid) fill = n.archiveAuthor ? (dark ? "#cbd5e1" : "#64748b") : (dark ? "#94a3b8" : "#475569");
      if (n.kind === "institution" && dark) fill = "#a78bfa";
      if (n.kind === "paper" && dark) fill = n.isArchive ? "#fbbf24" : "#f59e0b";
      if (n.kind === "tag" && dark) fill = "#2dd4bf";

      ctx.save();
      ctx.globalAlpha = isLit ? 1 : (dark ? 0.12 : 0.14);

      if (isOnPath || isFocus || isSel) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + (isOnPath ? 7 : 6), 0, Math.PI * 2);
        ctx.fillStyle = isOnPath
          ? (dark ? "rgba(56,189,248,0.28)" : "rgba(29,78,216,0.20)")
          : (dark ? "rgba(96,165,250,0.24)" : "rgba(29,78,216,0.16)");
        ctx.fill();
      } else if (tlActive && n.year === tlYear) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 7, 0, Math.PI * 2);
        ctx.strokeStyle = dark ? "rgba(251,191,36,0.75)" : "rgba(29,78,216,0.55)";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      if (n.unverified) {
        ctx.fillStyle = dark ? "#1e293b" : "#fffbeb";
        ctx.fill();
        ctx.setLineDash([2.5, 2]);
        ctx.lineWidth = (isFocus || isSel || isOnPath) ? 2.3 : 1.7;
        ctx.strokeStyle = fill;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = (isFocus || isSel || isOnPath) ? 2.3 : (n.orcid ? 1.8 : 1.25);
        ctx.strokeStyle = (isFocus || isSel || isOnPath)
          ? (dark ? "#f8fafc" : "#0f172a")
          : (dark ? "#0b1120" : "#ffffff");
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Draw Labels with Obsidian smooth zoom fade + airy screen-space de-collision
    const fadeSlider = netState.display.fade;
    const zoomThreshold = 0.25 + (fadeSlider / 100) * 1.15;
    const baseLabelAlpha = Math.max(0, Math.min(1, (netState.scale - zoomThreshold + 0.35) / 0.45));

    const priority = (n) => {
      if (pathNodes?.has(n.id)) return 3500;
      if (n.id === focusId) return 3000;
      if (focusNeighbors?.has(n.id)) return 2000 + n.degree;
      if (n.kind === "trial") return 800 + n.degree * 10;
      if (n.kind === "tag") return 720 + n.degree * 9;
      if (n.kind === "institution") return 620 + n.degree * 8;
      if (n.kind === "paper") return (n.isArchive ? 240 : 420) + n.degree * 6;
      return (n.orcid ? 360 : n.archiveAuthor ? 280 : 200) + n.degree * 5;
    };

    const sortedNodes = [...visNodes].sort((a, b) => priority(b) - priority(a));
    const placed = [];

    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    for (let i = 0; i < sortedNodes.length; i++) {
      const n = sortedNodes[i];
      const isOnPath = Boolean(pathNodes?.has(n.id));
      const isFocus = n.id === focusId;
      const isNeighbor = !pathNodes && hasFocus && focusNeighbors?.has(n.id);
      const isHub = n.kind === "trial" || n.kind === "tag" || (n.kind === "institution" && n.degree >= 2);
      const alpha = (isOnPath || isFocus || isNeighbor)
        ? 1
        : hasFocus
          ? 0
          : (isHub ? Math.max(baseLabelAlpha, fadeSlider < 80 ? 0.88 : 0) : baseLabelAlpha);

      if (alpha < 0.06) continue;

      const sx = toScreenX(n.x);
      const r = Math.max(3.2, n.baseR * nodeScale * Math.min(1.45, Math.max(0.65, netState.scale * 0.92)));
      const sy = toScreenY(n.y) + r + 5;
      const fontSize = (isFocus || isOnPath) ? 12 : (n.kind === "trial" || n.kind === "tag" ? 11.2 : 10.2);
      ctx.font = `${(isFocus || isOnPath || n.kind === "trial" || n.kind === "tag") ? 600 : 500} ${fontSize}px "Anek Latin", -apple-system, sans-serif`;
      const tw = ctx.measureText(n.shortLabel).width;
      const padX = visNodes.length > 140 ? 8 : 5;
      const padY = visNodes.length > 140 ? 4 : 2;
      const rect = { l: sx - tw / 2 - padX, r: sx + tw / 2 + padX, t: sy - padY, b: sy + fontSize + padY + 2 };

      if (rect.r < 6 || rect.l > W - 6 || rect.b < 42 || rect.t > H - 44) continue;

      const collidesLabel = !isFocus && !isOnPath && placed.some((p) => !(rect.r < p.l || rect.l > p.r || rect.b < p.t || rect.t > p.b));
      if (collidesLabel) continue;

      placed.push(rect);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 3.8;
      ctx.lineJoin = "round";
      ctx.strokeStyle = dark ? "rgba(11,17,32,0.92)" : "rgba(255,255,255,0.96)";
      ctx.strokeText(n.shortLabel, sx, sy);
      ctx.fillStyle = (isFocus || isOnPath)
        ? (dark ? "#ffffff" : "#0f172a")
        : n.kind === "tag"
          ? (dark ? "#5eead4" : "#0f766e")
          : (dark ? "#e2e8f0" : "#1e293b");
      ctx.fillText(n.shortLabel, sx, sy);
      ctx.restore();
    }
  }

  function tickNetFrame(now) {
    netState.rafId = null;
    if (activeView !== "network") return;

    // 1. Chronological Timelapse stepping
    if (netState.timelapse.active && netState.timelapse.playing) {
      if (!netState.timelapse.lastTick) netState.timelapse.lastTick = now;
      if (now - netState.timelapse.lastTick >= 240) {
        netState.timelapse.lastTick = now;
        if (netState.timelapse.year < reviewedYear) {
          netState.timelapse.year++;
          $("net-timelapse-slider").value = String(netState.timelapse.year);
          $("net-timelapse-year").textContent = String(netState.timelapse.year);
          netState.alpha = Math.max(netState.alpha, 0.28);
          updateCanvasMetaReadout();
        } else {
          netState.timelapse.playing = false;
          $("net-tl-play").textContent = "▶";
        }
      }
    }

    // 2. Smooth camera fly-to interpolation
    if (netState.camTarget) {
      const t = netState.camTarget;
      netState.tx += (t.tx - netState.tx) * 0.18;
      netState.ty += (t.ty - netState.ty) * 0.18;
      netState.scale += (t.scale - netState.scale) * 0.18;
      if (Math.hypot(t.tx - netState.tx, t.ty - netState.ty) < 0.6 && Math.abs(t.scale - netState.scale) < 0.004) {
        netState.tx = t.tx; netState.ty = t.ty; netState.scale = t.scale;
        netState.camTarget = null;
      }
    }

    // 3. Step live physics if warm
    if (netState.alpha > 0.002 || netState.dragNode) {
      stepKnowledgePhysics(1);
    }

    drawKnowledgeCanvas();

    const keepRunning = netState.alpha > 0.002 || Boolean(netState.dragNode) || Boolean(netState.camTarget) ||
      (netState.timelapse.active && netState.timelapse.playing);
    if (keepRunning) {
      netState.rafId = requestAnimationFrame(tickNetFrame);
    }
  }

  function kickNetLoop(heatAlpha = 0) {
    if (heatAlpha > netState.alpha) netState.alpha = heatAlpha;
    if (!netState.rafId && activeView === "network") {
      netState.rafId = requestAnimationFrame(tickNetFrame);
    }
  }

  function fitNetworkGraph(animate = false) {
    resizeNetCanvas();
    const { visNodes } = getActiveGraphSubset();
    if (!visNodes.length) { drawKnowledgeCanvas(); return; }
    const W = netState.canvasW, H = netState.canvasH;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of visNodes) {
      minX = Math.min(minX, n.x - 42);
      maxX = Math.max(maxX, n.x + 42);
      minY = Math.min(minY, n.y - 34);
      maxY = Math.max(maxY, n.y + 38);
    }
    const spanX = Math.max(140, maxX - minX);
    const spanY = Math.max(140, maxY - minY);
    const availW = Math.max(220, W - 76);
    const availH = Math.max(220, H - 128);
    const targetScale = Math.max(0.32, Math.min(1.55, Math.min(availW / spanX, availH / spanY)));
    const targetTx = W / 2 - ((minX + maxX) / 2) * targetScale;
    const targetTy = 62 + availH / 2 - ((minY + maxY) / 2) * targetScale;

    if (animate) {
      netState.camTarget = { tx: targetTx, ty: targetTy, scale: targetScale };
    } else {
      netState.camTarget = null;
      netState.tx = targetTx;
      netState.ty = targetTy;
      netState.scale = targetScale;
    }
    kickNetLoop();
  }

  function zoomNetworkBy(factor, cx, cy) {
    netState.camTarget = null;
    const px = cx != null ? cx : netState.canvasW / 2;
    const py = cy != null ? cy : netState.canvasH / 2;
    const newScale = Math.max(0.22, Math.min(3.8, netState.scale * factor));
    const ratio = newScale / netState.scale;
    netState.tx = px - (px - netState.tx) * ratio;
    netState.ty = py - (py - netState.ty) * ratio;
    netState.scale = newScale;
    kickNetLoop();
  }

  function flyToNetNode(nodeId) {
    const n = netState.nodeById.get(nodeId);
    if (!n) return;
    resizeNetCanvas();
    const targetScale = Math.max(netState.scale, 1.28);
    netState.camTarget = {
      tx: netState.canvasW / 2 - n.x * targetScale,
      ty: netState.canvasH / 2 - n.y * targetScale,
      scale: targetScale,
    };
    kickNetLoop();
  }

  function hitTestNetNode(screenX, screenY) {
    const { visNodes } = getActiveGraphSubset();
    const nodeScale = netState.display.nodeScale;
    let best = null, bestDist = Infinity;
    for (let i = visNodes.length - 1; i >= 0; i--) {
      const n = visNodes[i];
      const sx = n.x * netState.scale + netState.tx;
      const sy = n.y * netState.scale + netState.ty;
      const r = Math.max(11, n.baseR * nodeScale * Math.min(1.45, Math.max(0.65, netState.scale * 0.92)) + 6);
      const d = Math.hypot(screenX - sx, screenY - sy);
      if (d <= r && d < bestDist) { best = n; bestDist = d; }
    }
    return best;
  }

  function updateNetHoverCard(node, x, y) {
    const card = $("net-hover-card");
    if (!card) return;
    if (!node || netState.dragNode) {
      card.hidden = true;
      return;
    }
    let kicker = "", title = node.label, sub = "";
    if (node.kind === "trial") {
      kicker = node.meta.design + (node.meta.start_year ? " · " + node.meta.start_year : "");
      sub = node.meta.city + ", " + node.meta.country + " · " + node.degree + " links";
    } else if (node.kind === "paper" && node.isArchive) {
      kicker = node.meta.doc_type + (node.meta.year ? " · " + node.meta.year : "");
      title = node.meta.title;
      sub = [node.meta.authors?.slice(0, 3).join("; ") + (node.meta.authors?.length > 3 ? " et al." : ""), node.meta.venue].filter(Boolean).join(" · ");
    } else if (node.kind === "paper") {
      kicker = "Primary finding" + (node.meta.year ? " · " + node.meta.year : "");
      title = node.linkedPub?.title || sources.get(node.meta.source_id)?.title || node.meta.outcome;
      sub = projects.get(node.meta.project_id)?.name + " · " + node.meta.outcome_domain;
    } else if (node.kind === "researcher" && node.archiveAuthor) {
      kicker = "Archive co-author";
      sub = countLabel(node.meta.papers.length, "FST paper") + " · " + node.degree + " links";
    } else if (node.kind === "researcher") {
      kicker = node.orcid ? "Researcher · ORCID verified" : "Researcher";
      const credits = atlas.contributions.filter((c) => c.researcher_id === node.meta.id);
      sub = unique(credits.map((c) => c.institution)).join(" · ") + " · " + node.degree + " links";
    } else if (node.kind === "institution") {
      kicker = "Institution hub";
      sub = countLabel(node.meta.researchers.size, "researcher") + " · " + countLabel(node.meta.projects.size, "trial");
    } else if (node.kind === "tag") {
      kicker = "Concept #tag";
      sub = countLabel(node.degree, "linked trial or paper");
    }
    card.innerHTML =
      '<div class="net-hover-kicker">' + esc(kicker) + "</div>" +
      '<div class="net-hover-title">' + esc(trimText(title, 96)) + "</div>" +
      (sub ? '<div class="net-hover-sub">' + esc(trimText(sub, 92)) + "</div>" : "") +
      '<div class="net-hover-hint">Click to inspect · Double-click for 1-hop Local Graph</div>';
    card.hidden = false;
    const W = netState.canvasW || 880, H = netState.canvasH || 640;
    const cw = card.offsetWidth || 260, ch = card.offsetHeight || 96;
    const left = x + 16 + cw > W - 12 ? Math.max(12, x - cw - 14) : x + 16;
    const top = y + 14 + ch > H - 52 ? Math.max(54, y - ch - 12) : Math.max(54, y + 14);
    card.style.left = Math.round(left) + "px";
    card.style.top = Math.round(top) + "px";
  }

  function computeShortestPath(startId, targetId) {
    if (!startId || !targetId || startId === targetId) return [];
    const { visSet } = getActiveGraphSubset();
    if (!visSet.has(startId) || !visSet.has(targetId)) return [];
    const queue = [startId];
    const prev = new Map([[startId, null]]);
    while (queue.length) {
      const cur = queue.shift();
      if (cur === targetId) break;
      for (const nb of (netState.neighbors.get(cur) || [])) {
        if (!visSet.has(nb) || prev.has(nb)) continue;
        prev.set(nb, cur);
        queue.push(nb);
      }
    }
    if (!prev.has(targetId)) return [];
    const path = [];
    for (let cur = targetId; cur != null; cur = prev.get(cur)) path.push(cur);
    return path.reverse();
  }

  function clearNetPath(rerender = false) {
    netState.pathTargetId = null;
    netState.pathOrder = [];
    netState.pathNodes = null;
    netState.pathEdges = null;
    if (rerender) {
      updateCanvasMetaReadout();
      renderNetInspector();
      kickNetLoop();
    }
  }

  function setNetPathTarget(targetId) {
    if (!targetId || !netState.selectedId || targetId === netState.selectedId) {
      clearNetPath(true);
      return;
    }
    if (netState.scope !== "global") setNetScope("global");
    const order = computeShortestPath(netState.selectedId, targetId);
    netState.pathTargetId = targetId;
    netState.pathOrder = order;
    if (order.length >= 2) {
      netState.pathNodes = new Set(order);
      const edgeSet = new Set();
      for (let i = 0; i < order.length - 1; i++) {
        const a = order[i], b = order[i + 1];
        edgeSet.add(a < b ? a + "|" + b : b + "|" + a);
      }
      netState.pathEdges = edgeSet;
    } else {
      netState.pathNodes = null;
      netState.pathEdges = null;
    }
    updateCanvasMetaReadout();
    renderNetInspector();
    kickNetLoop();
  }

  function setActiveRecipeUI(name) {
    netState.recipe = name;
    document.querySelectorAll("[data-net-recipe]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.netRecipe === name))
    );
  }

  function applyNetRecipe(name) {
    $("network-search").value = "";
    $("net-trial").value = "";
    $("net-topic").value = "";
    if ($("net-era")) $("net-era").value = "";
    $("net-country").value = "";
    netState.orcidOnly = false;
    $("net-orcid-only").setAttribute("aria-pressed", "false");
    netState.selectedId = null;
    netState.scope = "global";
    clearNetPath(false);
    toggleNetTimelapse(false);
    setActiveRecipeUI(name);

    if (name === "full") {
      setNetLens("knowledge", false);
      renderNetworkView();
    } else if (name === "core") {
      setNetLens("knowledge", false);
      netState.groups.archive = false;
      syncGroupCheckboxes();
      renderNetworkView();
    } else if (name === "bridges") {
      setNetLens("knowledge", false);
      renderNetworkView();
      if (netState.nodeById.has("r:laurie-drinkwater")) selectNetNode("r:laurie-drinkwater", false);
      fitNetworkGraph(false);
    } else if (name === "microbes") {
      $("network-search").value = "microbes";
      setNetLens("knowledge", false);
      renderNetworkView();
    } else if (name === "carbon") {
      $("net-topic").value = "Soil carbon & quality";
      setNetLens("knowledge", false);
      renderNetworkView();
    } else if (name === "rodale") {
      $("net-trial").value = "rodale-fst";
      setNetLens("knowledge", false);
      renderNetworkView();
      if (netState.nodeById.has("p:rodale-fst")) selectNetNode("p:rodale-fst", false);
      fitNetworkGraph(false);
    }
  }

  function bindNetworkCanvasEvents() {
    if (netState.canvasBound) return;
    const canvas = $("network-canvas");
    if (!canvas) return;
    netState.canvasBound = true;

    let panActive = false, moved = false;
    let startX = 0, startY = 0, startTx = 0, startTy = 0;

    const canvasCoords = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const pt = canvasCoords(e);
      startX = pt.x; startY = pt.y;
      moved = false;
      netState.camTarget = null;
      updateNetHoverCard(null, 0, 0);
      const hit = hitTestNetNode(pt.x, pt.y);
      if (hit) {
        netState.dragNode = hit;
        canvas.classList.add("dragging");
        canvas.setPointerCapture(e.pointerId);
      } else {
        panActive = true;
        startTx = netState.tx;
        startTy = netState.ty;
        canvas.classList.add("panning");
        canvas.setPointerCapture(e.pointerId);
      }
    });

    canvas.addEventListener("pointermove", (e) => {
      const pt = canvasCoords(e);
      if (netState.dragNode) {
        if (!moved && Math.hypot(pt.x - startX, pt.y - startY) > 4) moved = true;
        if (moved) {
          netState.dragNode.x = (pt.x - netState.tx) / netState.scale;
          netState.dragNode.y = (pt.y - netState.ty) / netState.scale;
          netState.dragNode.vx = 0;
          netState.dragNode.vy = 0;
          kickNetLoop(0.38);
        }
        return;
      }
      if (panActive) {
        if (Math.hypot(pt.x - startX, pt.y - startY) > 3) moved = true;
        netState.tx = startTx + (pt.x - startX);
        netState.ty = startTy + (pt.y - startY);
        kickNetLoop();
        return;
      }
      const hit = hitTestNetNode(pt.x, pt.y);
      const nextHover = hit ? hit.id : null;
      updateNetHoverCard(hit, pt.x, pt.y);
      if (nextHover !== netState.hoveredId) {
        netState.hoveredId = nextHover;
        canvas.classList.toggle("hovering", Boolean(nextHover));
        kickNetLoop();
      }
    });

    const endPointer = () => {
      if (netState.dragNode) {
        const clicked = netState.dragNode;
        netState.dragNode = null;
        canvas.classList.remove("dragging");
        if (!moved) {
          selectNetNode(netState.selectedId === clicked.id ? null : clicked.id, false);
        } else {
          kickNetLoop(0.25);
        }
      } else if (panActive) {
        panActive = false;
        canvas.classList.remove("panning");
        if (!moved && netState.selectedId) {
          selectNetNode(null, false);
        }
      }
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("pointerleave", () => {
      updateNetHoverCard(null, 0, 0);
      if (!netState.dragNode && netState.hoveredId) {
        netState.hoveredId = null;
        canvas.classList.remove("hovering");
        kickNetLoop();
      }
    });

    // Obsidian-native cursor-centered zoom on wheel
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      updateNetHoverCard(null, 0, 0);
      const pt = canvasCoords(e);
      zoomNetworkBy(e.deltaY < 0 ? 1.14 : 0.88, pt.x, pt.y);
    }, { passive: false });

    canvas.addEventListener("dblclick", (e) => {
      const pt = canvasCoords(e);
      const hit = hitTestNetNode(pt.x, pt.y);
      if (hit) {
        selectNetNode(hit.id, true);
        if (netState.scope === "global") setNetScope("1");
      } else {
        zoomNetworkBy(1.32, pt.x, pt.y);
      }
    });
  }

  function updateCanvasMetaReadout() {
    const { visNodes, visEdges } = getActiveGraphSubset();
    const scopeTag = netState.scope === "global" ? "" : ` · Local ${netState.scope}-hop`;
    const yrTag = netState.timelapse.active ? ` · ≤${netState.timelapse.year}` : "";
    const pathTag = netState.pathOrder.length >= 2 ? ` · Path: ${netState.pathOrder.length - 1} hops` : "";
    $("net-canvas-meta").textContent =
      `${visNodes.length} nodes · ${visEdges.length} links${scopeTag}${yrTag}${pathTag} · Hover to preview, drag or scroll`;
    if (!netState.selectedId) {
      const kN = $("net-kpi-nodes"), kL = $("net-kpi-links"), kP = $("net-kpi-papers");
      if (kN) kN.textContent = String(visNodes.length);
      if (kL) kL.textContent = String(visEdges.length);
      if (kP) kP.textContent = String(visNodes.filter((n) => n.kind === "paper").length);
    }
  }

  function setNetScope(scopeVal) {
    netState.scope = scopeVal;
    if (scopeVal !== "global") clearNetPath(false);
    document.querySelectorAll("[data-net-scope]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.netScope === scopeVal))
    );
    updateCanvasMetaReadout();
    if (scopeVal !== "global") {
      netState.alpha = 0.55;
      stepKnowledgePhysics(45);
      fitNetworkGraph(true);
    } else {
      kickNetLoop(0.18);
    }
  }

  function selectNetNode(nodeId, fly = true) {
    netState.selectedId = nodeId;
    clearNetPath(false);
    if (!nodeId && netState.scope !== "global") {
      netState.scope = "global";
      document.querySelectorAll("[data-net-scope]").forEach((btn) =>
        btn.setAttribute("aria-pressed", String(btn.dataset.netScope === "global"))
      );
    }
    updateCanvasMetaReadout();
    renderNetInspector();
    if (nodeId && fly) flyToNetNode(nodeId);
    else kickNetLoop();
  }

  function syncGroupCheckboxes() {
    $("ng-trial").checked = netState.groups.trial;
    $("ng-paper").checked = netState.groups.paper;
    $("ng-archive").checked = netState.groups.archive;
    $("ng-researcher").checked = netState.groups.researcher;
    $("ng-institution").checked = netState.groups.institution;
    $("ng-tag").checked = netState.groups.tag;
    $("ng-orphans").checked = netState.groups.orphans;
  }

  function setNetLens(lensName, rerender = true) {
    if (!["knowledge", "institutions", "teams", "themes"].includes(lensName)) return;
    netState.lens = lensName;
    if (lensName === "knowledge") {
      Object.assign(netState.groups, { trial: true, paper: true, archive: true, researcher: true, institution: true, tag: true, orphans: true });
    } else if (lensName === "institutions") {
      Object.assign(netState.groups, { trial: true, paper: false, archive: false, researcher: true, institution: true, tag: false, orphans: true });
    } else if (lensName === "teams") {
      Object.assign(netState.groups, { trial: false, paper: true, archive: true, researcher: true, institution: false, tag: false, orphans: true });
    } else if (lensName === "themes") {
      Object.assign(netState.groups, { trial: true, paper: true, archive: true, researcher: false, institution: false, tag: true, orphans: true });
    }
    syncGroupCheckboxes();
    document.querySelectorAll("[data-net-lens]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.netLens === lensName))
    );
    if (rerender) renderNetworkGraph();
  }

  function suggestCrossSitePeers(researcherId) {
    const myContribs = atlas.contributions.filter((c) => c.researcher_id === researcherId);
    const myInsts = new Set(myContribs.map((c) => instKey(c.institution)));
    const myProjects = new Set(myContribs.map((c) => c.project_id));
    const myTags = new Set();
    for (const pid of myProjects) {
      const p = projects.get(pid);
      if (!p) continue;
      p.practices.forEach((x) => myTags.add(x));
      atlas.evidence.filter((e) => e.project_id === pid).forEach((e) => myTags.add(e.outcome_domain));
      p.topics.filter((t) => t !== "Organic agriculture").forEach((t) => myTags.add(t));
    }
    if (!myTags.size) return [];

    const scored = [];
    for (const other of atlas.researchers) {
      if (other.id === researcherId) continue;
      const oContribs = atlas.contributions.filter((c) => c.researcher_id === other.id);
      if (!oContribs.length) continue;
      if (oContribs.some((c) => myProjects.has(c.project_id) || myInsts.has(instKey(c.institution)))) continue;
      const shared = new Set();
      for (const c of oContribs) {
        const p = projects.get(c.project_id);
        if (!p) continue;
        p.practices.forEach((x) => { if (myTags.has(x)) shared.add(x); });
        atlas.evidence.filter((e) => e.project_id === p.id).forEach((e) => { if (myTags.has(e.outcome_domain)) shared.add(e.outcome_domain); });
        p.topics.forEach((t) => { if (myTags.has(t)) shared.add(t); });
      }
      if (shared.size) {
        scored.push({
          person: other,
          institution: oContribs[0].institution,
          country: projects.get(oContribs[0].project_id)?.country || "",
          shared: [...shared],
        });
      }
    }
    return scored.sort((a, b) => b.shared.length - a.shared.length || a.person.name.localeCompare(b.person.name)).slice(0, 4);
  }

  function renderNetInspector() {
    const kicker = $("net-inspector-kicker");
    const clearBtn = $("net-inspector-clear");
    const scopeEl = $("net-scope-switch");
    const body = $("net-inspector-body");
    const slice = netState.slice;
    if (!slice) return;
    body.scrollTop = 0;

    const sel = netState.selectedId ? netState.nodeById.get(netState.selectedId) : null;
    if (!sel) {
      kicker.textContent = "Knowledge graph";
      clearBtn.hidden = true;
      scopeEl.hidden = true;
      const topHubs = [...netState.nodes]
        .sort((a, b) => b.degree - a.degree || a.label.localeCompare(b.label))
        .slice(0, 6);
      const kindNames = { trial: "Trial", paper: "Paper", researcher: "Researcher", institution: "Institution", tag: "Concept" };
      const { visNodes, visEdges } = getActiveGraphSubset();
      body.innerHTML =
        '<div><div class="net-ins-title">Obsidian-style research graph</div>' +
        '<p class="net-ins-sub">Click any node to inspect its note &amp; backlinks, switch to Local 1-hop / 2-hop view, or drag nodes to feel live spring physics.</p></div>' +
        '<div class="net-ins-kpis">' +
        '<div class="net-kpi"><strong id="net-kpi-nodes">' + visNodes.length + '</strong><span>Nodes</span></div>' +
        '<div class="net-kpi"><strong id="net-kpi-links">' + visEdges.length + '</strong><span>Links</span></div>' +
        '<div class="net-kpi"><strong id="net-kpi-papers">' + visNodes.filter((n) => n.kind === "paper").length + '</strong><span>Papers</span></div></div>' +
        '<div class="net-ins-sec"><h4>Highest-degree hubs (' + topHubs.length + ')</h4>' +
        topHubs.map((h) =>
          '<button type="button" class="net-hub-row" data-net-select="' + esc(h.id) + '">' +
          '<span><strong>' + esc(trimText(h.label, 34)) + "</strong><small>" +
          esc((h.archiveAuthor ? "Co-author" : (kindNames[h.kind] || h.kind)) + (h.year ? " · " + h.year : "")) + "</small></span>" +
          '<span class="net-hub-count">' + h.degree + " links</span></button>"
        ).join("") + "</div>" +
        '<div class="net-ins-sec"><h4>Tips</h4>' +
        '<p class="meta">Double-click any node to open its <strong>1-hop Local Graph</strong>. Use <strong>▶ Timelapse</strong> to watch trials, FST papers, and cross-site bridges emerge from 1978 to ' + reviewedYear + ".</p></div>";
      return;
    }

    clearBtn.hidden = false;
    scopeEl.hidden = false;

    const backlinks = [...(netState.neighbors.get(sel.id) || [])]
      .map((id) => netState.nodeById.get(id))
      .filter(Boolean);
    const byKind = (k) => backlinks.filter((n) => n.kind === k).sort((a, b) =>
      k === "paper" ? ((b.year || 0) - (a.year || 0) || a.label.localeCompare(b.label)) : a.label.localeCompare(b.label)
    );

    const chipFor = (n) => {
      const cls = n.kind === "tag" ? "net-node-chip tag-chip-btn" : n.kind === "paper" ? "net-node-chip paper-chip-btn" : "net-node-chip";
      return '<button type="button" class="' + cls + '" data-net-select="' + esc(n.id) + '">' + esc(trimText(n.shortLabel, 34)) + "</button>";
    };

    const backlinksSec = (title, items) => items.length
      ? '<div class="net-ins-sec"><h4>' + esc(title) + " (" + items.length + ')</h4><div class="net-chip-list' + (items.length > 10 ? " scroll-chips" : "") + '">' + items.map(chipFor).join("") + "</div></div>"
      : "";

    const renderPathBoxHtml = (node) => {
      const candidates = netState.nodes.filter((n) => n.id !== node.id);
      if (!candidates.length) return "";
      const optGroups = [
        ["Trials & studies", candidates.filter((n) => n.kind === "trial")],
        ["Researchers", candidates.filter((n) => n.kind === "researcher" && !n.archiveAuthor)],
        ["Institutions", candidates.filter((n) => n.kind === "institution")],
        ["Concepts & #tags", candidates.filter((n) => n.kind === "tag")],
      ].map(([label, list]) => {
        if (!list.length) return "";
        const sorted = [...list].sort((a, b) => a.label.localeCompare(b.label));
        return '<optgroup label="' + esc(label) + '">' +
          sorted.map((n) =>
            '<option value="' + esc(n.id) + '"' + (netState.pathTargetId === n.id ? " selected" : "") + ">" +
            esc(trimText(n.label, 42)) + "</option>"
          ).join("") + "</optgroup>";
      }).join("");
      if (!optGroups) return "";

      let resultHtml = "";
      if (netState.pathOrder.length >= 2) {
        const hops = netState.pathOrder.length - 1;
        const steps = netState.pathOrder.map((id, idx) => {
          const stepNode = netState.nodeById.get(id);
          if (!stepNode) return "";
          const cls = stepNode.kind === "tag" ? "net-node-chip tag-chip-btn"
            : stepNode.kind === "paper" ? "net-node-chip paper-chip-btn" : "net-node-chip";
          return (idx > 0 ? '<span class="net-path-arrow" aria-hidden="true">→</span>' : "") +
            '<button type="button" class="' + cls + '" data-net-select="' + esc(stepNode.id) + '">' +
            esc(trimText(stepNode.shortLabel, 26)) + "</button>";
        }).join("");
        resultHtml =
          '<div class="meta"><strong>' + hops + (hops === 1 ? " hop" : " hops") + "</strong> — highlighted on canvas:</div>" +
          '<div class="net-path-chain">' + steps + "</div>";
      } else if (netState.pathTargetId) {
        const tgt = netState.nodeById.get(netState.pathTargetId);
        resultHtml = '<p class="meta">No connection path to <strong>' + esc(tgt ? tgt.shortLabel : "target") + "</strong> under the current filters.</p>";
      }

      return '<div class="net-path-box">' +
        '<div class="net-path-head"><span>Trace shortest path</span>' +
        (netState.pathTargetId ? '<button type="button" id="net-path-clear" class="text-btn">Clear</button>' : "") +
        "</div>" +
        '<select id="net-path-target" class="net-path-select" aria-label="Trace shortest connection path to another node">' +
        '<option value="">Connect to another trial, researcher, or #tag…</option>' + optGroups + "</select>" +
        resultHtml + "</div>";
    };

    if (sel.kind === "trial") {
      const p = sel.meta;
      const shortKind = category(p) === "diet" ? "Diet RCT" : category(p) === "cohort" ? "Cohort study" : "Field trial";
      kicker.textContent = shortKind + (p.start_year ? " · " + p.start_year : "");
      const pinned = pinnedCompare.includes(p.id);
      const findings = atlas.evidence.filter((e) => e.project_id === p.id);
      const archAll = publicationsByProject.get(p.id) || [];
      const archCataloged = archAll.filter((x) => x.status !== "pending").length;
      const archPending = archAll.filter((x) => x.status === "pending").length;
      const totalPaperCount = archCataloged || findings.length;
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(p.name) + "</div>" +
        '<p class="net-ins-sub">' + esc(p.city + ", " + p.country + " · " + p.period) + "</p></div>" +
        '<div class="net-ins-kpis">' +
        '<div class="net-kpi"><strong>' + sel.degree + '</strong><span>Backlinks</span></div>' +
        '<div class="net-kpi"><strong>' + totalPaperCount + '</strong><span>Papers</span></div>' +
        '<div class="net-kpi"><strong>' + (p.start_year || "—") + '</strong><span>Started</span></div></div>' +
        '<p class="meta">' + esc(p.focus) + "</p>" +
        (archPending ? '<p class="meta"><em>Includes ' + archCataloged + " cataloged papers (1983–2026) plus " + archPending + " forthcoming 2026 records pending details in the Atlas dossier.</em></p>" : "") +
        backlinksSec("Papers & findings", byKind("paper")) +
        backlinksSec("Researchers & co-authors", byKind("researcher")) +
        backlinksSec("Institutions", byKind("institution")) +
        backlinksSec("Concepts & #tags", byKind("tag")) +
        backlinksSec("Linked trials", byKind("trial")) +
        '<div class="net-ins-actions">' +
        (p.page_url ? '<a class="solid-link" href="' + esc(p.page_url) + '">Full trial page →</a>' : "") +
        '<button type="button" class="' + (p.page_url ? "ghost-link" : "solid-link") + '" data-jump-atlas="' + esc(p.id) + '">Atlas dossier</button>' +
        '<button type="button" class="pin-mini-btn' + (pinned ? " pinned" : "") + '" data-pin-compare="' + esc(p.id) + '">' + (pinned ? "Pinned ✓" : "+ Compare") + "</button></div>";
    } else if (sel.kind === "paper" && sel.isArchive) {
      const pub = sel.meta;
      const p = projects.get(pub.project_id);
      const st = pubStatusMeta(pub);
      kicker.textContent = pub.doc_type + (pub.year ? " · " + pub.year : "");
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(pub.title) + "</div>" +
        '<p class="net-ins-sub">' + esc(p.name + (pub.catalog_id ? " · Catalog #" + pub.catalog_id : "")) + "</p></div>" +
        '<div class="method-strip">' +
        '<span class="pub-type-badge ' + pubTypeBadgeClass(pub.doc_type) + '">' + esc(pub.doc_type) + "</span>" +
        '<span class="pub-status-badge ' + st.cls + '" style="margin-left:0">' + esc(st.label) + "</span>" +
        (pub.crops?.length ? '<span class="method-pill">Crops: ' + esc(pub.crops.join(", ")) + "</span>" : "") +
        "</div>" +
        (pub.authors?.length ? '<p class="meta"><strong>Authors:</strong> ' + esc(pub.authors.join("; ")) + "</p>" : "") +
        (pub.venue ? '<p class="meta"><strong>Published in:</strong> <em>' + esc(pub.venue) + "</em></p>" : "") +
        (pub.outcome ? '<p class="meta"><strong>Outcome measured:</strong> ' + esc(pub.outcome) + "</p>" : "") +
        (pub.finding
          ? '<p class="finding-prose" style="font-size:.88rem">' + esc(pub.finding) + "</p>"
          : '<p class="meta" style="font-style:italic">Catalog entry indexed from Rodale FST bibliography — full-text finding pending verification.</p>') +
        '<div class="net-ins-actions">' +
        (pub.url ? '<a class="trial-jump-chip" href="' + safeUrl(pub.url) + '" target="_blank" rel="noopener">' + (pub.doi ? "Open DOI" : "Source") + " ↗</a>" : "") +
        '<button type="button" class="copy-btn" data-copy-pub-apa="' + esc(pub.id) + '">Copy APA</button>' +
        '<button type="button" class="copy-btn" data-copy-pub-bib="' + esc(pub.id) + '">Copy BibTeX</button></div>' +
        backlinksSec("Parent trial", byKind("trial")) +
        backlinksSec("Co-authors & researchers", byKind("researcher")) +
        backlinksSec("Concepts & #tags", byKind("tag")) +
        backlinksSec("Institutions", byKind("institution"));
    } else if (sel.kind === "paper") {
      const ev = sel.meta;
      const p = projects.get(ev.project_id);
      const s = sources.get(ev.source_id);
      const lp = sel.linkedPub || pubByEvidenceId.get(ev.id);
      const est = formatEstimate(ev);
      kicker.textContent = "Primary finding · " + (ev.year || "");
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(lp?.title || s?.title || ev.outcome) + "</div>" +
        '<p class="net-ins-sub">' + esc(p.name + " · " + ev.outcome_domain) + "</p></div>" +
        (est ? '<div><span class="estimate-badge' + (ev.estimate < 0 ? " neg" : "") + '">' + esc(est) + "</span></div>" : "") +
        methodPillsHtml(ev) +
        (lp?.authors?.length ? '<p class="meta"><strong>Authors:</strong> ' + esc(lp.authors.join("; ")) + "</p>" : "") +
        (lp?.venue ? '<p class="meta"><strong>Published in:</strong> <em>' + esc(lp.venue) + "</em></p>" : "") +
        '<p class="finding-prose" style="font-size:.88rem">' + esc(ev.finding) + "</p>" +
        '<p class="meta"><strong>Limits:</strong> ' + esc(ev.limitation) + "</p>" +
        '<div class="net-ins-actions">' +
        (s?.url ? '<a class="trial-jump-chip" href="' + safeUrl(s.url) + '" target="_blank" rel="noopener">Source' + (s?.doi ? " (DOI)" : "") + " ↗</a>" : "") +
        '<button type="button" class="copy-btn" data-copy-apa="' + esc(ev.id) + '">Copy APA</button>' +
        '<button type="button" class="copy-btn" data-copy-bib="' + esc(ev.id) + '">Copy BibTeX</button></div>' +
        backlinksSec("Parent trial", byKind("trial")) +
        backlinksSec("Concepts & #tags", byKind("tag")) +
        backlinksSec("Researchers & co-authors", byKind("researcher"));
    } else if (sel.kind === "researcher" && sel.archiveAuthor) {
      const st = sel.meta;
      const years = st.papers.map((x) => x.year).filter(Boolean);
      const yrSpan = years.length ? Math.min(...years) + (Math.max(...years) !== Math.min(...years) ? "–" + Math.max(...years) : "") : "—";
      const trialList = [...st.projectIds].map((pid) => projects.get(pid)).filter(Boolean);
      kicker.textContent = "Co-author · Archive";
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(st.name) + "</div>" +
        '<p class="net-ins-sub">' + esc(trialList.map((p) => p.name).join(" · ")) + "</p></div>" +
        '<div class="net-ins-kpis">' +
        '<div class="net-kpi"><strong>' + st.papers.length + '</strong><span>Papers</span></div>' +
        '<div class="net-kpi"><strong>' + esc(yrSpan) + '</strong><span>Span</span></div>' +
        '<div class="net-kpi"><strong>' + sel.degree + '</strong><span>Links</span></div></div>' +
        backlinksSec("Indexed publications", byKind("paper")) +
        backlinksSec("Co-authors", byKind("researcher")) +
        (trialList.length
          ? '<div class="net-ins-actions">' + trialList.map((p) =>
              '<button type="button" class="solid-link" data-jump-atlas="' + esc(p.id) + '">Open ' + esc(trimText(p.name, 24)) + " →</button>"
            ).join("") + "</div>"
          : "");
    } else if (sel.kind === "researcher") {
      const person = sel.meta;
      kicker.textContent = "Researcher";
      const credits = atlas.contributions.filter((c) => c.researcher_id === person.id);
      const insts = unique(credits.map((c) => c.institution));
      const collabMap = slice.pairs.get(person.id);
      const collabs = collabMap ? [...collabMap.keys()].map((id) => people.get(id)).filter(Boolean) : [];
      const peers = suggestCrossSitePeers(person.id);
      const authoredPubs = (atlas.publications || []).filter((pub) => (pub.researcher_ids || []).includes(person.id));
      const bridgeTrials = unique(authoredPubs.map((pub) => pub.project_id).filter((pid) => !credits.some((c) => c.project_id === pid)));
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(person.name) + "</div>" +
        '<p class="net-ins-sub">' + esc(insts.join(" · ")) + "</p>" +
        (person.orcid ? '<div style="margin-top:6px"><a class="orcid-badge" href="https://orcid.org/' + esc(person.orcid) + '" target="_blank" rel="noopener">ORCID ' + esc(person.orcid) + " ↗</a></div>" : "") +
        "</div>" +
        '<div class="net-ins-sec"><h4>Credited trials</h4>' +
        credits.map((c) => {
          const p = projects.get(c.project_id);
          return '<div class="net-hub-row" style="cursor:default"><span><strong>' + esc(p.name) + "</strong><small>" + esc(c.role + " · " + p.country) + '</small></span>' +
            '<button type="button" class="trial-jump-chip" data-jump-atlas="' + esc(p.id) + '">Atlas ↗</button></div>';
        }).join("") + "</div>" +
        (bridgeTrials.length
          ? '<div class="net-ins-sec"><h4>Cross-trial publication bridges</h4>' +
            '<p class="meta">Co-authored <strong>' + countLabel(authoredPubs.length, "archived publication") + "</strong> on " +
            esc(bridgeTrials.map((pid) => projects.get(pid)?.name).join(", ")) + ".</p></div>"
          : "") +
        backlinksSec("Indexed papers & findings", byKind("paper")) +
        backlinksSec("Connected trials & institutions", [...byKind("trial"), ...byKind("institution")]) +
        (collabs.length
          ? '<div class="net-ins-sec"><h4>Documented team (shared_projects)</h4><div class="net-chip-list">' +
            collabs.map((co) => '<button type="button" class="net-node-chip" data-net-select="r:' + esc(co.id) + '">' + esc(co.name) + "</button>").join("") + "</div></div>"
          : "") +
        (peers.length
          ? '<div class="net-ins-sec"><h4>Thematic cross-site peers</h4><div class="net-chip-list">' +
            peers.map((pr) => '<button type="button" class="net-node-chip peer" data-net-select="r:' + esc(pr.person.id) + '" title="Shared themes: ' + esc(pr.shared.join(", ")) + '">' + esc(pr.person.name) + " · " + esc(pr.country) + "</button>").join("") +
            '</div><p class="meta">Different site, shared practices &amp; outcome domains.</p></div>'
          : "");
    } else if (sel.kind === "institution") {
      const inst = sel.meta;
      kicker.textContent = "Institution hub";
      const resList = [...inst.researchers].map((id) => people.get(id)).sort((a, b) => a.name.localeCompare(b.name));
      const projList = [...inst.projects].map((id) => projects.get(id)).sort((a, b) => a.name.localeCompare(b.name));
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(inst.name) + "</div>" +
        '<p class="net-ins-sub">' + esc([...inst.countries].join(" · ")) + "</p></div>" +
        '<div class="net-ins-kpis">' +
        '<div class="net-kpi"><strong>' + resList.length + '</strong><span>Researchers</span></div>' +
        '<div class="net-kpi"><strong>' + projList.length + '</strong><span>Trials</span></div>' +
        '<div class="net-kpi"><strong>' + sel.degree + '</strong><span>Links</span></div></div>' +
        backlinksSec("Affiliated researchers", byKind("researcher")) +
        backlinksSec("Trials & studies", byKind("trial")) +
        backlinksSec("Institutional reports", byKind("paper"));
    } else if (sel.kind === "tag") {
      kicker.textContent = "Concept #tag";
      body.innerHTML =
        '<div><div class="net-ins-title">' + esc(sel.label) + "</div>" +
        '<p class="net-ins-sub">' + countLabel(sel.degree, "linked trial or paper") + " across the atlas.</p></div>" +
        backlinksSec("Linked papers & findings", byKind("paper")) +
        backlinksSec("Linked trials", byKind("trial"));
    }

    const pathBox = renderPathBoxHtml(sel);
    if (pathBox) {
      body.insertAdjacentHTML("beforeend", pathBox);
      $("net-path-target")?.addEventListener("change", (e) => setNetPathTarget(e.target.value));
      $("net-path-clear")?.addEventListener("click", () => clearNetPath(true));
    }
  }

  function renderNetLegend() {
    const g = netState.groups;
    const parts = [];
    if (g.trial) parts.push('<span><i class="net-dot-swatch" style="background:#2563eb"></i>Field trial</span><span><i class="net-dot-swatch" style="background:#d94e28"></i>Diet RCT</span><span><i class="net-dot-swatch" style="background:#5b5bd6"></i>Cohort</span>');
    if (g.paper || g.archive) parts.push('<span><i class="net-dot-swatch" style="background:#d97706"></i>Paper / finding</span>');
    if (g.archive) parts.push('<span><i class="net-dot-swatch" style="background:#fffbeb;border:1.5px dashed #d97706"></i>Title only</span>');
    if (g.institution) parts.push('<span><i class="net-dot-swatch" style="background:#7c3aed"></i>Institution</span>');
    if (g.researcher) parts.push('<span><i class="net-dot-swatch" style="background:#0284c7"></i>ORCID</span><span><i class="net-dot-swatch" style="background:#475569"></i>Researcher</span>');
    if (g.tag) parts.push('<span><i class="net-dot-swatch" style="background:#0f766e"></i>#Concept</span>');
    $("net-canvas-legend").innerHTML = parts.join("");
  }

  function renderNetworkGraph() {
    const slice = netState.slice;
    const { nodes, edges, nodeMap } = buildKnowledgeGraph(slice);

    netState.nodes = nodes;
    netState.edges = edges;
    netState.nodeById = nodeMap;
    netState.neighbors = new Map(nodes.map((n) => [n.id, new Set()]));
    for (const e of edges) {
      netState.neighbors.get(e.from)?.add(e.to);
      netState.neighbors.get(e.to)?.add(e.from);
    }
    if (netState.selectedId && !nodeMap.has(netState.selectedId)) {
      netState.selectedId = null;
      netState.scope = "global";
      clearNetPath(false);
    } else if (netState.pathTargetId && (!netState.selectedId || !nodeMap.has(netState.pathTargetId))) {
      clearNetPath(false);
    }

    // Pre-warm physics synchronously so graph opens in a balanced Obsidian constellation, then continues gently alive
    netState.alpha = 0.95;
    stepKnowledgePhysics(95);
    netState.alpha = 0.24;

    renderNetLegend();
    updateCanvasMetaReadout();
    bindNetworkCanvasEvents();
    renderNetInspector();
    fitNetworkGraph(false);
    kickNetLoop();
  }

  function focusNodeInGraph(nodeId) {
    if (nodeId.startsWith("inst:") && !netState.groups.institution) {
      netState.groups.institution = true; syncGroupCheckboxes(); renderNetworkGraph();
    } else if ((nodeId.startsWith("r:") || nodeId.startsWith("co:")) && !netState.groups.researcher) {
      netState.groups.researcher = true; syncGroupCheckboxes(); renderNetworkGraph();
    } else if (nodeId.startsWith("p:") && !netState.groups.trial) {
      netState.groups.trial = true; syncGroupCheckboxes(); renderNetworkGraph();
    } else if (nodeId.startsWith("pub:") && !netState.groups.archive) {
      netState.groups.archive = true; syncGroupCheckboxes(); renderNetworkGraph();
    }
    if (netState.nodeById.has(nodeId)) {
      selectNetNode(nodeId, true);
      $("net-stage")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function toggleNetTimelapse(forceState) {
    const active = forceState != null ? forceState : !netState.timelapse.active;
    netState.timelapse.active = active;
    $("net-timelapse-bar").hidden = !active;
    $("net-timelapse-btn").setAttribute("aria-pressed", String(active));
    if (active) {
      netState.timelapse.year = 1978;
      netState.timelapse.playing = true;
      netState.timelapse.lastTick = 0;
      $("net-timelapse-slider").max = String(reviewedYear);
      $("net-timelapse-slider").value = "1978";
      $("net-timelapse-year").textContent = "1978";
      $("net-tl-play").textContent = "❚❚";
      updateCanvasMetaReadout();
      kickNetLoop(0.3);
    } else {
      netState.timelapse.playing = false;
      netState.timelapse.year = reviewedYear;
      updateCanvasMetaReadout();
      kickNetLoop(0.2);
    }
  }

  function renderNetworkDirectory() {
    const slice = netState.slice;
    const byPerson = new Map();
    for (const c of slice.contribs) {
      if (!byPerson.has(c.researcher_id)) byPerson.set(c.researcher_id, []);
      byPerson.get(c.researcher_id).push(c);
    }

    if (netState.dirMode === "institutions") {
      const insts = [...slice.instMap.values()].sort(
        (a, b) => (b.researchers.size + b.projects.size) - (a.researchers.size + a.projects.size) || a.name.localeCompare(b.name)
      );
      $("net-dir-count").textContent = countLabel(insts.length, "institution");
      $("network-directory").innerHTML = insts.map((inst) => {
        const resNames = [...inst.researchers].map((id) => people.get(id)?.name).filter(Boolean).sort();
        const trialChips = [...inst.projects].map((pid) => {
          const p = projects.get(pid);
          return '<button type="button" class="trial-jump-chip" data-jump-atlas="' + esc(pid) + '">' + esc(p.name) + "</button>";
        }).join("");
        const partners = [...inst.partners].map((ik) => slice.instMap.get(ik)?.name).filter(Boolean).sort();
        return '<article class="person-card">' +
          '<div class="person-card-top"><div class="person-name">' + esc(inst.name) + "</div>" +
          '<span class="net-hub-count">' + inst.researchers.size + "r · " + inst.projects.size + "t</span></div>" +
          '<div class="person-inst">' + esc([...inst.countries].join(" · ")) + "</div>" +
          '<div class="person-role"><strong>Indexed researchers:</strong> ' + esc(resNames.join(", ")) + "</div>" +
          '<div class="person-links">' + trialChips + "</div>" +
          '<div class="person-collabs"><span>' +
          (partners.length ? "<strong>Partner institutions:</strong> " + esc(partners.join(", ")) : "Standalone institutional hub in current filter.") +
          '</span><button type="button" class="copy-btn" data-net-focus-graph="' + esc(inst.id) + '">Focus hub</button></div></article>';
      }).join("") || '<p class="empty">No institutions match these filters.</p>';
      return;
    }

    const filteredPeople = slice.researcherIds
      .map((id) => people.get(id))
      .sort((a, b) => (Boolean(b.orcid) - Boolean(a.orcid)) || a.name.localeCompare(b.name));
    $("net-dir-count").textContent = countLabel(filteredPeople.length, "researcher");

    $("network-directory").innerHTML = filteredPeople.map((person) => {
      const credits = byPerson.get(person.id)?.length
        ? byPerson.get(person.id)
        : atlas.contributions.filter((c) => c.researcher_id === person.id);
      const insts = unique(credits.map((c) => c.institution));
      const roles = unique(credits.map((c) => c.role));
      const trialChips = unique(credits.map((c) => c.project_id)).map((pid) => {
        const p = projects.get(pid);
        return '<button type="button" class="trial-jump-chip" data-jump-atlas="' + esc(pid) + '">' + esc(p.name) + " (" + esc(p.country) + ")</button>";
      }).join("");
      const pubCount = slice.publications.filter((pub) => (pub.researcher_ids || []).includes(person.id)).length;
      const collabMap = slice.pairs.get(person.id);
      const collabNames = collabMap ? [...collabMap.keys()].map((id) => people.get(id)?.name).filter(Boolean).sort() : [];
      const signals = Array.isArray(person.collaboration_signals) && person.collaboration_signals.length
        ? '<div class="method-strip">' + person.collaboration_signals.map((sig) => '<span class="method-pill esm-yes">' + esc(sig) + "</span>").join("") + "</div>"
        : "";

      return '<article class="person-card" id="person-' + esc(person.id) + '">' +
        '<div class="person-card-top">' +
        '<div class="person-name">' + esc(person.name) + "</div>" +
        (person.orcid ? '<a class="orcid-badge" href="https://orcid.org/' + esc(person.orcid) + '" target="_blank" rel="noopener">ORCID ' + esc(person.orcid) + " ↗</a>" : "") +
        "</div>" +
        '<div class="person-inst">' + esc(insts.join(" · ")) + "</div>" +
        '<div class="person-role">' + esc(roles.join(" · ")) +
        (credits[0]?.source_id ? " · " + sourceLink(credits[0].source_id, "Source") : "") +
        (pubCount ? " · <strong>" + countLabel(pubCount, "archived FST paper") + "</strong>" : "") + "</div>" +
        signals +
        '<div class="person-links">' + trialChips + "</div>" +
        '<div class="person-collabs"><span>' +
        (collabNames.length
          ? "<strong>Documented project team (shared_projects):</strong> " + esc(collabNames.join(", "))
          : (pubCount ? "Linked via published Rodale FST co-authorship." : "Indexed via published trial credit · No co-indexed team member on this trial yet.")) +
        '</span><button type="button" class="copy-btn" data-net-focus-graph="r:' + esc(person.id) + '">Focus in graph</button></div></article>';
    }).join("") || '<p class="empty">No researchers match those filters.</p>';
  }

  function exportNetworkCSV() {
    const { visEdges } = getActiveGraphSubset();
    if (!visEdges.length) return;
    const cols = ["source_id", "source_label", "source_type", "target_id", "target_label", "target_type", "edge_kind", "relation", "weight", "project_id", "source_url"];
    const cell = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const rows = [
      cols.join(","),
      ...visEdges.map((e) => {
        const a = netState.nodeById.get(e.from), b = netState.nodeById.get(e.to);
        return [
          e.from, a?.label || "", a?.kind || "",
          e.to, b?.label || "", b?.kind || "",
          e.kind, e.relation, e.weight || 1, e.projectId || "", e.sourceUrl || "",
        ].map(cell).join(",");
      }),
    ];
    const blob = new Blob([rows.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `organic-atlas-knowledge-graph-${netState.lens}-edges.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportNetworkJSON() {
    const { visNodes, visEdges } = getActiveGraphSubset();
    const payload = {
      lens: netState.lens,
      reviewed_on: atlas.reviewed_on,
      nodes: visNodes.map(({ id, kind, label, degree, year }) => ({ id, kind, label, degree, year })),
      edges: visEdges.map(({ from, to, kind, relation, weight, projectId, sourceUrl }) => ({ from, to, kind, relation, weight, projectId: projectId || null, sourceUrl: sourceUrl || null })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `organic-atlas-knowledge-graph-${netState.lens}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderNetworkView() {
    netState.slice = getFilteredNetworkSlice();
    const s = netState.slice;
    const orcidCount = s.researcherIds.filter((id) => people.get(id)?.orcid).length;
    const uniquePaperCount = s.evidenceList.length +
      s.publications.filter((pub) => !pub.evidence_id || !s.evidenceList.some((e) => e.id === pub.evidence_id)).length;
    $("network-stats").textContent =
      countLabel(s.projectIds.length, "trial") + " · " + countLabel(uniquePaperCount, "paper") + " · " +
      countLabel(s.researcherIds.length, "researcher") + " · " + countLabel(s.instMap.size, "institution") + " · " +
      countLabel(orcidCount, "ORCID");
    renderNetworkGraph();
    renderNetworkDirectory();
  }

  // =========================================================
  // VIEW 5: IN-BROWSER DOI-POWERED STUDY & EVIDENCE BUILDER
  // =========================================================
  const BUILDER_IDS = [
    "doi-input", "b-source-title", "b-year", "b-project-name", "b-design",
    "b-authors", "b-institution", "b-orcid", "b-city", "b-country", "b-lat", "b-lng",
    "b-domain", "b-outcome", "b-exposure", "b-comparator", "b-measure", "b-estimate",
    "b-unit", "b-ci", "b-depth", "b-esm", "b-transition", "b-nutrient", "b-collab-signal",
    "b-finding", "b-limitation",
  ];

  function normalizeDoi(raw) {
    return String(raw || "").trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .trim();
  }

  function reconstructOpenAlexAbstract(inv) {
    if (!inv || typeof inv !== "object") return "";
    const words = [];
    for (const [token, positions] of Object.entries(inv)) {
      if (!Array.isArray(positions)) continue;
      for (const pos of positions) words[pos] = token;
    }
    return words.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }

  function stripXmlTags(text) {
    return String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  function extractAbstractClues(text) {
    if (!text) return [];
    const clues = [];
    const pcts = text.match(/[+-]?\d+(?:\.\d+)?\s*(?:to|–|-)?\s*(?:\d+(?:\.\d+)?)?\s*%/g) || [];
    const depths = text.match(/\b\d+\s*[–-]\s*\d+\s*cm\b|\b\d+\s*cm\b/gi) || [];
    const ratios = text.match(/\b(?:HR|OR|RR|GMR)\s*[=:]?\s*\d+\.\d+/gi) || [];
    const yrs = text.match(/\b\d{1,2}[- ]year\b/gi) || [];
    for (const m of [...yrs, ...pcts, ...depths, ...ratios]) {
      const cleaned = m.replace(/\s+/g, " ").trim();
      if (!clues.includes(cleaned)) clues.push(cleaned);
    }
    return clues.slice(0, 6);
  }

  function showAbstractBox(abstractText) {
    const clean = stripXmlTags(abstractText);
    if (!clean) {
      $("doi-abstract-box").hidden = true;
      return;
    }
    $("doi-abstract-text").textContent = clean;
    const clues = extractAbstractClues(clean);
    $("doi-clues").textContent = clues.length
      ? "Numbers spotted in abstract: " + clues.join(" · ") + " (verify before entering)"
      : "Verify exposure, comparator, depth, and estimates from the paper before entering.";
    $("doi-abstract-box").hidden = false;
  }

  async function fetchJsonWithTimeout(url, ms = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchDoiMetadata(rawInput) {
    const doi = normalizeDoi(rawInput);
    const status = $("doi-status");
    status.className = "doi-status";
    if (!/^10\.\d{4,9}\/\S+$/i.test(doi)) {
      status.className = "doi-status err";
      status.textContent = "Please enter a valid DOI (e.g., 10.1126/science.1071148).";
      return;
    }
    $("doi-input").value = doi;
    status.textContent = "Querying Crossref & OpenAlex for doi:" + doi + "…";
    $("doi-fetch-btn").disabled = true;

    try {
      const [crRes, oaRes] = await Promise.allSettled([
        fetchJsonWithTimeout("https://api.crossref.org/works/" + encodeURIComponent(doi)),
        fetchJsonWithTimeout("https://api.openalex.org/works/https://doi.org/" + encodeURIComponent(doi)),
      ]);

      const cr = crRes.status === "fulfilled" ? crRes.value?.message : null;
      const oa = oaRes.status === "fulfilled" ? oaRes.value : null;

      if (!cr && !oa) {
        if (doi.toLowerCase() === SAMPLE_DOI) {
          applyDoiFields(SAMPLE_DOI_FALLBACK);
          status.className = "doi-status ok";
          status.textContent = "Loaded verified sample metadata for Science (2002) (live Crossref/OpenAlex unreachable from this network). Now complete Section 2 with verified evidence.";
          return;
        }
        status.className = "doi-status err";
        status.textContent = "Could not reach Crossref or OpenAlex for this DOI (network restriction or unknown DOI). You can still complete the fields manually below.";
        return;
      }

      const title = cr?.title?.[0] || oa?.display_name || "";
      const journal = cr?.["container-title"]?.[0] || oa?.primary_location?.source?.display_name || "";
      const year =
        cr?.issued?.["date-parts"]?.[0]?.[0] ||
        cr?.["published-print"]?.["date-parts"]?.[0]?.[0] ||
        cr?.["published-online"]?.["date-parts"]?.[0]?.[0] ||
        oa?.publication_year || "";

      const crAuthors = (cr?.author || []).map((a) => [a.given, a.family].filter(Boolean).join(" ").trim()).filter(Boolean);
      const oaAuthors = (oa?.authorships || []).map((a) => a.author?.display_name).filter(Boolean);
      const authors = crAuthors.length ? crAuthors : oaAuthors;

      const crInst = (cr?.author || []).map((a) => a.affiliation?.[0]?.name).find(Boolean) || "";
      const oaInst = (oa?.authorships || []).map((a) => a.institutions?.[0]?.display_name).find(Boolean) || "";
      const institution = oaInst || crInst;

      const rawOrcid =
        (cr?.author || []).map((a) => a.ORCID).find(Boolean) ||
        (oa?.authorships || []).map((a) => a.author?.orcid).find(Boolean) || "";
      const orcid = rawOrcid ? rawOrcid.replace(/^https?:\/\/orcid\.org\//i, "").trim() : "";

      const abstractText = reconstructOpenAlexAbstract(oa?.abstract_inverted_index) || stripXmlTags(cr?.abstract || "");

      applyDoiFields({ doi, title, journal, year, authors, institution, orcid, abstract: abstractText });
      const fetchedFrom = [cr ? "Crossref" : null, oa ? "OpenAlex" : null].filter(Boolean).join(" + ");
      status.className = "doi-status ok";
      status.textContent = "Auto-filled bibliographic metadata from " + fetchedFrom +
        (abstractText ? " (including open abstract)." : " (no open abstract returned).") +
        " Verify and complete Section 2 for the Evidence layer.";
    } finally {
      $("doi-fetch-btn").disabled = false;
    }
  }

  function applyDoiFields(data) {
    const leadLast = data.authors?.[0] ? data.authors[0].split(/\s+/).slice(-1)[0] : "";
    const citationLabel = leadLast
      ? `${leadLast}${data.authors.length > 1 ? " et al." : ""} · ${data.title}${data.journal ? " (" + data.journal + ")" : ""}`
      : data.title;
    if (citationLabel) $("b-source-title").value = citationLabel;
    if (data.year) $("b-year").value = String(data.year);
    if (data.authors?.length) $("b-authors").value = data.authors.slice(0, 4).join("; ");
    if (data.institution) $("b-institution").value = data.institution;
    if (data.orcid) $("b-orcid").value = data.orcid;
    showAbstractBox(data.abstract || "");
    updateBuilderPreview();
  }

  function updateBuilderPreview() {
    const doi = normalizeDoi($("doi-input").value);
    const sourceTitle = $("b-source-title").value.trim() || "Author et al. · Study title";
    const year = $("b-year").value ? Number($("b-year").value) : null;
    const projectName = $("b-project-name").value.trim() || "Unnamed Organic Trial";
    const projectId = slugify(projectName) || "new-trial";
    const design = $("b-design").value;
    const authorList = $("b-authors").value.split(/[;,]+/).map((s) => s.trim()).filter(Boolean);
    const institution = $("b-institution").value.trim() || null;
    const orcid = $("b-orcid").value.trim() || null;
    const city = $("b-city").value.trim() || null;
    const country = $("b-country").value.trim() || null;
    const lat = $("b-lat").value !== "" ? Number($("b-lat").value) : null;
    const lng = $("b-lng").value !== "" ? Number($("b-lng").value) : null;

    const domain = $("b-domain").value;
    const outcome = $("b-outcome").value.trim() || null;
    const exposure = $("b-exposure").value.trim() || null;
    const comparator = $("b-comparator").value.trim() || null;
    const measure = $("b-measure").value.trim() || null;
    const estimate = $("b-estimate").value !== "" ? Number($("b-estimate").value) : null;
    const unit = $("b-unit").value.trim() || null;
    const ciParts = $("b-ci").value.split(/[,\s–-]+/).map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n));
    const depth = $("b-depth").value.trim() || null;
    const esmVal = $("b-esm").value;
    const esm = esmVal === "true" ? true : esmVal === "false" ? false : null;
    const transition = $("b-transition").value || null;
    const nutrient = $("b-nutrient").value.trim() || null;
    const collabSignal = $("b-collab-signal").value.trim();
    const finding = $("b-finding").value.trim() || null;
    const limitation = $("b-limitation").value.trim() || null;

    const srcId = projectId + "-" + (year || "paper");
    const sourceUrl = doi ? "https://doi.org/" + doi : "";

    const preview = {
      schema_version: 3,
      source: {
        id: srcId,
        title: sourceTitle,
        url: sourceUrl || "https://...",
        doi: doi || null,
      },
      project: {
        id: projectId,
        name: projectName,
        design,
        city,
        country,
        lat,
        lng,
        nutrient_source: nutrient,
        control_arm: comparator,
        sources: [srcId],
      },
      researchers: (authorList.length ? authorList : ["Lead Researcher"]).map((name, idx) => ({
        id: slugify(name) || "researcher-" + (idx + 1),
        name,
        orcid: idx === 0 ? orcid : null,
        institution,
        collaboration_signals: idx === 0 && collabSignal ? [collabSignal] : [],
      })),
      evidence: [
        {
          id: projectId + "-e1",
          project_id: projectId,
          source_id: srcId,
          year,
          outcome_domain: domain,
          exposure,
          comparator,
          outcome,
          measure,
          estimate,
          unit,
          ci95_low: ciParts.length >= 2 ? ciParts[0] : null,
          ci95_high: ciParts.length >= 2 ? ciParts[1] : null,
          sampling_depth_cm: depth,
          esm_standardized: esm,
          transition_status: transition,
          finding,
          limitation,
        },
      ],
    };

    const jsonText = JSON.stringify(preview, null, 2);
    $("builder-json").textContent = jsonText;

    const cfg = window.ATLAS_CONFIG || {};
    const repo = cfg.githubRepo || "Saurav12das/organic-research-atlas";
    const ghUrl = new URL("https://github.com/" + repo + "/issues/new");
    ghUrl.searchParams.set("template", "add-researcher.yml");
    ghUrl.searchParams.set("title", "Atlas record — " + projectName);
    ghUrl.searchParams.set("kind", collabSignal ? "Submit my own network profile" : "Index a published project or paper");
    ghUrl.searchParams.set("person", [authorList.join("; "), institution, orcid ? "ORCID " + orcid : ""].filter(Boolean).join(" · "));
    ghUrl.searchParams.set("project", projectName + " (" + design + ")");
    ghUrl.searchParams.set("location", [city, country, lat != null && lng != null ? `(${lat}, ${lng})` : ""].filter(Boolean).join(", "));
    ghUrl.searchParams.set("context", [
      "Design: " + design,
      nutrient ? "Nutrient source: " + nutrient : null,
      comparator ? "Control arm: " + comparator : null,
      depth ? "Sampling depth: " + depth : null,
      esm !== null ? "ESM standardized: " + (esm ? "Yes" : "No") : null,
      transition ? "Transition status: " + transition : null,
      collabSignal ? "Opt-in collaboration signal: " + collabSignal : null,
    ].filter(Boolean).join("\n"));
    ghUrl.searchParams.set("source", [sourceTitle, sourceUrl].filter(Boolean).join("\n"));
    ghUrl.searchParams.set("finding", [
      outcome ? `Outcome (${domain}): ${outcome}` : null,
      estimate != null ? `Estimate: ${estimate}${unit ? " " + unit : ""}${measure ? " (" + measure + ")" : ""}${ciParts.length >= 2 ? " [95% CI " + ciParts[0] + "–" + ciParts[1] + "]" : ""}` : null,
      finding ? "Finding: " + finding : null,
      limitation ? "Limitation: " + limitation : null,
    ].filter(Boolean).join("\n"));
    $("builder-gh-link").href = ghUrl.toString();
  }

  function initBuilder() {
    for (const id of BUILDER_IDS) {
      const el = $(id);
      if (!el) continue;
      el.addEventListener("input", updateBuilderPreview);
      el.addEventListener("change", updateBuilderPreview);
    }
    $("doi-fetch-btn").addEventListener("click", () => fetchDoiMetadata($("doi-input").value));
    $("doi-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); fetchDoiMetadata($("doi-input").value); }
    });
    $("doi-sample-btn").addEventListener("click", () => {
      $("doi-input").value = SAMPLE_DOI;
      $("b-project-name").value = "DOK trial";
      $("b-city").value = "Therwil";
      $("b-country").value = "Switzerland";
      $("b-lat").value = "47.50";
      $("b-lng").value = "7.54";
      $("b-domain").value = "Crop yield";
      $("b-outcome").value = "Mean arable crop yield across rotation";
      $("b-exposure").value = "Organic (biodynamic & bio-organic with manure)";
      $("b-comparator").value = "Conventional with mineral fertilizer & synthetic pesticides";
      $("b-measure").value = "Percent difference";
      $("b-estimate").value = "-20";
      $("b-unit").value = "%";
      $("b-depth").value = "0–20 cm";
      $("b-esm").value = "false";
      $("b-transition").value = "Mature (>=5 yrs)";
      $("b-nutrient").value = "Composted / stacked cattle manure & slurry";
      $("b-finding").value = "Over 21 years, organic crop yields averaged 20% lower while fertilizer/energy inputs dropped 34–53% and pesticide inputs dropped 97%.";
      $("b-limitation").value = "Yield gap varied strongly by crop (e.g., potatoes vs. winter wheat) under Central European temperate conditions.";
      updateBuilderPreview();
      fetchDoiMetadata(SAMPLE_DOI);
    });
    $("builder-copy-json").addEventListener("click", () => {
      copyTextFeedback($("builder-copy-json"), $("builder-json").textContent);
    });
    updateBuilderPreview();
  }

  // =========================================================
  // FILTERS, GUIDED LENSES & URL SYNC
  // =========================================================
  function updateRegionFilter(preserveValue = true) {
    const country = $("country").value;
    const prev = preserveValue ? $("region").value : "";
    const regions = country ? unique(atlas.projects.filter((p) => p.country === country).map((p) => p.region)) : [];
    $("region-filter").hidden = regions.length === 0;
    const isUS = country === "United States";
    $("region-label").textContent = isUS ? "U.S. state" : "Region";
    $("region").replaceChildren(
      new Option(isUS ? "All states" : "All regions", ""),
      ...regions.map((r) => new Option(r, r))
    );
    $("region").value = regions.includes(prev) ? prev : "";
  }

  function updateMoreBadge() {
    const activeCount = moreFilterIds.filter((id) => Boolean($(id).value)).length;
    $("more-badge").hidden = activeCount === 0;
    $("more-badge").textContent = String(activeCount);
  }

  function setActiveGuide(guideName) {
    document.querySelectorAll(".guide-pill").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.guide === guideName))
    );
  }

  function setLayerCheckbox(id, key, checked) {
    layerState[key] = checked;
    $(id).checked = checked;
  }

  function applyGuide(guideName) {
    clearFilters();
    setActiveGuide(guideName);
    const padL = window.innerWidth > 860 && railOpen ? 420 : 40;
    if (guideName === "all") {
      setLayerCheckbox("layer-climate", "climate", false);
      setLayerCheckbox("layer-longevity", "longevity", false);
      setLayerCheckbox("layer-networks", "networks", false);
      applyFilters(true);
    } else if (guideName === "long-term") {
      $("min_age").value = "20";
      setLayerCheckbox("layer-longevity", "longevity", true);
      setLayerCheckbox("layer-networks", "networks", true);
      setLayerCheckbox("layer-climate", "climate", false);
      applyFilters(true);
    } else if (guideName === "europe") {
      setLayerCheckbox("layer-longevity", "longevity", true);
      setLayerCheckbox("layer-networks", "networks", true);
      setLayerCheckbox("layer-climate", "climate", false);
      applyFilters(false);
      map.fitBounds([[34, -5], [58, 16]], { paddingTopLeft: [padL, 48], paddingBottomRight: [48, 48], animate: false });
    } else if (guideName === "tropics") {
      setLayerCheckbox("layer-climate", "climate", true);
      setLayerCheckbox("layer-networks", "networks", true);
      setLayerCheckbox("layer-longevity", "longevity", false);
      applyFilters(false);
      map.fitBounds([[-20, -76], [28, 86]], { paddingTopLeft: [padL, 40], paddingBottomRight: [40, 40], animate: false });
    } else if (guideName === "health") {
      $("topic").value = "Human health";
      setLayerCheckbox("layer-climate", "climate", false);
      setLayerCheckbox("layer-longevity", "longevity", false);
      setLayerCheckbox("layer-networks", "networks", false);
      applyFilters(true);
    } else if (guideName === "us") {
      setLayerCheckbox("layer-labels", "labels", true);
      setLayerCheckbox("layer-climate", "climate", false);
      setLayerCheckbox("layer-longevity", "longevity", false);
      setLayerCheckbox("layer-networks", "networks", true);
      applyFilters(false);
      map.fitBounds([[25, -126], [53, -68]], { paddingTopLeft: [padL, 48], paddingBottomRight: [48, 48], animate: false });
    }
    setMapDetail();
    syncURL();
  }

  function applyBrief(briefKey, sync = true) {
    if (!Object.prototype.hasOwnProperty.call(BRIEFS, briefKey)) briefKey = "all";
    activeBrief = briefKey;
    document.querySelectorAll(".brief-card").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.brief === briefKey))
    );
    const b = BRIEFS[briefKey];
    $("outcome").value = b ? b.domain : "";
    renderEvidenceView();
    if (sync) syncURL();
  }

  function applyFilters(fit = false) {
    map.closePopup();
    updateRegionFilter(true);
    updateMoreBadge();
    const parsedSearch = expandAgQuery($("search").value);
    const minAge = Number($("min_age").value) || 0;
    visible = records.filter((r) => {
      if (parsedSearch.groups.length && !matchesAgQuery(r.haystack, parsedSearch)) return false;
      if (minAge > 0) {
        const age = r.project.start_year != null ? reviewedYear - r.project.start_year : -1;
        if (age < minAge) return false;
      }
      return projectFilters.every((key) => {
        const value = $(key).value, field = r.project[fieldFor[key]];
        return !value || (Array.isArray(field) ? field.includes(value) : field === value);
      });
    });
    if (openProjectId && !visible.some((r) => r.project.id === openProjectId)) {
      closeDossier();
    }
    renderRailList();
    drawMarkers();
    drawGuidedDataLayers();
    renderEvidenceView();
    $("fit").disabled = !visible.length;
    if (fit) fitProjects(visible);
  }

  function clearFilters() {
    for (const key of ["search", ...projectFilters, "min_age", "outcome"]) $(key).value = "";
    if ($("evidence-search")) $("evidence-search").value = "";
    $("quant-only").checked = false;
    activeBrief = "all";
    document.querySelectorAll(".brief-card").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.brief === "all"))
    );
  }

  function syncURL() {
    const url = new URL(location.href);
    if (activeView !== "atlas") url.searchParams.set("view", activeView);
    else url.searchParams.delete("view");
    if (activeBrief !== "all") url.searchParams.set("brief", activeBrief);
    else url.searchParams.delete("brief");
    const isDefaultCompare = pinnedCompare.length === DEFAULT_COMPARE.length &&
      pinnedCompare.every((id, i) => id === DEFAULT_COMPARE[i]);
    if (pinnedCompare.length && (!isDefaultCompare || activeView === "trials")) {
      url.searchParams.set("compare", pinnedCompare.join(","));
    } else {
      url.searchParams.delete("compare");
    }
    for (const key of ["search", ...projectFilters, "min_age", "outcome"]) {
      if ($(key).value) url.searchParams.set(key, $(key).value);
      else url.searchParams.delete(key);
    }
    const evq = ($("evidence-search")?.value || "").trim();
    if (evq) url.searchParams.set("evq", evq);
    else url.searchParams.delete("evq");
    if ($("quant-only").checked) url.searchParams.set("quant", "1");
    else url.searchParams.delete("quant");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }

  function exportFilteredCSV() {
    if (!visible.length) return;
    const cols = ["researcher", "orcid", "institution", "role", "project", "design", "period", "city", "region", "country", "climate_zone", "soil_group", "nutrient_source", "control_arm", "topics", "practices", "crops", "credit_source"];
    const cell = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const rows = [
      cols.join(","),
      ...visible.map((r) => {
        const p = r.project;
        const person = people.get(r.researcher_id);
        return [
          r.name, person?.orcid || "", r.institution, r.role, p.name, p.design, p.period, p.city, p.region || "", p.country,
          p.climate_zone || "", p.soil_group || "", p.nutrient_source || "", p.control_arm || "",
          p.topics.join("; "), p.practices.join("; "), p.crops.join("; "), sources.get(r.source_id)?.url || "",
        ].map(cell).join(",");
      }),
    ];
    const blob = new Blob([rows.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "organic-research-atlas-filtered.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyTextFeedback(button, text) {
    try {
      await navigator.clipboard.writeText(text);
      const prev = button.textContent;
      button.textContent = "Copied ✓";
      setTimeout(() => { button.textContent = prev; }, 1600);
    } catch {
      const prev = button.textContent;
      button.textContent = "Copied ✓";
      setTimeout(() => { button.textContent = prev; }, 1600);
    }
  }

  function toggleLayersPanel(forceOpen) {
    const open = forceOpen != null ? forceOpen : $("layers-panel").hidden;
    $("layers-panel").hidden = !open;
    $("layers-toggle").setAttribute("aria-expanded", String(open));
  }

  function bindControls() {
    document.querySelectorAll("[data-view]").forEach((btn) =>
      btn.addEventListener("click", () => switchView(btn.dataset.view))
    );
    document.querySelectorAll("[data-view-link]").forEach((a) =>
      a.addEventListener("click", (e) => { e.preventDefault(); switchView(a.dataset.viewLink); })
    );
    $("compare-tray-btn").addEventListener("click", () => switchView("trials"));

    $("rail-close").addEventListener("click", () => setRailOpen(false));
    $("rail-open").addEventListener("click", () => setRailOpen(true));

    const onSearch = debounce(() => { setActiveGuide(""); applyFilters(true); syncURL(); }, 200);
    $("search").addEventListener("input", onSearch);

    // Evidence & archive full-text search (agronomy synonym-aware)
    const onEvidenceSearch = debounce(() => { renderEvidenceView(); syncURL(); }, 160);
    $("evidence-search")?.addEventListener("input", onEvidenceSearch);
    $("evidence-search-clear")?.addEventListener("click", () => {
      $("evidence-search").value = "";
      $("evidence-search").focus();
      renderEvidenceView();
      syncURL();
    });
    document.querySelectorAll(".ev-qchip").forEach((btn) =>
      btn.addEventListener("click", () => {
        const cur = fold($("evidence-search").value.trim());
        const target = btn.dataset.evQuery || "";
        $("evidence-search").value = cur === fold(target) ? "" : target;
        renderEvidenceView();
        syncURL();
      })
    );
    $("ev-archive-to-graph")?.addEventListener("click", () => {
      const q = ($("evidence-search")?.value || "").trim();
      $("network-search").value = q;
      $("net-trial").value = "";
      $("net-topic").value = "";
      if ($("net-era")) $("net-era").value = "";
      $("net-country").value = "";
      netState.orcidOnly = false;
      $("net-orcid-only").setAttribute("aria-pressed", "false");
      netState.selectedId = null;
      netState.scope = "global";
      clearNetPath(false);
      toggleNetTimelapse(false);
      setActiveRecipeUI(fold(q) === "microbes" ? "microbes" : "custom");
      setNetLens("knowledge", false);
      switchView("network", true);
      renderNetworkView();
    });

    const onNetSearch = debounce(() => {
      setActiveRecipeUI("custom");
      renderNetworkView();
    }, 150);
    $("network-search").addEventListener("input", onNetSearch);

    // Obsidian Knowledge Graph controls (guided recipes, presets, groups, display, live forces, timelapse, theme, local scope)
    document.querySelectorAll("[data-net-recipe]").forEach((btn) =>
      btn.addEventListener("click", () => applyNetRecipe(btn.dataset.netRecipe))
    );
    document.querySelectorAll("[data-net-lens]").forEach((btn) =>
      btn.addEventListener("click", () => setNetLens(btn.dataset.netLens, true))
    );
    document.querySelectorAll("[data-net-scope]").forEach((btn) =>
      btn.addEventListener("click", () => setNetScope(btn.dataset.netScope))
    );
    for (const id of ["net-trial", "net-topic", "net-era", "net-country"]) {
      $(id)?.addEventListener("change", () => {
        setActiveRecipeUI("custom");
        renderNetworkView();
      });
    }
    $("net-orcid-only").addEventListener("click", () => {
      netState.orcidOnly = !netState.orcidOnly;
      $("net-orcid-only").setAttribute("aria-pressed", String(netState.orcidOnly));
      setActiveRecipeUI("custom");
      renderNetworkView();
    });
    $("net-timelapse-btn").addEventListener("click", () => toggleNetTimelapse());
    $("net-tl-close").addEventListener("click", () => toggleNetTimelapse(false));
    $("net-tl-play").addEventListener("click", () => {
      if (netState.timelapse.year >= reviewedYear) {
        netState.timelapse.year = 1978;
        $("net-timelapse-slider").value = "1978";
        $("net-timelapse-year").textContent = "1978";
      }
      netState.timelapse.playing = !netState.timelapse.playing;
      netState.timelapse.lastTick = 0;
      $("net-tl-play").textContent = netState.timelapse.playing ? "❚❚" : "▶";
      kickNetLoop(0.2);
    });
    $("net-timelapse-slider").addEventListener("input", (e) => {
      netState.timelapse.playing = false;
      $("net-tl-play").textContent = "▶";
      netState.timelapse.year = Number(e.target.value);
      $("net-timelapse-year").textContent = String(netState.timelapse.year);
      updateCanvasMetaReadout();
      kickNetLoop(0.28);
    });

    $("net-theme-toggle").addEventListener("click", () => {
      netState.darkCanvas = !netState.darkCanvas;
      $("net-canvas-wrap").classList.toggle("theme-dark", netState.darkCanvas);
      $("net-theme-toggle").setAttribute("aria-pressed", String(netState.darkCanvas));
      $("net-theme-toggle").textContent = netState.darkCanvas ? "Light canvas" : "Dark canvas";
      kickNetLoop();
    });
    const toggleNetControls = (force) => {
      const open = force != null ? force : $("net-controls-panel").hidden;
      $("net-controls-panel").hidden = !open;
      $("net-controls-toggle").setAttribute("aria-expanded", String(open));
    };
    $("net-controls-toggle").addEventListener("click", () => toggleNetControls());
    $("net-controls-close").addEventListener("click", () => toggleNetControls(false));

    for (const [id, key] of [
      ["ng-trial", "trial"],
      ["ng-paper", "paper"],
      ["ng-archive", "archive"],
      ["ng-researcher", "researcher"],
      ["ng-institution", "institution"],
      ["ng-tag", "tag"],
      ["ng-orphans", "orphans"],
    ]) {
      $(id).addEventListener("change", () => {
        netState.groups[key] = $(id).checked;
        renderNetworkGraph();
      });
    }
    $("ns-fade").addEventListener("input", (e) => { netState.display.fade = Number(e.target.value); kickNetLoop(); });
    $("ns-node").addEventListener("input", (e) => { netState.display.nodeScale = Number(e.target.value) / 100; kickNetLoop(0.15); });
    $("ns-link").addEventListener("input", (e) => { netState.display.linkWidth = Number(e.target.value) / 100; kickNetLoop(); });
    for (const [id, key] of [
      ["nf-center", "center"],
      ["nf-repel", "repel"],
      ["nf-link", "link"],
      ["nf-dist", "dist"],
    ]) {
      $(id).addEventListener("input", (e) => {
        netState.forces[key] = Number(e.target.value);
        kickNetLoop(0.55);
      });
    }

    $("net-reset").addEventListener("click", () => {
      $("network-search").value = "";
      $("net-trial").value = "";
      $("net-topic").value = "";
      if ($("net-era")) $("net-era").value = "";
      $("net-country").value = "";
      netState.orcidOnly = false;
      netState.selectedId = null;
      netState.scope = "global";
      clearNetPath(false);
      toggleNetTimelapse(false);
      $("net-orcid-only").setAttribute("aria-pressed", "false");
      Object.assign(netState.display, { fade: 36, nodeScale: 1.0, linkWidth: 1.0 });
      Object.assign(netState.forces, { center: 30, repel: 108, link: 62, dist: 84 });
      $("ns-fade").value = "36"; $("ns-node").value = "100"; $("ns-link").value = "100";
      $("nf-center").value = "30"; $("nf-repel").value = "108"; $("nf-link").value = "62"; $("nf-dist").value = "84";
      setActiveRecipeUI("full");
      setNetLens("knowledge", false);
      renderNetworkView();
    });
    $("net-zoom-in").addEventListener("click", () => zoomNetworkBy(1.26));
    $("net-zoom-out").addEventListener("click", () => zoomNetworkBy(0.79));
    $("net-fit").addEventListener("click", () => fitNetworkGraph(true));
    $("net-reheat").addEventListener("click", () => kickNetLoop(0.85));
    $("net-inspector-clear").addEventListener("click", () => selectNetNode(null, false));
    $("net-dir-people").addEventListener("click", () => {
      netState.dirMode = "people";
      $("net-dir-people").setAttribute("aria-pressed", "true");
      $("net-dir-insts").setAttribute("aria-pressed", "false");
      renderNetworkDirectory();
    });
    $("net-dir-insts").addEventListener("click", () => {
      netState.dirMode = "institutions";
      $("net-dir-people").setAttribute("aria-pressed", "false");
      $("net-dir-insts").setAttribute("aria-pressed", "true");
      renderNetworkDirectory();
    });
    $("net-export-csv").addEventListener("click", exportNetworkCSV);
    $("net-export-json").addEventListener("click", exportNetworkJSON);
    window.addEventListener("resize", debounce(() => {
      if (activeView === "network") { resizeNetCanvas(); fitNetworkGraph(false); }
    }, 180));

    for (const key of [...projectFilters, "min_age"]) {
      $(key).addEventListener("change", () => {
        setActiveGuide("");
        if (key === "country") updateRegionFilter(false);
        applyFilters(true);
        syncURL();
      });
    }

    $("mode-trials").addEventListener("click", () => {
      railMode = "trials";
      $("mode-trials").setAttribute("aria-pressed", "true");
      $("mode-people").setAttribute("aria-pressed", "false");
      renderRailList();
    });
    $("mode-people").addEventListener("click", () => {
      railMode = "people";
      $("mode-trials").setAttribute("aria-pressed", "false");
      $("mode-people").setAttribute("aria-pressed", "true");
      renderRailList();
    });

    document.querySelectorAll(".guide-pill").forEach((btn) =>
      btn.addEventListener("click", () => applyGuide(btn.dataset.guide))
    );
    document.querySelectorAll(".brief-card").forEach((btn) =>
      btn.addEventListener("click", () => applyBrief(btn.dataset.brief))
    );
    document.querySelectorAll(".tl-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        timelineCat = btn.dataset.tlCat;
        document.querySelectorAll(".tl-pill").forEach((b) =>
          b.setAttribute("aria-pressed", String(b === btn))
        );
        renderTimeline();
      });
    });
    $("tl-search")?.addEventListener("input", debounce(renderTimeline, 140));

    // Evidence Flow & Term Tracker controls
    $("ev-flow-reset")?.addEventListener("click", () => {
      evFlowState.selected = null;
      renderEvidenceView();
    });
    document.querySelectorAll("[data-ev-term-mode]").forEach((btn) =>
      btn.addEventListener("click", () => {
        evTrendsState.mode = btn.dataset.evTermMode;
        document.querySelectorAll("[data-ev-term-mode]").forEach((b) =>
          b.setAttribute("aria-pressed", String(b === btn))
        );
        renderEvidenceTermTracker();
      })
    );
    $("ev-term-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = ($("ev-term-input")?.value || "").trim();
      if (!val) return;
      if (!evTrendsState.terms.some((t) => fold(t) === fold(val))) {
        if (evTrendsState.terms.length >= 5) evTrendsState.terms.shift();
        evTrendsState.terms.push(val);
      }
      $("ev-term-input").value = "";
      renderEvidenceTermTracker();
    });

    // Global Command Search Palette (/ or Ctrl+K)
    const cmdState = { items: [], activeIdx: 0 };
    const openCmdPalette = () => {
      const pal = $("cmd-palette");
      if (!pal) return;
      pal.hidden = false;
      $("cmd-input").value = "";
      cmdState.activeIdx = 0;
      renderCmdResults("");
      requestAnimationFrame(() => $("cmd-input").focus());
    };
    const closeCmdPalette = () => {
      const pal = $("cmd-palette");
      if (pal) pal.hidden = true;
    };
    const activateCmdItem = (item) => {
      if (!item) return;
      closeCmdPalette();
      if (item.action === "page") {
        location.href = item.href;
      } else if (item.action === "trial") {
        openDossier(item.id, true);
      } else if (item.action === "researcher") {
        $("network-search").value = "";
        $("net-trial").value = "";
        $("net-topic").value = "";
        if ($("net-era")) $("net-era").value = "";
        $("net-country").value = "";
        netState.orcidOnly = false;
        $("net-orcid-only").setAttribute("aria-pressed", "false");
        setActiveRecipeUI("full");
        setNetLens("knowledge", false);
        switchView("network", true);
        renderNetworkView();
        selectNetNode("r:" + item.id, true);
      } else if (item.action === "evidence") {
        $("evidence-search").value = item.query;
        switchView("evidence", true);
        renderEvidenceView();
      } else if (item.action === "pub") {
        $("evidence-search").value = item.query;
        switchView("evidence", true);
        renderEvidenceView();
      }
    };
    const renderCmdResults = (raw) => {
      const box = $("cmd-results");
      if (!box) return;
      const q = (raw || "").trim();
      if (!q) {
        const featured = [];
        const rodale = projects.get("rodale-fst");
        if (rodale?.page_url) {
          featured.push({ group: "Featured trial pages", title: rodale.name, sub: "Dedicated trial page · treatments, 45-yr archive & stewardship", badge: "Full page →", action: "page", href: rodale.page_url });
        }
        featured.push(
          { group: "Quick agronomy searches", title: "AMF / arbuscular mycorrhizal fungi", sub: "Searches VAM, mycorrhizal & AM fungi findings and papers", badge: "Evidence", action: "evidence", query: "AMF" },
          { group: "Quick agronomy searches", title: "Soil microbes & microbiomes", sub: "Searches microbial biomass, fungi, earthworms & soil biota", badge: "Evidence", action: "evidence", query: "microbes" },
          { group: "Quick agronomy searches", title: "Soil organic carbon (SOC) & ESM", sub: "Compare depth-stratified carbon studies across trials", badge: "Evidence", action: "evidence", query: "soil carbon" },
          { group: "Quick agronomy searches", title: "Laurie Drinkwater (Cross-trial bridge)", sub: "Cornell University · Rodale FST & Cornell OCS", badge: "Graph", action: "researcher", id: "laurie-drinkwater" }
        );
        cmdState.items = featured;
        cmdState.activeIdx = 0;
        renderCmdMarkup(box, featured);
        return;
      }

      const parsed = expandAgQuery(q);
      const found = [];

      // 1. Trials
      for (const p of atlas.projects) {
        const hay = fold([p.name, p.city, p.region, p.country, p.design, p.soil, p.soil_group, p.climate_zone, ...(p.crops || []), ...(p.practices || []), ...(p.topics || [])].join(" "));
        if (matchesAgQuery(hay, parsed)) {
          if (p.page_url) {
            found.push({ group: "Trials & studies", title: p.name, sub: p.city + ", " + p.country + " · Dedicated trial profile", badge: "Full page →", action: "page", href: p.page_url });
          } else {
            found.push({ group: "Trials & studies", title: p.name, sub: p.city + ", " + p.country + " · " + p.period, badge: "Atlas dossier", action: "trial", id: p.id });
          }
        }
      }

      // 2. Researchers
      for (const r of atlas.researchers) {
        const creds = atlas.contributions.filter((c) => c.researcher_id === r.id);
        const insts = unique(creds.map((c) => c.institution)).join(" · ");
        const hay = fold([r.name, r.orcid, insts, ...creds.map((c) => projects.get(c.project_id)?.name || "")].join(" "));
        if (matchesAgQuery(hay, parsed)) {
          found.push({ group: "Researchers", title: r.name, sub: insts + (r.orcid ? " · ORCID" : ""), badge: "Knowledge Graph", action: "researcher", id: r.id });
        }
      }

      // 3. Structured findings
      for (const ev of atlas.evidence) {
        const p = projects.get(ev.project_id);
        const hay = fold([p?.name, ev.year, ev.outcome_domain, ev.outcome, ev.finding, ev.exposure, ev.comparator].join(" "));
        if (matchesAgQuery(hay, parsed)) {
          found.push({ group: "Structured evidence findings", title: ev.outcome, sub: (p?.name || "") + (ev.year ? " · " + ev.year : "") + " · " + trimText(ev.finding, 65), badge: ev.outcome_domain, action: "evidence", query: q });
        }
      }

      // 4. Archived publications (capped cleanly to top 8)
      let pubHits = 0;
      for (const pub of (atlas.publications || [])) {
        if (pubHits >= 8) break;
        const p = projects.get(pub.project_id);
        const hay = fold([pub.year, pub.title, (pub.authors || []).join(" "), pub.venue, pub.doi, ...(pub.topics || []), pub.outcome, pub.finding].join(" "));
        if (matchesAgQuery(hay, parsed)) {
          pubHits++;
          found.push({ group: "Archived trial publications", title: trimText(pub.title, 86), sub: (pub.year || "—") + " · " + (p?.name || "") + (pub.authors?.length ? " · " + pub.authors[0] : ""), badge: pub.doc_type, action: "pub", query: q });
        }
      }

      cmdState.items = found.slice(0, 20);
      cmdState.activeIdx = 0;
      if (!cmdState.items.length) {
        box.innerHTML = '<div class="cmd-empty-hints"><p>No trials, researchers, findings, or archived papers matched "<strong>' + esc(q) + '</strong>". Try terms like <code>AMF</code>, <code>microbes</code>, <code>SOC</code>, <code>tillage</code>, or <code>DOK</code>.</p></div>';
        return;
      }
      renderCmdMarkup(box, cmdState.items);
    };
    const renderCmdMarkup = (box, items) => {
      const grouped = new Map();
      items.forEach((it, idx) => {
        if (!grouped.has(it.group)) grouped.set(it.group, []);
        grouped.get(it.group).push({ ...it, idx });
      });
      box.innerHTML = [...grouped.entries()].map(([gName, rows]) =>
        '<div><div class="cmd-group-head">' + esc(gName) + '</div><div class="cmd-list">' +
        rows.map((it) =>
          '<button type="button" class="cmd-row' + (it.idx === cmdState.activeIdx ? " active" : "") + '" role="option" data-cmd-idx="' + it.idx + '">' +
          '<span class="cmd-row-main"><span class="cmd-row-title">' + esc(it.title) + '</span>' +
          '<span class="cmd-row-sub">' + esc(it.sub) + "</span></span>" +
          '<span class="cmd-row-badge">' + esc(it.badge) + "</span></button>"
        ).join("") + "</div></div>"
      ).join("");
      box.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
        btn.addEventListener("click", () => activateCmdItem(cmdState.items[Number(btn.dataset.cmdIdx)]));
        btn.addEventListener("mouseenter", () => {
          cmdState.activeIdx = Number(btn.dataset.cmdIdx);
          box.querySelectorAll(".cmd-row").forEach((r) => r.classList.toggle("active", Number(r.dataset.cmdIdx) === cmdState.activeIdx));
        });
      });
    };

    $("cmd-open-btn")?.addEventListener("click", openCmdPalette);
    $("cmd-close")?.addEventListener("click", closeCmdPalette);
    $("cmd-palette")?.addEventListener("click", (e) => { if (e.target === $("cmd-palette")) closeCmdPalette(); });
    $("cmd-input")?.addEventListener("input", (e) => renderCmdResults(e.target.value));
    $("cmd-input")?.addEventListener("keydown", (e) => {
      if (!cmdState.items.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        cmdState.activeIdx = (cmdState.activeIdx + 1) % cmdState.items.length;
        renderCmdMarkup($("cmd-results"), cmdState.items);
        $("cmd-results").querySelector(".cmd-row.active")?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        cmdState.activeIdx = (cmdState.activeIdx - 1 + cmdState.items.length) % cmdState.items.length;
        renderCmdMarkup($("cmd-results"), cmdState.items);
        $("cmd-results").querySelector(".cmd-row.active")?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        activateCmdItem(cmdState.items[cmdState.activeIdx]);
      }
    });

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ids = COMPARE_PRESETS[btn.dataset.preset];
        if (!ids) return;
        pinnedCompare = [...ids];
        updateCompareTrayUI();
        renderComparator();
        renderRailList();
        renderTimeline();
        renderEvidenceView();
        syncURL();
      });
    });
    $("share-compare").addEventListener("click", () => {
      syncURL();
      copyTextFeedback($("share-compare"), location.href);
    });
    $("clear-compare").addEventListener("click", () => {
      pinnedCompare = [];
      updateCompareTrayUI();
      renderComparator();
      renderRailList();
      renderTimeline();
      renderEvidenceView();
      syncURL();
    });

    $("layers-toggle").addEventListener("click", () => toggleLayersPanel());
    $("layers-close").addEventListener("click", () => toggleLayersPanel(false));
    document.querySelectorAll(".bm-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeBasemap = btn.dataset.basemap;
        document.querySelectorAll(".bm-btn").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
        setMapDetail();
      });
    });
    for (const [elId, stateKey] of [
      ["layer-graticule", "graticule"],
      ["layer-climate", "climate"],
      ["layer-longevity", "longevity"],
      ["layer-networks", "networks"],
      ["layer-labels", "labels"],
    ]) {
      $(elId).addEventListener("change", () => {
        layerState[stateKey] = $(elId).checked;
        setMapDetail();
        if (stateKey === "labels") drawMarkers();
      });
    }

    $("dossier-close").addEventListener("click", closeDossier);
    $("dossier-zoom-btn")?.addEventListener("click", () => {
      if (openProjectId) zoomToProject(projects.get(openProjectId), Math.max(map.getZoom() + 3, 9), true);
    });
    $("dossier-compare-btn").addEventListener("click", () => {
      if (openProjectId) togglePinCompare(openProjectId);
    });

    $("reset").addEventListener("click", () => applyGuide("all"));
    $("export-csv").addEventListener("click", exportFilteredCSV);
    $("fit").addEventListener("click", () => { map.closePopup(); fitProjects(visible); });
    $("more").addEventListener("click", () => {
      const open = $("more-filters").hidden;
      $("more-filters").hidden = !open;
      $("more").setAttribute("aria-expanded", String(open));
    });

    $("outcome").addEventListener("change", () => {
      activeBrief = "all";
      document.querySelectorAll(".brief-card").forEach((btn) =>
        btn.setAttribute("aria-pressed", String(btn.dataset.brief === "all" && !$("outcome").value))
      );
      renderEvidenceView();
      syncURL();
    });
    $("quant-only").addEventListener("change", () => { renderEvidenceView(); syncURL(); });
    $("axis").addEventListener("change", renderMatrix);

    // Delegated clicks & keyboard activations (including SVG chart, dossier archive & network inspector)
    document.addEventListener("click", (e) => {
      const openTrial = e.target.closest("[data-open-trial]")?.dataset.openTrial;
      if (openTrial) { openDossier(openTrial, true); return; }

      const jumpAtlas = e.target.closest("[data-jump-atlas]")?.dataset.jumpAtlas;
      if (jumpAtlas) { openDossier(jumpAtlas, true); return; }

      const openNetTrial = e.target.closest("[data-open-net-trial]")?.dataset.openNetTrial;
      if (openNetTrial) {
        $("network-search").value = "";
        $("net-topic").value = "";
        if ($("net-era")) $("net-era").value = "";
        $("net-country").value = "";
        $("net-trial").value = openNetTrial;
        netState.orcidOnly = false;
        $("net-orcid-only").setAttribute("aria-pressed", "false");
        netState.scope = "global";
        clearNetPath(false);
        toggleNetTimelapse(false);
        setActiveRecipeUI(openNetTrial === "rodale-fst" ? "rodale" : "custom");
        setNetLens("knowledge", false);
        switchView("network", true);
        renderNetworkView();
        selectNetNode("p:" + openNetTrial, false);
        requestAnimationFrame(() => fitNetworkGraph(false));
        return;
      }

      const netFocus = e.target.closest("[data-net-focus-graph]")?.dataset.netFocusGraph;
      if (netFocus) { focusNodeInGraph(netFocus); return; }

      const netSelect = e.target.closest("[data-net-select]")?.dataset.netSelect;
      if (netSelect) {
        if (netState.nodeById.has(netSelect)) selectNetNode(netSelect, true);
        else focusNodeInGraph(netSelect);
        return;
      }

      const pinId = e.target.closest("[data-pin-compare]")?.dataset.pinCompare;
      if (pinId) {
        togglePinCompare(pinId);
        if (activeView === "network") renderNetInspector();
        return;
      }

      const copyApa = e.target.closest("[data-copy-apa]");
      if (copyApa) {
        const ev = atlas.evidence.find((item) => item.id === copyApa.dataset.copyApa);
        if (ev) copyTextFeedback(copyApa, buildAPA(ev, projects.get(ev.project_id)));
        return;
      }

      const copyBib = e.target.closest("[data-copy-bib]");
      if (copyBib) {
        const ev = atlas.evidence.find((item) => item.id === copyBib.dataset.copyBib);
        if (ev) copyTextFeedback(copyBib, buildBibTeX(ev, projects.get(ev.project_id)));
        return;
      }

      const copyPubApa = e.target.closest("[data-copy-pub-apa]");
      if (copyPubApa) {
        const pub = publicationsById.get(copyPubApa.dataset.copyPubApa);
        if (pub) copyTextFeedback(copyPubApa, buildPubAPA(pub, projects.get(pub.project_id)));
        return;
      }

      const copyPubBib = e.target.closest("[data-copy-pub-bib]");
      if (copyPubBib) {
        const pub = publicationsById.get(copyPubBib.dataset.copyPubBib);
        if (pub) copyTextFeedback(copyPubBib, buildPubBibTeX(pub, projects.get(pub.project_id)));
        return;
      }

      const copyCode = e.target.closest("[data-copy-text]");
      if (copyCode) {
        const el = $(copyCode.dataset.copyText);
        if (el) copyTextFeedback(copyCode, el.textContent);
        return;
      }

      const gapBtn = e.target.closest("button[data-practice]");
      if (gapBtn) {
        setActiveGuide("");
        $("practice").value = gapBtn.dataset.practice;
        const filterId = axisToFilter[$("axis").value];
        if (filterId) $(filterId).value = gapBtn.dataset.context;
        if ($("more-filters").hidden) $("more").click();
        switchView("atlas", false);
        setRailOpen(true);
        applyFilters(true);
        syncURL();
      }
    });

    document.addEventListener("keydown", (e) => {
      const inField = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if ($("cmd-palette")?.hidden) openCmdPalette();
        else closeCmdPalette();
        return;
      }
      if (e.key === "/" && !inField && $("cmd-palette")?.hidden) {
        e.preventDefault();
        openCmdPalette();
        return;
      }
      if (e.key === "[" && !inField && activeView === "atlas") {
        e.preventDefault();
        setRailOpen(!railOpen);
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && document.activeElement?.dataset?.jumpAtlas) {
        e.preventDefault();
        openDossier(document.activeElement.dataset.jumpAtlas, true);
        return;
      }
      if (e.key === "Escape") {
        if ($("cmd-palette") && !$("cmd-palette").hidden) { closeCmdPalette(); return; }
        if (!$("layers-panel").hidden) { toggleLayersPanel(false); $("layers-toggle").focus(); return; }
        if (!$("net-controls-panel").hidden) { $("net-controls-panel").hidden = true; $("net-controls-toggle").setAttribute("aria-expanded", "false"); return; }
        if (!$("dossier").hidden) { closeDossier(); return; }
        if (activeView === "network" && netState.selectedId) {
          selectNetNode(null, false);
        }
      }
    });
  }

  async function init() {
    atlas = await readJSON("data/atlas.json?v=5");
    reviewedYear = Number(String(atlas.reviewed_on || "2026").slice(0, 4)) || 2026;
    projects = byId(atlas.projects);
    sources = byId(atlas.sources);
    people = byId(atlas.researchers);

    publicationsById = new Map();
    publicationsByProject = new Map();
    pubByEvidenceId = new Map();
    for (const pub of (atlas.publications || [])) {
      publicationsById.set(pub.id, pub);
      if (!publicationsByProject.has(pub.project_id)) publicationsByProject.set(pub.project_id, []);
      publicationsByProject.get(pub.project_id).push(pub);
      if (pub.evidence_id) pubByEvidenceId.set(pub.evidence_id, pub);
    }

    records = atlas.contributions.map((credit) => {
      const p = projects.get(credit.project_id), name = people.get(credit.researcher_id).name;
      const findings = atlas.evidence.filter((e) => e.project_id === p.id);
      const pubList = publicationsByProject.get(p.id) || [];
      const haystack = fold([
        name, credit.institution, credit.role, p.name, p.city, p.country, p.region, p.design, p.focus,
        p.soil, p.soil_group, p.climate, p.climate_zone, p.nutrient_source, p.control_arm,
        ...p.topics, ...p.practices, ...p.crops,
        ...findings.map((e) => [e.outcome_domain, e.outcome, e.finding, e.sampling_depth_cm, e.transition_status].join(" ")),
        ...pubList.map((pub) => [pub.title, (pub.authors || []).join(" "), (pub.topics || []).join(" ")].join(" ")),
      ].join(" "));
      return { ...credit, name, project: p, haystack, key: credit.researcher_id + "/" + p.id };
    }).sort((a, b) => a.name.localeCompare(b.name));

    const params = new URLSearchParams(location.search);
    const deepLink = new URLSearchParams(location.hash.slice(1));

    const reqCompare = params.get("compare");
    if (reqCompare) {
      const validIds = [...new Set(reqCompare.split(",").map((s) => s.trim()).filter((id) => projects.has(id)))].slice(0, 4);
      if (validIds.length) pinnedCompare = validIds;
    }

    for (const key of projectFilters) {
      if (key === "region") continue;
      const values = unique(atlas.projects.flatMap((p) => p[fieldFor[key]] ?? []));
      $(key).append(...values.map((v) => new Option(v, v)));
      if (values.includes(params.get(key))) $(key).value = params.get(key);
    }

    // Populate Network filter dropdowns
    const sortedTrials = [...atlas.projects].sort((a, b) => a.name.localeCompare(b.name));
    $("net-trial").append(...sortedTrials.map((p) => new Option(p.name, p.id)));
    const netTopics = unique([
      ...atlas.projects.flatMap((p) => p.topics),
      ...atlas.evidence.map((e) => e.outcome_domain),
      ...(atlas.publications || []).flatMap((pub) => (pub.topics || []).map(bridgeTopic)),
    ]);
    $("net-topic").append(...netTopics.map((t) => new Option(t, t)));
    const netCountries = unique(atlas.projects.map((p) => p.country));
    $("net-country").append(...netCountries.map((c) => new Option(c, c)));

    const requestedRegion = params.get("region");
    if (requestedRegion && !$("country").value) {
      const countriesForRegion = unique(atlas.projects.filter((p) => p.region === requestedRegion).map((p) => p.country));
      if (countriesForRegion.length === 1) $("country").value = countriesForRegion[0];
    }
    updateRegionFilter(false);
    if (requestedRegion && [...$("region").options].some((o) => o.value === requestedRegion)) {
      $("region").value = requestedRegion;
    }

    const domains = unique(atlas.evidence.map((e) => e.outcome_domain));
    $("outcome").append(...domains.map((d) => new Option(d, d)));
    if (domains.includes(params.get("outcome"))) $("outcome").value = params.get("outcome");
    if (params.get("quant") === "1") $("quant-only").checked = true;
    if (["10", "20", "30"].includes(params.get("min_age"))) $("min_age").value = params.get("min_age");
    $("search").value = params.get("search") || "";
    if ($("evidence-search")) $("evidence-search").value = params.get("evq") || "";

    const totalPapers = atlas.evidence.length +
      (atlas.publications || []).filter((pub) => pub.status !== "pending" && !pub.evidence_id).length;
    $("header-counts").textContent = atlas.projects.length + " trials · " + atlas.researchers.length + " researchers · " + totalPapers + " papers";
    $("version").textContent = "Schema v" + atlas.schema_version + " · Reviewed " + atlas.reviewed_on;

    const cfg = window.ATLAS_CONFIG || {};
    if (cfg.submissionFormUrl && safeUrl(cfg.submissionFormUrl)) {
      $("form-link").href = cfg.submissionFormUrl;
      $("form-link").hidden = false;
    }

    if (window.innerWidth <= 860) setRailOpen(false);
    else setRailOpen(true);

    bindControls();
    initBuilder();
    updateCompareTrayUI();
    renderComparator();
    renderTimeline();
    renderNetworkView();
    if (moreFilterIds.some((id) => $(id).value)) $("more").click();
    setMapDetail();
    applyFilters(true);

    if (params.get("brief") && Object.prototype.hasOwnProperty.call(BRIEFS, params.get("brief"))) {
      applyBrief(params.get("brief"), false);
    }
    if (params.get("view")) switchView(params.get("view"), false);
    const reqNetTrial = params.get("trial");
    if (params.get("view") === "network" && reqNetTrial && projects.has(reqNetTrial)) {
      $("net-trial").value = reqNetTrial;
      setActiveRecipeUI(reqNetTrial === "rodale-fst" ? "rodale" : "custom");
      renderNetworkView();
      selectNetNode("p:" + reqNetTrial, false);
      requestAnimationFrame(() => fitNetworkGraph(false));
    }
    if (deepLink.has("trial")) openDossier(deepLink.get("trial"), true);
    else if (deepLink.has("p")) openDossier(deepLink.get("p"), true);
    else if (deepLink.has("r")) {
      const row = visible.find((r) => r.researcher_id === deepLink.get("r"));
      if (row) openDossier(row.project.id, true);
    }

    // Sticky chapter guide bars (.view-subnav): smooth jump + scroll-spy without clobbering view routing
    document.querySelectorAll(".view-subnav").forEach((nav) => {
      const links = [...nav.querySelectorAll('a[href^="#"]')];
      links.forEach((link) => {
        link.addEventListener("click", (e) => {
          const target = document.getElementById(link.getAttribute("href").slice(1));
          if (!target) return;
          e.preventDefault();
          links.forEach((l) => l.classList.toggle("active", l === link));
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
      if ("IntersectionObserver" in window) {
        const targets = links.map((l) => document.getElementById(l.getAttribute("href").slice(1))).filter(Boolean);
        const obs = new IntersectionObserver((entries) => {
          const vis = entries.filter((en) => en.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          if (vis.length) {
            const id = "#" + vis[0].target.id;
            links.forEach((l) => l.classList.toggle("active", l.getAttribute("href") === id));
          }
        }, { rootMargin: "-120px 0px -58% 0px", threshold: 0.01 });
        targets.forEach((t) => obs.observe(t));
      }
    });
  }

  init().catch((err) => {
    console.error(err);
    $("result-count").textContent = "Unavailable";
    $("results").innerHTML = '<li class="empty">The research database could not be loaded. Reload to try again.</li>';
  });
})();
