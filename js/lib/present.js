// Shared presentation: how a finding, an estimate and a citation are shown everywhere.
import { html, raw, esc, safeUrl, signed, icon } from "./util.js";
import { mark } from "./search.js";

export const TRANSITION_LABELS = {
  "Mature (>=5 yrs)": "Established system, 5+ years",
  "Conversion (<5 yrs)": "Conversion years",
  "Transition + established": "Conversion and established years",
};
const TRANSITION_TERMS = { "Mature (>=5 yrs)": "established", "Conversion (<5 yrs)": "conversion", "Transition + established": "conversion" };

/** Outcome domains: a short label and an icon, used wherever a domain is named. */
export const DOMAINS = {
  "Crop yield": { short: "Crop yield", icon: "sprout" },
  "Soil carbon & quality": { short: "Soil carbon & quality", icon: "layers" },
  "Human health & biomarkers": { short: "Human health", icon: "heart" },
  "Farm economics": { short: "Farm economics", icon: "coin" },
  "Nutrient cycling": { short: "Nutrient cycling", icon: "cycle" },
  "Pest & weed ecology": { short: "Pests & weeds", icon: "bug" },
  "Food composition": { short: "Food composition", icon: "flask" },
  Biodiversity: { short: "Biodiversity", icon: "leaf" },
  "Greenhouse gases": { short: "Greenhouse gases", icon: "cloud" },
};
export const domainShort = (domain) => DOMAINS[domain]?.short || domain;
export const domainIcon = (domain) => html`<span class="dicon" aria-hidden="true">${icon(DOMAINS[domain]?.icon || "info")}</span>`;

/** Plain-language definitions shown when a reader selects a marked term. */
export const GLOSSARY = {
  esm: { term: "Equivalent soil mass", text: "Carbon stocks compared for the same mass of soil in every plot. Tillage and organic matter change how dense soil is, so one fixed depth can hold different amounts of soil. This correction removes that bias." },
  fixed: { term: "Fixed depth", text: "Samples taken to the same depth in every plot, with no correction for soil density. A system with looser soil can then look poorer in carbon than it is, and a compacted one richer." },
  hr: { term: "Hazard ratio", text: "How the rate of an outcome in one group compares with another over the follow-up. 0.75 means a 25% lower rate and 1 means no difference. In a cohort it describes an association, not a proven effect." },
  ci: { term: "95% confidence interval", text: "The range of values the data are compatible with. If it crosses the no-difference line (0 for a percent, 1 for a ratio), the study cannot rule out no difference." },
  ratio: { term: "Geometric mean ratio", text: "The typical level in one period divided by the typical level in the other. 0.3 means levels were about 70% lower." },
  conversion: { term: "Conversion years", text: "The first years after a field switches to organic management, while weeds, nitrogen supply and soil biology are still adjusting. Yield gaps measured then are usually wider than in an established system." },
  established: { term: "Established system", text: "Organic management in place for five years or more, past the conversion phase." },
  reference: { term: "Reference system", text: "The system the others are compared with, usually the conventional arm of the same trial. Differences are percentages of its value in the same period." },
  reported: { term: "Reported year", text: "The atlas record gives the year a value was published but not the year it was sampled, so it is placed where it was published. Hollow marks show these." },
  range: { term: "Range reported", text: "The source gives several numbers for this outcome, for different crops, systems or fractions, rather than one effect size. The box shows the lowest and highest of them, whichever way they point." },
  narrative: { term: "No single effect size", text: "The source describes the result in words, or across many comparisons, without one headline number. The finding is listed with its direction and its main caveat." },
  pooled: { term: "Why nothing is pooled", text: "The studies differ in crop, outcome, duration and design. An average across them would not describe any real field, so each result stays on the scale its authors reported." },
};
/** A term a reader can select for its definition. */
export const term = (key, label, cls = "") => html`<button type="button" class="term ${cls}" data-term="${key}">${label || GLOSSARY[key]?.term}</button>`;

