// Add a study: look a paper up by DOI, describe the study and one finding, then send it for review.
import { $, $$, html, setHTML, slugify, uniq, copyText, toast, fold } from "../lib/util.js";
import { hero, siteFoot } from "../lib/present.js";

const SAMPLE_DOI = "10.1126/science.1071148";
// Used only when Crossref and OpenAlex cannot be reached, so the example still works offline.
const SAMPLE_FALLBACK = {
  title: "Soil Fertility and Biodiversity in Organic Farming",
  journal: "Science",
  year: 2002,
  authors: ["Paul Mäder", "Andreas Fließbach", "David Dubois", "Lucie Gunst", "Padruot Fried", "Urs Niggli"],
  institution: "Research Institute of Organic Agriculture (FiBL)",
  orcid: "",
  abstract: "An understanding of agroecosystems is key to determining effective farming systems. Here we report results from a 21-year study of agronomic and ecological performance of biodynamic, bioorganic, and conventional farming systems in Central Europe. We found crop yields to be 20% lower in the organic systems, although input of fertilizer and energy was reduced by 34 to 53% and pesticide input by 97%. Enhanced soil fertility and higher biodiversity found in organic plots may render these systems less dependent on external inputs.",
};
const SAMPLE_FIELDS = {
  "c-study": "DOK trial", "c-domain": "Crop yield", "c-outcome": "Mean arable crop yield across rotation",
  "c-exposure": "Organic (biodynamic and bio-organic, with manure)",
  "c-comparator": "Conventional with mineral fertiliser and synthetic pesticides",
  "c-measure": "Percent difference", "c-estimate": "-20", "c-unit": "%", "c-depth": "", "c-esm": "",
  "c-transition": "Mature (>=5 yrs)", "c-nutrient": "Composted or stacked cattle manure and slurry",
  "c-finding": "Over 21 years, organic crop yields averaged 20% lower while fertiliser and energy inputs fell 34 to 53% and pesticide inputs fell 97%.",
  "c-limitation": "The yield gap varied strongly by crop (potatoes against winter wheat, for example) under Central European conditions.",
};
const DESIGNS = ["Long-term field trial", "Field experiment", "On-farm strip trial", "Paired farm study", "Randomized diet trial", "Prospective cohort"];
const EXTRA_DOMAINS = ["Biodiversity", "Greenhouse gases", "Water & drought"];

