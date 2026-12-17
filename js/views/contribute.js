// Add a study: look a paper up by DOI, describe the study and one finding, then send it to the
// atlas admins through the program database (Supabase). It appears on the atlas, marked as a
// community submission, once an admin has checked it against the paper and published it.
// Who may send, edit and publish is decided by the database
// (supabase/migrations/20261219000000_study_submissions.sql); this page only asks.
import { $, $$, html, setHTML, slugify, uniq, copyText, toast, fold, plural } from "../lib/util.js";
import { hero, siteFoot, callout } from "../lib/present.js";
import { community } from "../lib/community.js";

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

// The form, kept in this tab while someone signs in or looks something up (not across tabs).
const DRAFT_KEY = "atlas:add-a-study";
const FIELD_IDS = ["c-doi", "c-source", "c-year", "c-study", "c-design", "c-city", "c-country", "c-lat", "c-lng", "c-authors",
  "c-institution", "c-orcid", "c-domain", "c-outcome", "c-exposure", "c-comparator", "c-finding", "c-limitation", "c-measure",
  "c-estimate", "c-unit", "c-ci", "c-depth", "c-esm", "c-transition", "c-nutrient", "c-signal"];
const STUDY_STATUS = {
  submitted: ["badge-warn", "Waiting for review"],
  changes_requested: ["badge-rose", "Changes requested"],
  published: ["badge-strong", "Published"],
  declined: ["badge", "Not published"],
};
// Plain sentences for the database's own checks, should one get past the checks on this page.
const REFUSALS = [
  [/source_check/, "Add a DOI or a citation."],
  [/doi_check/, "The DOI does not look right. One looks like 10.1126/science.1071148."],
  [/orcid_check/, "An ORCID iD looks like 0000-0002-1825-0097."],
  [/place_check|lat_check|lng_check/, "Give both latitude and longitude, within range, or neither."],
  [/interval_check|interval_order_check/, "Write the 95% interval as two numbers, the lower one first."],
  [/finding_check/, "Write the finding as one or two sentences (10 to 1,500 characters)."],
  [/year_check/, "The year must be between 1900 and 2100."],
  [/study_submissions|_check/, "A field is too long or not in the expected form. Check the form and try again."],
];
const explain = (message) => REFUSALS.find(([pattern]) => pattern.test(message))?.[1] || message;
const day = (value) => (value ? new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
const savedSession = () => {
  try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch { return false; }
};

export function mount({ atlas, root }) {
  const el = $("#contribute-root", root);
  const config = window.ATLAS_CONFIG || {};
  const repo = config.githubRepo || "Saurav12das/organic-research-atlas";
  const domains = uniq([...atlas.evidence.map((e) => e.outcome_domain), ...EXTRA_DOMAINS]);
  const byName = new Map(atlas.projectList.flatMap((p) => [[fold(p.name), p], [fold(p.short), p]]));
  // Findings already in the atlas, by the DOI of their paper.
  const byDoi = new Map();
  for (const e of atlas.evidence) {
    const doi = (e.source?.doi || "").toLowerCase();
    if (doi) byDoi.set(doi, [...(byDoi.get(doi) || []), e]);
  }
  // ready: whether the sign-in state is known. Without a saved session it is "signed out" at once,
  // and the sign-in library loads only when someone signs in.
  const state = { ready: false, watching: false, user: null, profile: null, mine: [], missing: false, editing: null, authMode: "signin" };
  const val = (id) => $("#" + id, el).value.trim();
  const set = (id, value) => { $("#" + id, el).value = value ?? ""; };
  const ensureOption = (id, value) => {
    const select = $("#" + id, el);
    if (value && ![...select.options].some((o) => o.value === value)) select.add(new Option(value, value));
  };

  setHTML(el, html`
    ${hero({
      kind: "add",
      kicker: "Contribute",
      title: "Add a study",
      lead: "Start from a paper's DOI. The form fills in the citation; you describe the study and what the paper found, then send it to the atlas admins. Once an admin has checked it against the paper, it appears on the atlas as a community submission, credited to you.",
    })}
    <div class="page">
    <ol class="steps-strip" aria-label="How it works">
      <li><b>1</b><span><strong>Paste a DOI</strong>The citation is filled in for you.</span></li>
      <li><b>2</b><span><strong>Describe the study</strong>Where it runs and what it compares.</span></li>
      <li><b>3</b><span><strong>Record one finding</strong>On the scale the authors reported, with its caveat.</span></li>
      <li><b>4</b><span><strong>Send for review</strong>An atlas admin checks it against the paper, then publishes it.</span></li>
    </ol>
    <div class="contribute">
      <form class="form" id="c-form" novalidate>
        <fieldset class="step">
          <legend><span class="step-n">1</span>The paper</legend>
          <div class="doi-bar">
            <label class="grow"><span class="label">DOI</span>
              <input class="field" id="c-doi" type="text" inputmode="url" autocomplete="off" maxlength="200" placeholder="10.1126/science.1071148 or https://doi.org/…"></label>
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
            <label><span class="label">Citation</span><input class="field" id="c-source" type="text" maxlength="500" placeholder="Author et al. · Title (Journal)"></label>
            <label><span class="label">Year</span><input class="field" id="c-year" type="number" min="1900" max="2100" placeholder="2024"></label>
          </div>
        </fieldset>

        <fieldset class="step">
          <legend><span class="step-n">2</span>The study</legend>
          <div class="form-row cols-2-1">
            <label><span class="label">Study or trial name</span>
              <input class="field" id="c-study" type="text" list="c-studies" autocomplete="off" maxlength="200" placeholder="DOK trial, or a new study">
              <datalist id="c-studies">${atlas.projectList.map((p) => html`<option value="${p.name}"></option>`)}</datalist></label>
            <label><span class="label">Design</span>
              <select class="select" id="c-design">${DESIGNS.map((d) => html`<option>${d}</option>`)}</select></label>
          </div>
          <p class="form-hint" id="c-existing" hidden></p>
          <div class="form-row cols-4">
            <label><span class="label">Town</span><input class="field" id="c-city" type="text" maxlength="120" placeholder="Therwil"></label>
            <label><span class="label">Country</span><input class="field" id="c-country" type="text" maxlength="80" placeholder="Switzerland"></label>
            <label><span class="label">Latitude</span><input class="field" id="c-lat" type="number" step="0.0001" min="-90" max="90" placeholder="47.50"></label>
            <label><span class="label">Longitude</span><input class="field" id="c-lng" type="number" step="0.0001" min="-180" max="180" placeholder="7.54"></label>
          </div>
          <div class="form-row cols-3">
            <label><span class="label">Lead researchers</span><input class="field" id="c-authors" type="text" maxlength="1200" placeholder="Jane Doe; John Smith"></label>
            <label><span class="label">Institution</span><input class="field" id="c-institution" type="text" maxlength="200" placeholder="University or institute"></label>
            <label><span class="label">ORCID iD <span class="opt">optional</span></span><input class="field" id="c-orcid" type="text" maxlength="19" placeholder="0000-0000-0000-0000"></label>
          </div>
        </fieldset>

        <fieldset class="step">
          <legend><span class="step-n">3</span>What the paper found</legend>
          <div class="form-row cols-1-2">
            <label><span class="label">Outcome area</span>
              <select class="select" id="c-domain"><option value="">Choose one</option>${domains.map((d) => html`<option>${d}</option>`)}</select></label>
            <label><span class="label">What was measured</span><input class="field" id="c-outcome" type="text" maxlength="300" placeholder="Soil organic carbon stock, 0 to 30 cm"></label>
          </div>
          <div class="form-row cols-2">
            <label><span class="label">Organic system</span><input class="field" id="c-exposure" type="text" maxlength="300" placeholder="Composted manure organic rotation"></label>
            <label><span class="label">Compared with</span><input class="field" id="c-comparator" type="text" maxlength="300" placeholder="Conventional rotation with synthetic N"></label>
          </div>
          <label class="form-row"><span class="label">The finding, in one or two sentences</span>
            <textarea class="field" id="c-finding" rows="3" maxlength="1500" placeholder="What the paper reports, without reaching beyond its scope."></textarea></label>
          <label class="form-row"><span class="label">Main caveat</span>
            <textarea class="field" id="c-limitation" rows="2" maxlength="1000" placeholder="Sampling depth, conversion years, confounding, a single site…"></textarea></label>

          <details class="more">
            <summary>Effect size and protocol <span class="opt">optional</span></summary>
            <div class="form-row cols-4">
              <label><span class="label">Measure</span><input class="field" id="c-measure" type="text" maxlength="80" placeholder="Percent difference"></label>
              <label><span class="label">Estimate</span><input class="field" id="c-estimate" type="number" step="any" placeholder="12.6"></label>
              <label><span class="label">Unit</span><input class="field" id="c-unit" type="text" maxlength="40" placeholder="%, HR, ratio"></label>
              <label><span class="label">95% interval</span><input class="field" id="c-ci" type="text" maxlength="60" placeholder="0.43, 0.97"></label>
            </div>
            <div class="form-row cols-3">
              <label><span class="label">Sampling depth</span><input class="field" id="c-depth" type="text" maxlength="40" placeholder="0–30 cm"></label>
              <label><span class="label">Soil carbon basis</span>
                <select class="select" id="c-esm"><option value="">Not applicable or unknown</option><option value="true">Equivalent soil mass</option><option value="false">Fixed depth</option></select></label>
              <label><span class="label">Years under organic</span>
                <select class="select" id="c-transition"><option value="Mature (>=5 yrs)">Established, 5+ years</option><option>Transition + established</option><option value="Conversion (<5 yrs)">Conversion, under 5 years</option><option>Not applicable</option></select></label>
            </div>
            <div class="form-row cols-2">
              <label><span class="label">Organic nutrient source</span><input class="field" id="c-nutrient" type="text" maxlength="300" placeholder="Composted cattle manure and legumes"></label>
              <label><span class="label">Are you one of the researchers? What are you open to <span class="opt">optional, for the admins only</span></span><input class="field" id="c-signal" type="text" maxlength="300" placeholder="Leave blank unless you are named above"></label>
            </div>
          </details>
        </fieldset>
      </form>

      <aside class="submit-card" aria-labelledby="c-send-title">
        <h2 id="c-send-title">Ready to send?</h2>
        <ul class="checklist" id="c-checks"></ul>
        <p class="form-hint" id="c-dup" hidden></p>
        <div id="c-send"></div>
        <p class="note-line"><button type="button" class="link-btn" id="c-reset">Clear the form</button></p>
        <details class="more">
          <summary>Record as JSON</summary>
          <pre class="code" id="c-json"></pre>
          <button type="button" class="btn btn-sm" id="c-copy">Copy JSON</button>
        </details>
        <div class="submit-alt">
          <p class="kicker">Something else?</p>
          <p><a class="ext" href="https://github.com/${repo}/issues/new?template=add-researcher.yml" target="_blank" rel="noopener">Correct or remove a record</a> <span class="muted">(GitHub)</span></p>
          <p><a class="ext" href="https://github.com/${repo}/issues/new?template=trial-stewardship.yml" target="_blank" rel="noopener">Claim stewardship of a study you run</a> <span class="muted">(GitHub)</span></p>
        </div>
      </aside>
    </div>

    <section class="block" id="c-mine-block" aria-labelledby="c-mine-title" hidden>
      <div class="block-head"><div>
        <h2 id="c-mine-title">Your studies</h2>
        <p>What you have sent and where each stands. You can change a study while it waits; once it is reviewed, ask the atlas admins to reopen it.</p>
      </div></div>
      <div id="c-mine"></div>
    </section>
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
      existing, doi, authors, ciCount: ci.length,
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
          ci95_low: ci.length === 2 ? ci[0] : null, ci95_high: ci.length === 2 ? ci[1] : null,
          sampling_depth_cm: val("c-depth") || null, esm_standardized: esm, transition_status: val("c-transition") || null,
          finding: val("c-finding") || null, limitation: val("c-limitation") || null,
        }],
      },
    };
  }

  /** The form as a row of public.study_submissions. */
  function toRow() {
    const { existing, doi, authors, json } = record();
    const ev = json.evidence[0];
    const p = json.project;
    return {
      doi: doi ? doi.toLowerCase() : null, citation: json.source.title, year: ev.year,
      study_name: p.name || "", atlas_project_id: existing ? existing.id : null, design: p.design || null,
      city: p.city, country: p.country, lat: p.lat, lng: p.lng,
      researchers: authors, institution: val("c-institution") || null, orcid: val("c-orcid") || null,
      outcome_domain: ev.outcome_domain, outcome: ev.outcome, exposure: ev.exposure || "", comparator: ev.comparator || "",
      finding: ev.finding || "", limitation: ev.limitation, measure: ev.measure, estimate: ev.estimate, unit: ev.unit,
      ci95_low: ev.ci95_low, ci95_high: ev.ci95_high, sampling_depth: ev.sampling_depth_cm,
      esm_standardized: ev.esm_standardized, transition_status: ev.transition_status, nutrient_source: p.nutrient_source,
      collaboration_note: val("c-signal") || null,
      license: $("#c-license", el)?.value || "CC-BY-4.0",
      training_consent: Boolean($("#c-consent", el)?.checked),
    };
  }

  // What a study needs (the database insists on the same), then what is filled in wrongly.
  function needs(row) {
    return [
      { field: row.doi ? "c-source" : "c-doi", ok: Boolean(row.doi || row.citation), label: "A source", todo: "Add a DOI or a citation" },
      { field: "c-study", ok: row.study_name.length >= 2, label: "A named study", todo: "Name the study" },
      { field: "c-authors", ok: row.researchers.length > 0, label: "A researcher", todo: "Name at least one researcher" },
      { field: "c-domain", ok: Boolean(row.outcome_domain), label: "An outcome area", todo: "Choose the outcome area" },
      { field: row.exposure.length < 2 ? "c-exposure" : "c-comparator", ok: row.exposure.length >= 2 && row.comparator.length >= 2, label: "Both sides of the comparison", todo: "Describe the organic system and its comparator" },
      { field: "c-finding", ok: row.finding.length >= 10, label: "The finding", todo: "Summarise the finding in a sentence" },
      { field: "c-limitation", ok: Boolean(row.limitation), label: "A caveat", todo: "Recommended: note the main limitation", optional: true },
    ];
  }
  function problems(row, ciCount) {
    const out = [];
    if (row.doi && !/^10\.\d{4,9}\/\S+$/.test(row.doi)) out.push(["c-doi", "The DOI does not look right; one looks like 10.1126/science.1071148"]);
    if (row.year != null && !(Number.isInteger(row.year) && row.year >= 1900 && row.year <= 2100)) out.push(["c-year", "The year must be between 1900 and 2100"]);
    if (row.orcid && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(row.orcid)) out.push(["c-orcid", "An ORCID iD looks like 0000-0002-1825-0097"]);
    if ((row.lat == null) !== (row.lng == null)) out.push([row.lat == null ? "c-lat" : "c-lng", "Give both latitude and longitude, or neither"]);
    if (row.lat != null && Math.abs(row.lat) > 90) out.push(["c-lat", "Latitude runs from -90 to 90"]);
    if (row.lng != null && Math.abs(row.lng) > 180) out.push(["c-lng", "Longitude runs from -180 to 180"]);
    if (val("c-ci") && ciCount !== 2) out.push(["c-ci", "Write the 95% interval as two numbers, such as 0.43, 0.97"]);
    if (row.ci95_low != null && row.ci95_low > row.ci95_high) out.push(["c-ci", "Put the lower end of the 95% interval first"]);
    if (row.researchers.length > 30 || row.researchers.some((r) => r.length > 120)) out.push(["c-authors", "Name up to 30 researchers, each in 120 characters or fewer"]);
    return out;
  }
  const isExample = () => normalizeDoi(val("c-doi")).toLowerCase() === SAMPLE_DOI && val("c-finding") === SAMPLE_FIELDS["c-finding"];

  function update() {
    const { existing, doi, ciCount, json } = record();
    const row = toRow();

    const hint = $("#c-existing", el);
    hint.hidden = !existing;
    if (existing) hint.textContent = `${existing.name} is already in the atlas, so this finding will be shown with its record. Site details are filled in from that record.`;

    const known = doi ? byDoi.get(doi.toLowerCase()) : null;
    const dup = $("#c-dup", el);
    dup.hidden = !known;
    if (known) {
      setHTML(dup, html`This paper is already in the atlas, with ${plural(known.length, "finding")} from ${uniq(known.map((e) => e.project.name)).join(" and ")}
        (<a href="?view=evidence&finding=${known[0].id}" data-nav="evidence">${known.length === 1 ? "see it" : "see the first"}</a>). Send only a finding the atlas does not have yet.`);
    }

    setHTML($("#c-checks", el), [
      ...needs(row).map((c) => html`<li class="${c.ok ? "is-ok" : ""}"><i aria-hidden="true"></i>${c.ok ? c.label : c.todo}</li>`),
      ...problems(row, ciCount).map(([, message]) => html`<li class="is-error"><i aria-hidden="true"></i>${message}</li>`),
      isExample() ? html`<li class="is-error"><i aria-hidden="true"></i>This is the worked example, already in the atlas: change it to a study of your own to send it</li>` : "",
    ]);
    $("#c-json", el).textContent = JSON.stringify(json, null, 2);
    saveDraft();
  }

  // ---------- Draft ----------
  function saveDraft() {
    if (state.editing) return;  // an edit is kept in the database, not here
    try {
      const values = Object.fromEntries(FIELD_IDS.map((id) => [id, $("#" + id, el).value]));
      const typed = FIELD_IDS.some((id) => $("#" + id, el).tagName !== "SELECT" && values[id].trim());
      if (typed) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(values)); else sessionStorage.removeItem(DRAFT_KEY);
    } catch { /* storage switched off: the form still works, it is just not kept */ }
  }
  function restoreDraft() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null"); } catch { saved = null; }
    if (!saved || typeof saved !== "object") return false;
    for (const id of FIELD_IDS) {
      if (typeof saved[id] !== "string") continue;
      if ($("#" + id, el).tagName === "SELECT") ensureOption(id, saved[id]);
      set(id, saved[id]);
    }
    if (["c-measure", "c-estimate", "c-unit", "c-ci", "c-depth", "c-nutrient", "c-signal"].some((id) => val(id))) $$("details.more", el)[0].open = true;
    return true;
  }
  function clearForm() {
    $("#c-form", el).reset();
    $("#c-abstract", el).hidden = true;
    status("No DOI to hand? Type the citation in below.");
    try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* nothing kept */ }
  }

  // ---------- Signing in and sending ----------
  function watch() {
    if (state.watching || !community.enabled) return;
    state.watching = true;
    community.onUser((user) => loadUser(user));
  }
  async function loadUser(user) {
    state.user = user;
    state.missing = false;
    try {
      state.profile = user ? await community.profile() : null;
      state.mine = user ? await community.myStudies() : [];
    } catch (error) {
      state.mine = [];
      // The study-submission migration has not been run on this database yet.
      state.missing = /study_submissions|schema cache|does not exist/i.test(error.message);
      if (!state.missing) toast(error.message);
    }
    if (!user) state.editing = null;
    state.ready = true;
    renderSend();
    renderMine();
  }

  function signInForm() {
    const creating = state.authMode === "signup";
    return html`<p class="note-line">Sign in to send it. Your draft stays in this tab while you do.</p>
      <form class="form auth-form" id="c-auth" novalidate>
        <label><span class="label">Email</span><input class="field" name="email" type="email" autocomplete="email" required></label>
        <label><span class="label">Password <span class="muted">(at least 8 characters)</span></span><input class="field" name="password" type="password" autocomplete="${creating ? "new-password" : "current-password"}" minlength="8" required></label>
        ${creating ? html`
          <label><span class="label">Your name, as it should appear on what you send</span><input class="field" name="display_name" autocomplete="name" maxlength="120"></label>
          <label><span class="label">Affiliation</span><input class="field" name="affiliation" autocomplete="organization" maxlength="200"></label>
          <label><span class="label">Who you are, for the atlas admins <span class="muted">(optional)</span></span><textarea class="field" name="access_note" rows="2" maxlength="600"></textarea></label>
          <p class="note-line">An atlas admin approves each new account. You can send a study meanwhile; it is published once both are approved.</p>` : ""}
        <div class="btn-row">
          <button type="submit" class="btn btn-primary">${creating ? "Create account" : "Sign in"}</button>
          <button type="button" class="btn" data-auth-toggle>${creating ? "I already have an account" : "New here? Create an account"}</button>
        </div>
        <p class="form-status" aria-live="polite"></p>
      </form>`;
  }

  function renderSend() {
    const box = $("#c-send", el);
    if (!community.enabled) {
      setHTML(box, html`<p class="note-line">Sending studies needs the atlas's program database, which is not switched on for this copy of the site. Copy the record as JSON below and send it to the atlas team (see <a href="?view=about" data-nav="about">About</a>).</p>`);
      return;
    }
    if (!state.ready) {
      setHTML(box, html`<p class="note-line" role="status">Checking whether you are signed in…</p>`);
      return;
    }
    if (!state.user) {
      setHTML(box, signInForm());
      return;
    }
    const name = state.profile?.display_name || state.user.email;
    const account = state.profile?.is_admin ? "approved" : state.profile?.account_status || "approved";
    const signOut = html`<button type="button" class="link-btn" data-sign-out>Sign out</button>`;
    if (state.missing) {
      setHTML(box, html`<p class="send-who">Signed in as <b>${name}</b> · ${signOut}</p>
        ${callout({ tone: "sun", glyph: "alert", title: "Sending studies is not set up on the database yet", body: "An atlas admin needs to run supabase/migrations/20261219000000_study_submissions.sql (see supabase/README.md). Copy the record as JSON below meanwhile." })}`);
      return;
    }
    if (account === "rejected") {
      setHTML(box, html`<p class="send-who">Signed in as <b>${name}</b> · ${signOut}</p>
        <p class="note-line">This account was not approved, so it cannot send studies. If you think that is a mistake, contact the atlas team (see <a href="?view=about" data-nav="about">About</a>).</p>`);
      return;
    }
    const editing = state.editing ? state.mine.find((s) => s.id === state.editing) : null;
    setHTML(box, html`
      <p class="send-who">Signed in as <b>${name}</b>${account === "pending" ? html` <span class="badge badge-warn">Account waiting for approval</span>` : ""} · ${signOut}</p>
      ${account === "pending" ? html`<p class="note-line">You can send studies now. An atlas admin approves your account and checks each study; a study is published once both are done.</p>` : ""}
      ${editing ? html`<p class="form-hint">Editing “${editing.study_name}”. Saving sends it back for review.</p>` : ""}
      <label class="send-field"><span class="label">Licence for what you send</span>
        <select class="select" id="c-license"><option value="CC-BY-4.0">CC BY 4.0: reuse with credit</option><option value="CC0-1.0">CC0: no rights reserved</option></select></label>
      <label class="check send-field"><input type="checkbox" id="c-consent"> It may be used to train open agricultural AI models (OpenAgData)</label>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" id="c-submit">${editing ? "Save and send back for review" : "Send for review"}</button>
        ${editing ? html`<button type="button" class="btn" id="c-cancel-edit">Stop editing</button>` : ""}
      </div>
      <p class="form-status" id="c-send-status" role="status" aria-live="polite"></p>
      <p class="note-line">An atlas admin checks every study against the paper before it appears on the atlas, credited to the name on your <a href="?view=programs" data-nav="programs">profile</a>.</p>`);
    $("#c-license", el).value = editing?.license || "CC-BY-4.0";
    $("#c-consent", el).checked = editing ? Boolean(editing.training_consent) : Boolean(state.profile?.training_consent_default);
  }

  function renderMine() {
    const block = $("#c-mine-block", el);
    block.hidden = !state.user || !state.mine.length;
    if (block.hidden) return;
    setHTML($("#c-mine", el), html`<ul class="queue">${state.mine.map((s) => {
      const [badge, label] = STUDY_STATUS[s.status] || ["badge", s.status];
      const open = s.status === "submitted" || s.status === "changes_requested";
      return html`<li class="panel queue-row" id="study-${s.id}">
        <div><span><b>${s.study_name}</b> <span class="badge ${badge}">${label}</span></span>
          <span class="muted">${[s.outcome || s.outcome_domain, s.citation || (s.doi ? "doi:" + s.doi : ""), "sent " + day(s.created_at)].filter(Boolean).join(" · ")}</span>
          ${s.review_note ? html`<p class="account-note">${s.status === "changes_requested" ? "What to change, from the atlas admins: " : "From the atlas admins: "}“${s.review_note}”</p>` : ""}
        </div>
        <span class="btn-row">
          ${open ? html`<button type="button" class="btn btn-sm${s.status === "changes_requested" ? " btn-primary" : ""}" data-edit-study="${s.id}">Edit</button>` : ""}
          ${s.status === "published" ? html`<a class="btn btn-sm" href="?view=evidence&submission=${s.id}" data-nav="evidence">See it on the atlas</a>` : ""}
          ${s.status !== "published" ? html`<button type="button" class="btn btn-sm btn-ghost" data-withdraw-study="${s.id}">${s.status === "declined" ? "Delete" : "Withdraw"}</button>` : ""}
        </span>
      </li>`;
    })}</ul>`);
  }

  function loadIntoForm(s) {
    clearForm();
    set("c-doi", s.doi);
    set("c-source", s.citation);
    set("c-year", s.year);
    set("c-study", (s.atlas_project_id && atlas.projects.get(s.atlas_project_id)?.name) || s.study_name);
    ensureOption("c-design", s.design);
    set("c-design", s.design || DESIGNS[0]);
    set("c-city", s.city);
    set("c-country", s.country);
    set("c-lat", s.lat);
    set("c-lng", s.lng);
    set("c-authors", (s.researchers || []).join("; "));
    set("c-institution", s.institution);
    set("c-orcid", s.orcid);
    ensureOption("c-domain", s.outcome_domain);
    set("c-domain", s.outcome_domain);
    for (const [id, key] of [["c-outcome", "outcome"], ["c-exposure", "exposure"], ["c-comparator", "comparator"], ["c-finding", "finding"],
      ["c-limitation", "limitation"], ["c-measure", "measure"], ["c-estimate", "estimate"], ["c-unit", "unit"], ["c-depth", "sampling_depth"],
      ["c-nutrient", "nutrient_source"], ["c-signal", "collaboration_note"]]) set(id, s[key]);
    set("c-ci", s.ci95_low != null ? `${s.ci95_low}, ${s.ci95_high}` : "");
    set("c-esm", s.esm_standardized === true ? "true" : s.esm_standardized === false ? "false" : "");
    ensureOption("c-transition", s.transition_status);
    set("c-transition", s.transition_status || "Not applicable");
    $$("details.more", el)[0].open = true;
  }

  async function send() {
    const out = $("#c-send-status", el);
    const button = $("#c-submit", el);
    const { ciCount } = record();
    const row = toRow();
    if (isExample()) {
      out.textContent = "This is the worked example, and its finding is already in the atlas. Replace it with a study of your own to send it.";
      $("#c-doi", el).focus();
      return;
    }
    const missing = needs(row).filter((c) => !c.ok && !c.optional);
    const wrong = problems(row, ciCount);
    if (missing.length || wrong.length) {
      out.textContent = "Not sent yet: " + [...missing.map((c) => c.todo), ...wrong.map(([, message]) => message)].join("; ") + ".";
      const first = wrong[0]?.[0] || missing[0]?.field;
      if (first) $("#" + first, el)?.focus();
      return;
    }
    const editing = state.editing;
    button.disabled = true;
    out.textContent = editing ? "Saving…" : "Sending…";
    try {
      const saved = await community.saveStudy(row, editing);
      state.editing = null;
      clearForm();
      update();
      state.mine = await community.myStudies().catch(() => state.mine);
      renderSend();
      renderMine();
      $("#c-send-status", el).textContent = editing
        ? "Saved and sent back for review."
        : "Sent. An atlas admin will check it against the paper; its status is under Your studies below.";
      toast(editing ? "Saved and sent back for review" : "Sent for review");
      document.getElementById("study-" + saved.id)?.classList.add("is-new");
    } catch (error) {
      button.disabled = false;
      out.textContent = explain(error.message);
    }
  }

  // Asks for a second click within four seconds instead of a blocking browser dialog.
  function confirmInline(button, question) {
    if (button.dataset.armed === "1") return true;
    const label = button.textContent;
    button.dataset.armed = "1";
    button.textContent = question;
    setTimeout(() => { button.dataset.armed = ""; button.textContent = label; }, 4000);
    return false;
  }

  // ---------- Looking a paper up ----------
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
    if (label) set("c-source", label.slice(0, 500));
    if (paper.year) set("c-year", paper.year);
    if (paper.authors?.length) set("c-authors", paper.authors.slice(0, 4).join("; "));
    if (paper.institution) set("c-institution", paper.institution.slice(0, 200));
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

  // ---------- Events ----------
  el.addEventListener("input", (e) => {
    if (e.target.closest("#c-auth")) return;
    if (e.target.id === "c-study") fillFromStudy();
    update();
  });
  el.addEventListener("change", (e) => { if (!e.target.closest("#c-auth")) update(); });
  el.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "c-auth") signIn(e.target);
  });
  $("#c-lookup", el).addEventListener("click", lookup);
  $("#c-doi", el).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); lookup(); } });
  el.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.closest("#c-sample")) {
      clearForm();
      set("c-doi", SAMPLE_DOI);
      for (const [id, value] of Object.entries(SAMPLE_FIELDS)) set(id, value);
      fillFromStudy();
      $$("details.more", el)[0].open = true;
      update();
      lookup();
      return;
    }
    if (t.closest("#c-copy")) { copyText($("#c-json", el).textContent).then((ok) => toast(ok ? "JSON copied" : "Could not copy")); return; }
    if (t.closest("#c-reset")) {
      if (!confirmInline(t.closest("#c-reset"), "Clear everything? Click again")) return;
      state.editing = null;
      clearForm();
      update();
      renderSend();
      $("#c-doi", el).focus();
      return;
    }
    if (t.closest("#c-submit")) { send(); return; }
    if (t.closest("#c-cancel-edit")) {
      state.editing = null;
      clearForm();
      update();
      renderSend();
      return;
    }
    if (t.closest("[data-auth-toggle]")) {
      const form = $("#c-auth", el);
      const email = form.elements.email.value;
      state.authMode = state.authMode === "signup" ? "signin" : "signup";
      renderSend();
      $("#c-auth", el).elements.email.value = email;
      $("#c-auth [data-auth-toggle]", el).focus();
      return;
    }
    if (t.closest("[data-sign-out]")) { await community.signOut().catch(() => {}); toast("Signed out"); return; }
    const edit = t.closest("[data-edit-study]");
    if (edit) {
      const study = state.mine.find((s) => s.id === edit.dataset.editStudy);
      if (!study) return;
      loadIntoForm(study);
      state.editing = study.id;
      update();
      renderSend();
      $("#c-form", el).scrollIntoView({ block: "start" });
      $("#c-doi", el).focus({ preventScroll: true });
      return;
    }
    const withdraw = t.closest("[data-withdraw-study]");
    if (withdraw) {
      if (!confirmInline(withdraw, withdraw.textContent.trim() === "Delete" ? "Delete? Click again" : "Withdraw? Click again")) return;
      try {
        await community.withdrawStudy(withdraw.dataset.withdrawStudy);
        if (state.editing === withdraw.dataset.withdrawStudy) { state.editing = null; clearForm(); update(); }
        state.mine = await community.myStudies();
        renderSend();
        renderMine();
        toast("Withdrawn");
      } catch (error) { toast(explain(error.message)); }
    }
  });

  async function signIn(form) {
    const out = $(".form-status", form);
    const field = (name) => (form.elements[name]?.value || "").trim();
    const email = field("email");
    if (!/^\S+@\S+\.\S+$/.test(email)) { out.textContent = "Type a valid email."; form.elements.email.focus(); return; }
    if (form.elements.password.value.length < 8) { out.textContent = "The password has at least 8 characters."; form.elements.password.focus(); return; }
    out.textContent = "…";
    watch();
    try {
      if (state.authMode === "signup") {
        const ready = await community.signUp({
          email, password: form.elements.password.value, displayName: field("display_name"), affiliation: field("affiliation"), accessNote: field("access_note"),
        }, community.contributeUrl());
        if (!ready) out.textContent = "Account created. Check your email to confirm it, then sign in here. Your draft stays in this tab.";
      } else {
        await community.signInWithPassword(email, form.elements.password.value);
      }
    } catch (error) {
      out.textContent = error.message;
    }
  }

  restoreDraft();
  update();
  // Signed in before (a saved session): find out who, which loads the sign-in library. Otherwise
  // show the sign-in form at once and load the library only when someone uses it.
  if (community.enabled && savedSession()) watch();
  else state.ready = true;
  renderSend();

  return {
    show(params) {
      if (community.enabled && !state.watching && savedSession()) watch();
      const doi = params.get("doi");
      if (doi && !val("c-doi")) { set("c-doi", normalizeDoi(doi)); lookup(); }
    },
  };
}