/**
 * The scale a finding's number sits on: "pct" (difference in percent), "points" (a difference in
 * percentage points, such as a risk difference), "ratio", or null when it has none.
 */
export function scaleOf(e) {
  if (e.estimate == null && e.estimate_low == null) return null;
  if (e.unit === "pp") return "points";
  return e.unit === "%" || /^percent/i.test(e.measure || "") ? "pct" : "ratio";
}
const baseOf = (scale) => (scale === "ratio" ? 1 : 0);
/** True when a finding carries a number: one value or a reported range. */
export const hasNumber = (e) => e.estimate != null || e.estimate_low != null;
/** Where a finding's number sits on its scale: the value, or the middle of a reported range. */
export const numberAt = (e) => (e.estimate != null ? e.estimate : e.estimate_low != null ? (e.estimate_low + e.estimate_high) / 2 : null);

/**
 * "pos" when the number is above the comparator, "neg" when below, "mixed" when a reported range
 * spans both sides, "zero" for no difference or a 95% interval that includes none, null when the
 * source gives no number.
 */
export function direction(e) {
  const scale = e.scale || scaleOf(e);
  if (!scale) return null;
  const base = baseOf(scale);
  if (e.ci95_low != null && e.ci95_low <= base && e.ci95_high >= base) return "zero";
  if (e.estimate == null) {
    if (e.estimate_low >= base && e.estimate_high > base) return "pos";
    if (e.estimate_high <= base && e.estimate_low < base) return "neg";
    return "mixed";
  }
  return e.estimate > base ? "pos" : e.estimate < base ? "neg" : "zero";
}
export function directionLabel(e) {
  const dir = direction(e);
  if (!dir) return "";
  const versus = /baseline/i.test(e.measure || "") ? "than at baseline" : "than the comparator";
  if (dir === "zero") return e.ci95_low != null ? "No clear difference: the 95% interval includes none" : "No difference";
  return dir === "pos" ? `Higher ${versus}` : dir === "neg" ? `Lower ${versus}` : `Both higher and lower ${versus}`;
}

/** One value on a finding's scale, as text: "+12%", "−30 points", "HR 0.75", "0.297", "4×". */
function formatValue(e, v, scale) {
  if (scale === "pct") return signed(v) + "%";
  if (scale === "points") return signed(v) + " points";
  if (e.unit === "×") return `${v}×`;
  return (e.unit === "HR" || e.unit === "RR" ? e.unit + " " : "") + v;
}

/**
 * { value, label, ci, note, detail } for a finding's number, or null when the source reports none.
 * A reported range reads "+16 to +132%"; a qualifier reads "about −30%" or "more than +40%".
 */
export function estimateParts(e) {
  const scale = e.scale || scaleOf(e);
  if (!scale) return null;
  let value;
  if (e.estimate != null) value = formatValue(e, e.estimate, scale);
  else if (scale === "pct") value = `${signed(e.estimate_low)} to ${signed(e.estimate_high)}%`;
  else if (scale === "points") value = `${signed(e.estimate_low)} to ${signed(e.estimate_high)} points`;
  else if (e.unit === "×") value = `${e.estimate_low}–${e.estimate_high}×`;
  else value = `${formatValue(e, e.estimate_low, scale)}–${e.estimate_high}`;
  if (e.estimate_qualifier) value = `${e.estimate_qualifier} ${value}`;
  let ci = null;
  if (e.ci95_low != null) {
    ci = scale === "pct" ? `95% CI ${signed(e.ci95_low)} to ${signed(e.ci95_high)}%`
      : scale === "points" ? `95% CI ${signed(e.ci95_low)} to ${signed(e.ci95_high)} points`
      : `95% CI ${e.ci95_low}–${e.ci95_high}`;
  }
  const range = e.estimate == null ? "range reported" : null;
  return { value, label: e.estimate_label || null, ci, note: e.estimate_note || null, detail: [e.measure, range, ci].filter(Boolean).join(" · ") };
}