const normalizeDoi = (raw) => String(raw || "").trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "").trim();
const stripTags = (text) => String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** OpenAlex ships abstracts as a word → positions index; turn it back into text. */
function rebuildAbstract(index) {
  if (!index || typeof index !== "object") return "";
  const words = [];
  for (const [token, positions] of Object.entries(index)) {
    if (Array.isArray(positions)) for (const pos of positions) words[pos] = token;
  }
  return words.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

/** Numbers worth checking against the paper: durations, percentages, depths, ratios. */
function abstractClues(text) {
  if (!text) return [];
  const found = [
    ...(text.match(/\b\d{1,2}[- ]year\b/gi) || []),
    ...(text.match(/[+-]?\d+(?:\.\d+)?\s*(?:to|–|-)?\s*(?:\d+(?:\.\d+)?)?\s*%/g) || []),
    ...(text.match(/\b\d+\s*[–-]\s*\d+\s*cm\b|\b\d+\s*cm\b/gi) || []),
    ...(text.match(/\b(?:HR|OR|RR|GMR)\s*[=:]?\s*\d+\.\d+/gi) || []),
  ];
  return uniq(found.map((m) => m.replace(/\s+/g, " ").trim())).slice(0, 6);
}

async function getJSON(url, ms = 8000) {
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

async function lookupDoi(doi) {
  const [cr, oa] = (await Promise.allSettled([
    getJSON("https://api.crossref.org/works/" + encodeURIComponent(doi)),
    getJSON("https://api.openalex.org/works/https://doi.org/" + encodeURIComponent(doi)),
  ])).map((r, i) => (r.status === "fulfilled" ? (i === 0 ? r.value?.message : r.value) : null));
  if (!cr && !oa) return null;
  const crAuthors = (cr?.author || []).map((a) => [a.given, a.family].filter(Boolean).join(" ").trim()).filter(Boolean);
  const oaAuthors = (oa?.authorships || []).map((a) => a.author?.display_name).filter(Boolean);
  const orcid = (cr?.author || []).map((a) => a.ORCID).find(Boolean) || (oa?.authorships || []).map((a) => a.author?.orcid).find(Boolean) || "";
  return {
    title: cr?.title?.[0] || oa?.display_name || "",
    journal: cr?.["container-title"]?.[0] || oa?.primary_location?.source?.display_name || "",
    year: cr?.issued?.["date-parts"]?.[0]?.[0] || cr?.["published-print"]?.["date-parts"]?.[0]?.[0] ||
      cr?.["published-online"]?.["date-parts"]?.[0]?.[0] || oa?.publication_year || "",
    authors: crAuthors.length ? crAuthors : oaAuthors,
    institution: (oa?.authorships || []).map((a) => a.institutions?.[0]?.display_name).find(Boolean) ||
      (cr?.author || []).map((a) => a.affiliation?.[0]?.name).find(Boolean) || "",
    orcid: orcid.replace(/^https?:\/\/orcid\.org\//i, "").trim(),
    abstract: rebuildAbstract(oa?.abstract_inverted_index) || stripTags(cr?.abstract || ""),
    from: [cr ? "Crossref" : null, oa ? "OpenAlex" : null].filter(Boolean).join(" and "),
  };
}

export function mount({ atlas, root }) {
  const el = $("#contribute-root", root);
  const config = window.ATLAS_CONFIG || {};
  const repo = config.githubRepo || "Saurav12das/organic-research-atlas";
  const domains = uniq([...atlas.evidence.map((e) => e.outcome_domain), ...EXTRA_DOMAINS]);
  const byName = new Map(atlas.projectList.flatMap((p) => [[fold(p.name), p], [fold(p.short), p]]));
  const val = (id) => $("#" + id, el).value.trim();
  const set = (id, value) => { $("#" + id, el).value = value ?? ""; };

  setHTML(el, html`
    ${hero({
      kind: "add",
      kicker: "Contribute",
      title: "Add a study",
      lead: "Start from a paper's DOI. The form fills in the citation; you describe the study and what the paper found. Nothing is published until a maintainer has reviewed it on GitHub.",
    })}
    <div class="page">
    <ol class="steps-strip" aria-label="How it works">
      <li><b>1</b><span><strong>Paste a DOI</strong>The citation is filled in for you.</span></li>
      <li><b>2</b><span><strong>Describe the study</strong>Where it runs and what it compares.</span></li>
      <li><b>3</b><span><strong>Record one finding</strong>On the scale the authors reported, with its caveat.</span></li>
      <li><b>4</b><span><strong>Send for review</strong>A maintainer checks it against the paper.</span></li>
    </ol>
    <div class="contribute">
      <form class="form" id="c-form" novalidate>
        <fieldset class="step">
          <legend><span class="step-n">1</span>The paper</legend>
          <div class="doi-bar">
            <label class="grow"><span class="label">DOI</span>
              <input class="field" id="c-doi" type="text" inputmode="url" autocomplete="off" placeholder="10.1126/science.1071148 or https://doi.org/…"></label>
            <button type="button" class="btn btn-primary" id="c-lookup">Look up</button>
            <button type="button" class="btn" id="c-sample">Try an example</button>
          </div>
          <p class="form-status" id="c-status" aria-live="polite">No DOI to hand? Type the citation in below.</p>
          <div class="abstract" id="c-abstract" hidden>
            <p class="kicker">Abstract, for checking only</p>
            <p id="c-abstract-text"></p>
            <p class="note-line" id="c-clues"></p>
          </div>
          <div class="form-row cols-2-1">
            <label><span class="label">Citation</span><input class="field" id="c-source" type="text" placeholder="Author et al. · Title (Journal)"></label>
            <label><span class="label">Year</span><input class="field" id="c-year" type="number" min="1900" max="2100" placeholder="2024"></label>
          </div>
        </fieldset>

        <fieldset class="step">
          <legend><span class="step-n">2</span>The study</legend>
          <div class="form-row cols-2-1">
            <label><span class="label">Study or trial name</span>
              <input class="field" id="c-study" type="text" list="c-studies" autocomplete="off" placeholder="DOK trial, or a new study">
              <datalist id="c-studies">${atlas.projectList.map((p) => html`<option value="${p.name}"></option>`)}</datalist></label>
            <label><span class="label">Design</span>
              <select class="select" id="c-design">${DESIGNS.map((d) => html`<option>${d}</option>`)}</select></label>
          </div>
          <p class="form-hint" id="c-existing" hidden></p>
          <div class="form-row cols-4">
            <label><span class="label">Town</span><input class="field" id="c-city" type="text" placeholder="Therwil"></label>
            <label><span class="label">Country</span><input class="field" id="c-country" type="text" placeholder="Switzerland"></label>
            <label><span class="label">Latitude</span><input class="field" id="c-lat" type="number" step="0.01" min="-90" max="90" placeholder="47.50"></label>
            <label><span class="label">Longitude</span><input class="field" id="c-lng" type="number" step="0.01" min="-180" max="180" placeholder="7.54"></label>
          </div>
          <div class="form-row cols-3">
            <label><span class="label">Lead researchers</span><input class="field" id="c-authors" type="text" placeholder="Jane Doe; John Smith"></label>
            <label><span class="label">Institution</span><input class="field" id="c-institution" type="text" placeholder="University or institute"></label>
            <label><span class="label">ORCID iD <span class="opt">optional</span></span><input class="field" id="c-orcid" type="text" placeholder="0000-0000-0000-0000"></label>
          </div>
        </fieldset>

        <fieldset class="step">
          <legend><span class="step-n">3</span>What the paper found</legend>
          <div class="form-row cols-1-2">
            <label><span class="label">Outcome area</span>
              <select class="select" id="c-domain">${domains.map((d) => html`<option>${d}</option>`)}</select></label>
            <label><span class="label">What was measured</span><input class="field" id="c-outcome" type="text" placeholder="Soil organic carbon stock, 0 to 30 cm"></label>
          </div>
          <div class="form-row cols-2">
            <label><span class="label">Organic system</span><input class="field" id="c-exposure" type="text" placeholder="Composted manure organic rotation"></label>
            <label><span class="label">Compared with</span><input class="field" id="c-comparator" type="text" placeholder="Conventional rotation with synthetic N"></label>
          </div>
          <label class="form-row"><span class="label">The finding, in one or two sentences</span>
            <textarea class="field" id="c-finding" rows="3" placeholder="What the paper reports, without reaching beyond its scope."></textarea></label>
          <label class="form-row"><span class="label">Main caveat</span>
            <textarea class="field" id="c-limitation" rows="2" placeholder="Sampling depth, conversion years, confounding, a single site…"></textarea></label>

          <details class="more">
            <summary>Effect size and protocol <span class="opt">optional</span></summary>
            <div class="form-row cols-4">
              <label><span class="label">Measure</span><input class="field" id="c-measure" type="text" placeholder="Percent difference"></label>
              <label><span class="label">Estimate</span><input class="field" id="c-estimate" type="number" step="any" placeholder="12.6"></label>
              <label><span class="label">Unit</span><input class="field" id="c-unit" type="text" placeholder="%, HR, ratio"></label>
              <label><span class="label">95% interval</span><input class="field" id="c-ci" type="text" placeholder="0.43, 0.97"></label>
            </div>
            <div class="form-row cols-3">
              <label><span class="label">Sampling depth</span><input class="field" id="c-depth" type="text" placeholder="0–30 cm"></label>
              <label><span class="label">Soil carbon basis</span>
                <select class="select" id="c-esm"><option value="">Not applicable or unknown</option><option value="true">Equivalent soil mass</option><option value="false">Fixed depth</option></select></label>
              <label><span class="label">Years under organic</span>
                <select class="select" id="c-transition"><option value="Mature (>=5 yrs)">Established, 5+ years</option><option>Transition + established</option><option value="Conversion (<5 yrs)">Conversion, under 5 years</option><option>Not applicable</option></select></label>
            </div>
            <div class="form-row cols-2">
              <label><span class="label">Organic nutrient source</span><input class="field" id="c-nutrient" type="text" placeholder="Composted cattle manure and legumes"></label>
              <label><span class="label">Listing yourself? What are you open to <span class="opt">optional</span></span><input class="field" id="c-signal" type="text" placeholder="Leave blank unless this is your own profile"></label>
            </div>
          </details>
        </fieldset>
      </form>

      <aside class="submit-card">
        <h2>Ready to send?</h2>
        <ul class="checklist" id="c-checks"></ul>
        <a class="btn btn-primary ext" id="c-github" target="_blank" rel="noopener">Open a pre-filled GitHub issue</a>
        <a class="btn ext" id="c-formlink" target="_blank" rel="noopener" hidden>Use the web form instead</a>
        <p class="note-line">You will need a free GitHub account. You can still edit everything before you submit.</p>
        <details class="more">
          <summary>Record as JSON</summary>
          <pre class="code" id="c-json"></pre>
          <button type="button" class="btn btn-sm" id="c-copy">Copy JSON</button>
        </details>
        <div class="submit-alt">
          <p class="kicker">Something else?</p>
          <p><a class="ext" href="https://github.com/${repo}/issues/new?template=add-researcher.yml" target="_blank" rel="noopener">Correct or remove a record</a></p>
          <p><a class="ext" href="https://github.com/${repo}/issues/new?template=trial-stewardship.yml" target="_blank" rel="noopener">Claim stewardship of a study you run</a></p>
        </div>
      </aside>
    </div>
    </div>
    ${siteFoot(atlas)}`);

  function record() {
    const doi = normalizeDoi(val("c-doi"));
    const year = val("c-year") ? Number(val("c-year")) : null;
    const studyName = val("c-study");
    const existing = byName.get(fold(studyName));
    const projectId = existing ? existing.id : slugify(studyName) || "new-study";
    const authors = val("c-authors").split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
    const num = (id) => (val(id) !== "" && !Number.isNaN(Number(val(id))) ? Number(val(id)) : null);
    const ci = (val("c-ci").replace(/–|\bto\b/g, ",").replace(/(\d)\s*-\s*(?=\d)/g, "$1,").match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const esm = val("c-esm") === "true" ? true : val("c-esm") === "false" ? false : null;
    const sourceId = projectId + "-" + (year || "paper");
    return {
      existing, doi, authors, signal: val("c-signal"),
      json: {
        schema_version: atlas.schemaVersion,
        source: { id: sourceId, title: val("c-source") || null, url: doi ? "https://doi.org/" + doi : null, doi: doi || null },
        project: {
          id: projectId, name: studyName || null, design: val("c-design"), city: val("c-city") || null, country: val("c-country") || null,
          lat: num("c-lat"), lng: num("c-lng"), nutrient_source: val("c-nutrient") || null, control_arm: val("c-comparator") || null, sources: [sourceId],
        },
        researchers: authors.map((name, i) => ({
          id: slugify(name), name, orcid: i === 0 ? val("c-orcid") || null : null, institution: val("c-institution") || null,
          collaboration_signals: i === 0 && val("c-signal") ? [val("c-signal")] : [],
        })),
        evidence: [{
          id: projectId + "-e1", project_id: projectId, source_id: sourceId, year,
          outcome_domain: val("c-domain"), exposure: val("c-exposure") || null, comparator: val("c-comparator") || null,
          outcome: val("c-outcome") || null, measure: val("c-measure") || null, estimate: num("c-estimate"), unit: val("c-unit") || null,
          ci95_low: ci.length >= 2 ? ci[0] : null, ci95_high: ci.length >= 2 ? ci[1] : null,
          sampling_depth_cm: val("c-depth") || null, esm_standardized: esm, transition_status: val("c-transition") || null,
          finding: val("c-finding") || null, limitation: val("c-limitation") || null,
        }],
      },
    };
  }

  function update() {
    const { existing, doi, authors, signal, json } = record();
    const ev = json.evidence[0];
    const p = json.project;

    const hint = $("#c-existing", el);
    hint.hidden = !existing;
    if (existing) hint.textContent = `${existing.name} is already in the atlas, so this finding will be added to its record. Site details are filled in from that record.`;

    const checks = [
      ["A source", Boolean(doi || json.source.title), "Add a DOI or a citation"],
      ["A named study", Boolean(p.name), "Name the study"],
      ["A researcher", authors.length > 0, "Name at least one researcher"],
      ["Both sides of the comparison", Boolean(ev.exposure && ev.comparator), "Describe the organic system and its comparator"],
      ["The finding", Boolean(ev.finding), "Summarise the finding"],
      ["A caveat", Boolean(ev.limitation), "Recommended: note the main limitation"],
    ];
    setHTML($("#c-checks", el), checks.map(([label, ok, todo]) => html`<li class="${ok ? "is-ok" : ""}"><i aria-hidden="true"></i>${ok ? label : todo}</li>`));
    $("#c-json", el).textContent = JSON.stringify(json, null, 2);

    const url = new URL(`https://github.com/${repo}/issues/new`);
    const design = p.design;
    const place = [p.city, p.country, p.lat != null && p.lng != null ? `(${p.lat}, ${p.lng})` : ""].filter(Boolean).join(", ");
    const estimate = ev.estimate != null
      ? `Estimate: ${ev.estimate}${ev.unit ? " " + ev.unit : ""}${ev.measure ? " (" + ev.measure + ")" : ""}${ev.ci95_low != null ? ` [95% CI ${ev.ci95_low} to ${ev.ci95_high}]` : ""}` : null;
    const fields = {
      template: "add-researcher.yml",
      title: "Atlas record — " + (p.name || "new study"),
      kind: signal ? "Submit my own network profile" : "Index a published project or paper",
      person: [authors.join("; "), val("c-institution"), val("c-orcid") ? "ORCID " + val("c-orcid") : ""].filter(Boolean).join(" · "),
      project: p.name ? `${p.name} (${design})` : "",
      location: place,
      context: [
        "Design: " + design,
        existing ? "Existing atlas record: " + existing.id : null,
        p.nutrient_source ? "Nutrient source: " + p.nutrient_source : null,
        ev.comparator ? "Control arm: " + ev.comparator : null,
        ev.sampling_depth_cm ? "Sampling depth: " + ev.sampling_depth_cm : null,
        ev.esm_standardized != null ? "Equivalent soil mass: " + (ev.esm_standardized ? "Yes" : "No") : null,
        ev.transition_status ? "Transition status: " + ev.transition_status : null,
        signal ? "Opt-in collaboration note: " + signal : null,
      ].filter(Boolean).join("\n"),
      source: [json.source.title, json.source.url].filter(Boolean).join("\n"),
      finding: [
        ev.outcome ? `Outcome (${ev.outcome_domain}): ${ev.outcome}` : null,
        ev.exposure ? "Organic system: " + ev.exposure : null,
        estimate,
        ev.finding ? "Finding: " + ev.finding : null,
        ev.limitation ? "Limitation: " + ev.limitation : null,
      ].filter(Boolean).join("\n"),
    };
    for (const [key, value] of Object.entries(fields)) if (value) url.searchParams.set(key, value);
    $("#c-github", el).href = url.toString();
  }

  function fillFromStudy() {
    const existing = byName.get(fold(val("c-study")));
    if (!existing) return;
    set("c-city", existing.city);
    set("c-country", existing.country);
    set("c-lat", existing.lat);
    set("c-lng", existing.lng);
    if (DESIGNS.includes(existing.design)) set("c-design", existing.design);
    if (!val("c-nutrient") && existing.nutrient_source) set("c-nutrient", existing.nutrient_source);
  }

  function applyPaper(doi, paper) {
    const lead = paper.authors?.[0]?.split(/\s+/).pop() || "";
    const label = lead
      ? `${lead}${paper.authors.length > 1 ? " et al." : ""} · ${paper.title}${paper.journal ? " (" + paper.journal + ")" : ""}` : paper.title;
    if (label) set("c-source", label);
    if (paper.year) set("c-year", paper.year);
    if (paper.authors?.length) set("c-authors", paper.authors.slice(0, 4).join("; "));
    if (paper.institution) set("c-institution", paper.institution);
    if (paper.orcid) set("c-orcid", paper.orcid);
    const box = $("#c-abstract", el);
    box.hidden = !paper.abstract;
    if (paper.abstract) {
      $("#c-abstract-text", el).textContent = paper.abstract;
      const clues = abstractClues(paper.abstract);
      $("#c-clues", el).textContent = clues.length
        ? "Numbers in the abstract: " + clues.join(" · ") + ". Check each against the paper before you enter it."
        : "Check the comparison, depth and estimates against the paper before you enter them.";
    }
    update();
  }

  const status = (text, kind = "") => { const s = $("#c-status", el); s.textContent = text; s.className = "form-status" + (kind ? " is-" + kind : ""); };

  async function lookup() {
    const doi = normalizeDoi(val("c-doi"));
    if (!/^10\.\d{4,9}\/\S+$/i.test(doi)) return status("That does not look like a DOI. One looks like 10.1126/science.1071148.", "err");
    set("c-doi", doi);
    const button = $("#c-lookup", el);
    button.disabled = true;
    status("Looking the paper up in Crossref and OpenAlex…");
    try {
      const paper = await lookupDoi(doi);
      if (paper) {
        applyPaper(doi, paper);
        status(`Filled in from ${paper.from}${paper.abstract ? ", with the open abstract" : ""}. Check the details, then describe the study and the finding.`, "ok");
      } else if (doi.toLowerCase() === SAMPLE_DOI) {
        applyPaper(doi, SAMPLE_FALLBACK);
        status("Crossref and OpenAlex could not be reached, so the example was filled in from a stored copy.", "ok");
      } else {
        status("Crossref and OpenAlex returned nothing for that DOI. Check it for typos, or type the citation in below.", "err");
      }
    } finally {
      button.disabled = false;
    }
  }

  el.addEventListener("input", (e) => { if (e.target.id === "c-study") fillFromStudy(); update(); });
  el.addEventListener("change", update);
  $("#c-form", el).addEventListener("submit", (e) => e.preventDefault());
  $("#c-lookup", el).addEventListener("click", lookup);
  $("#c-doi", el).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); lookup(); } });
  el.addEventListener("click", (e) => {
    if (e.target.closest("#c-sample")) {
      set("c-doi", SAMPLE_DOI);
      for (const [id, value] of Object.entries(SAMPLE_FIELDS)) set(id, value);
      fillFromStudy();
      $$("details.more", el)[0].open = true;
      update();
      lookup();
    }
    if (e.target.closest("#c-copy")) copyText($("#c-json", el).textContent).then((ok) => toast(ok ? "JSON copied" : "Could not copy"));
  });

  if (/^https?:\/\//i.test(config.submissionFormUrl || "")) {
    const link = $("#c-formlink", el);
    link.href = config.submissionFormUrl;
    link.hidden = false;
  }
  update();

  return {
    show(params) {
      const doi = params.get("doi");
      if (doi && !val("c-doi")) { set("c-doi", normalizeDoi(doi)); lookup(); }
    },
  };
}