export function methodChips(e) {
  const chips = [];
  if (e.sampling_depth_cm) chips.push(html`<span class="badge">Depth ${e.sampling_depth_cm}</span>`);
  if (e.esm_standardized === true) chips.push(term("esm", "Equivalent soil mass", "badge badge-strong"));
  else if (e.esm_standardized === false) chips.push(term("fixed", "Fixed depth", "badge"));
  const transition = TRANSITION_LABELS[e.transition_status];
  if (transition) chips.push(term(TRANSITION_TERMS[e.transition_status], transition, "badge"));
  return chips.length ? html`<div class="method">${chips}</div>` : "";
}

export function sourceLink(source, label) {
  const url = safeUrl(source?.url);
  if (!url) return "";
  return html`<a class="ext" href="${url}" target="_blank" rel="noopener">${label || source.title}</a>`;
}

/**
 * One finding. `showTrial` adds the trial name (omit inside a trial's own page),
 * `query` highlights search matches. A finding with results by system names them:
 * as links down the trial page (`seriesAnchors`), as buttons that open them elsewhere,
 * or not at all (`showSeries: false`, where they are already shown beside it).
 */
export function findingBlock(e, { showTrial = true, query = null, base = "", idPrefix = "", seriesAnchors = false, showSeries = true } = {}) {
  const est = estimateParts(e);
  const src = e.source;
  const dir = direction(e);
  const measureTerm = e.unit === "HR" ? "hr" : /geometric mean ratio/i.test(e.measure || "") ? "ratio" : null;
  // A community submission (lib/submissions.js) may name a study the atlas does not hold yet.
  const study = !showTrial ? ""
    : e.project ? html`<a class="finding-trial" href="${base}?trial=${e.project.id}" data-trial="${e.project.id}">${e.project.name}</a>`
    : html`<span class="finding-trial">${e.study_name}${e.place ? ` · ${e.place}` : ""}</span>`;
  return html`<article class="finding ${dir ? "dir-" + dir : "dir-none"}${e.community ? " is-community" : ""}" id="${idPrefix}finding-${e.id}" ${raw(e.community ? `data-submission="${esc(e.submissionId)}"` : `data-finding="${esc(e.id)}"`)}>
    <div class="finding-meta">
      <span class="domain">${domainIcon(e.outcome_domain)}${e.outcome_domain}</span>
      ${e.year ? html`<span class="num">${e.year}</span>` : ""}
      ${study}
      ${e.community ? html`<span class="badge badge-community">Community submission</span>` : ""}
    </div>
    <div class="finding-main">
      <h4>${mark(e.outcome, query)}</h4>
      <p class="finding-vs"><b>${mark(e.exposure, query)}</b> <span>compared with</span> <b>${mark(e.comparator, query)}</b></p>
      <p class="finding-text">${mark(e.finding, query)}</p>
      ${methodChips(e)}
      ${e.limitation ? html`<p class="caveat"><b>Caveat.</b> ${mark(e.limitation, query)}</p>` : ""}
      ${showSeries && e.series?.length ? html`<p class="finding-series"><b>Values for each system:</b> ${e.series.map((s, i) => html`${i ? " · " : ""}${seriesAnchors
        ? html`<a href="#series-${s.id}">${s.measure}</a>`
        : html`<button type="button" class="link-btn" data-open-series="${s.id}">${s.measure}</button>`}`)}</p>` : ""}
    </div>
    <div class="finding-aside">
      ${est
        ? html`<div class="estimate">
            <span class="estimate-dir"><i aria-hidden="true"></i>${directionLabel(e)}</span>
            <strong>${est.value}</strong>
            ${est.label ? html`<span class="estimate-label">${est.label}</span>` : ""}
            <span class="estimate-detail">${measureTerm ? term(measureTerm, e.measure) : e.measure}${e.estimate == null ? html` · ${term("range", "range reported")}` : ""}${est.ci ? html` · ${term("ci", est.ci)}` : ""}</span>
            ${est.note ? html`<span class="estimate-note">${est.note}</span>` : ""}
          </div>`
        : html`<div class="estimate estimate-none">${term("narrative", "Reported without a single effect size")}${e.estimate_note ? html`<span class="estimate-note">${e.estimate_note}</span>` : ""}</div>`}
      <div class="finding-foot">
        ${sourceLink(src, "Read the source")}
        ${src?.doi ? html`<span class="doi">doi:${src.doi}</span>` : ""}
        ${e.community ? html`<span class="credit-line">Sent by ${e.credit || "a contributor"}${e.creditAffiliation ? `, ${e.creditAffiliation}` : ""}; published ${e.publishedOn} after an atlas admin checked it. ${e.licenseLabel}.</span>`
          : html`<span class="cite-links"><button type="button" class="link-btn" data-cite="${e.id}">Copy citation</button>
        <button type="button" class="link-btn" data-cite-bib="${e.id}">BibTeX</button></span>`}
      </div>
    </div>
  </article>`;
}

// ---------- Page furniture ----------
/**
 * The band at the top of a view: where you are, one sentence on what it holds,
 * and the handful of numbers worth knowing first.
 * stats: [{ value, unit, label, tone, href, nav, attr }]
 */
export function hero({ kind, kicker, title, lead, stats = [] }) {
  return html`<header class="hero hero--${kind}"><div class="hero-in">
    <div>
      <p class="kicker">${kicker}</p>
      <h1>${title}</h1>
      ${lead ? html`<p class="hero-lead">${lead}</p>` : ""}
    </div>
    ${stats.length ? html`<div class="stats">${stats.map(statTile)}</div>` : ""}
  </div></header>`;
}

export function statTile(stat) {
  const body = html`<b>${stat.value}${stat.unit ? html`<small>${stat.unit}</small>` : ""}</b><span>${stat.label}</span>`;
  const cls = `stat ${stat.tone ? "stat--" + stat.tone : ""}`;
  if (stat.href) return html`<a class="${cls}" href="${stat.href}" ${stat.nav ? raw(`data-nav="${stat.nav}"`) : ""}>${body}</a>`;
  if (stat.action) return html`<button type="button" class="${cls}" data-stat="${stat.action}">${body}</button>`;
  return html`<div class="${cls}">${body}</div>`;
}

/** A tinted box for the one thing a reader should not miss. tone: "", "sun", "sky", "rose". */
export function callout({ tone = "", glyph = "info", title, body, extra = "" }) {
  return html`<div class="callout ${tone ? "callout--" + tone : ""}">
    <span class="callout-icon" aria-hidden="true">${icon(glyph)}</span>
    <b>${title}</b>
    ${[].concat(body).map((line) => html`<p>${line}</p>`)}
    ${extra}
  </div>`;
}

/** Licence, version and where to report a problem; the same on every page. */
export function siteFoot(atlas, { base = "" } = {}) {
  const repo = "https://github.com/" + ((globalThis.ATLAS_CONFIG || {}).githubRepo || "Saurav12das/organic-research-atlas");
  const lic = atlas.license || {};
  return html`<footer class="app-foot">
    <span>
      <span>Organic Research Atlas${atlas.version ? ` · version ${atlas.version}` : ""}</span>
      ${lic.data ? html`<span>Data <a class="ext" href="${lic.data.url}" target="_blank" rel="license noopener">${lic.data.id.replace(/-/g, " ")}</a></span>` : ""}
      ${lic.code ? html`<span>Code <a class="ext" href="${repo}/blob/main/LICENSE" target="_blank" rel="noopener">${lic.code.id}</a></span>` : ""}
    </span>
    <span>
      <a href="${base}?view=about" data-nav="about">About and contact</a>
      <a href="${base}?view=data" data-nav="data">Download the data</a>
      <a class="ext" href="${repo}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">What changed</a>
      <a class="ext" href="${repo}/issues/new/choose" target="_blank" rel="noopener">Report a problem</a>
    </span>
  </footer>`;
}

// ---------- Citations ----------
export function citePublication(pub) {
  const authors = pub.authors?.length ? pub.authors.join("; ") : (pub.project?.name || "Unknown");
  const year = pub.year ? ` (${pub.year}). ` : ". ";
  const venue = pub.venue ? ` ${pub.venue}.` : "";
  const link = pub.doi ? ` https://doi.org/${pub.doi}` : (pub.url ? ` ${pub.url}` : "");
  return `${authors}${year}${pub.title}.${venue}${link}`.trim();
}

export function bibtexPublication(pub) {
  const type = pub.doc_type === "Chapter / thesis" ? "incollection" : pub.doc_type === "Report / synthesis" ? "techreport" : "article";
  const clean = (s) => String(s || "").replace(/[{}]/g, "");
  return [
    `@${type}{${String(pub.id).replace(/[^a-zA-Z0-9_-]/g, "")},`,
    `  title = {${clean(pub.title)}},`,
    `  author = {${pub.authors?.length ? pub.authors.join(" and ") : "Unknown"}},`,
    pub.year ? `  year = {${pub.year}},` : null,
    pub.venue ? `  journal = {${clean(pub.venue)}},` : null,
    pub.doi ? `  doi = {${pub.doi}},` : null,
    pub.url ? `  url = {${pub.url}},` : null,
    pub.project ? `  note = {Indexed in the Organic Research Atlas (${pub.project.name})}` : null,
    "}",
  ].filter(Boolean).join("\n");
}

export function citeFinding(e, publications = []) {
  const linked = publications.find((p) => p.evidence_id === e.id);
  if (linked) return citePublication(linked);
  const src = e.source;
  const title = src?.title || e.project.name;
  const year = e.year ? ` (${e.year}). ` : ". ";
  const link = src?.doi ? `https://doi.org/${src.doi}` : (src?.url || "");
  const parts = title.split(/\s+[·—–]\s+/);
  const authors = parts.length >= 2 ? parts[0].trim() : (e.project.team.map((t) => t.person.name).join(", ") || e.project.name);
  const work = parts.length >= 2 ? parts.slice(1).join(" — ").trim() : title;
  return `${authors}${year}${work}. Indexed in the Organic Research Atlas (${e.project.name}). ${link}`.trim();
}

export function bibtexFinding(e, publications = []) {
  const linked = publications.find((p) => p.evidence_id === e.id);
  if (linked) return bibtexPublication(linked);
  const src = e.source;
  const clean = (s) => String(s || "").replace(/[{}]/g, "");
  const authors = e.project.team.map((t) => t.person.name).join(" and ") || "Organic Research Atlas contributors";
  return [
    `@article{${String(e.id).replace(/[^a-zA-Z0-9_-]/g, "")},`,
    `  title = {${clean(src?.title || e.project.name)}},`,
    `  author = {${authors}},`,
    e.year ? `  year = {${e.year}},` : null,
    src?.doi ? `  doi = {${src.doi}},` : null,
    src?.url ? `  url = {${src.url}},` : null,
    `  note = {Indexed in the Organic Research Atlas (${e.project.name})}`,
    "}",
  ].filter(Boolean).join("\n");
}

export const PUB_STATUS = {
  verified: { label: "Checked against source", cls: "badge-strong" },
  measures_only: { label: "Measures only", cls: "badge-warn" },
  catalog_only: { label: "Title only", cls: "badge-warn" },
  pending: { label: "Pending details", cls: "badge-warn" },
};

export { raw };
