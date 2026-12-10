// Shared presentation: how a finding, an estimate and a citation are shown everywhere.
import { html, raw, safeUrl, signed, icon } from "./util.js";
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
  narrative: { term: "No single effect size", text: "The source describes the result in words, or across many comparisons, without one headline number. The finding is listed with its direction and its main caveat." },
  pooled: { term: "Why nothing is pooled", text: "The studies differ in crop, outcome, duration and design. An average across them would not describe any real field, so each result stays on the scale its authors reported." },
};
/** A term a reader can select for its definition. */
export const term = (key, label, cls = "") => html`<button type="button" class="term ${cls}" data-term="${key}">${label || GLOSSARY[key]?.term}</button>`;

/** "pos" when the estimate is above the comparator, "neg" when below, null when no number is reported. */
export function direction(e) {
  if (e.estimate == null) return null;
  const base = e.scale === "ratio" ? 1 : 0;
  return e.estimate > base ? "pos" : e.estimate < base ? "neg" : "zero";
}
export function directionLabel(e) {
  const dir = direction(e);
  if (!dir) return "";
  const versus = /baseline/i.test(e.measure || "") ? "than at baseline" : "than the comparator";
  return dir === "pos" ? `Higher ${versus}` : dir === "neg" ? `Lower ${versus}` : "No difference";
}

/** { value, detail } for a numeric estimate, or null when the source reports no single number. */
export function estimateParts(e) {
  if (e.estimate == null) return null;
  if (e.scale === "pct") {
    const ci = e.ci95_low != null ? `95% CI ${signed(e.ci95_low)} to ${signed(e.ci95_high)}%` : null;
    return { value: signed(e.estimate) + "%", ci, detail: [e.measure, ci].filter(Boolean).join(" · ") };
  }
  const prefix = e.unit === "HR" ? "HR " : "";
  const ci = e.ci95_low != null ? `95% CI ${e.ci95_low}–${e.ci95_high}` : null;
  return { value: prefix + e.estimate, ci, detail: [e.measure, ci].filter(Boolean).join(" · ") };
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
 * `query` highlights search matches.
 */
export function findingBlock(e, { showTrial = true, query = null, base = "", idPrefix = "" } = {}) {
  const est = estimateParts(e);
  const src = e.source;
  const dir = direction(e);
  const measureTerm = e.unit === "HR" ? "hr" : /geometric mean ratio/i.test(e.measure || "") ? "ratio" : null;
  return html`<article class="finding ${dir ? "dir-" + dir : "dir-none"}" id="${idPrefix}finding-${e.id}" data-finding="${e.id}">
    <div class="finding-meta">
      <span class="domain">${domainIcon(e.outcome_domain)}${e.outcome_domain}</span>
      ${e.year ? html`<span class="num">${e.year}</span>` : ""}
      ${showTrial ? html`<a class="finding-trial" href="${base}?trial=${e.project.id}" data-trial="${e.project.id}">${e.project.name}</a>` : ""}
    </div>
    <div class="finding-main">
      <h4>${mark(e.outcome, query)}</h4>
      <p class="finding-vs"><b>${mark(e.exposure, query)}</b> <span>compared with</span> <b>${mark(e.comparator, query)}</b></p>
      <p class="finding-text">${mark(e.finding, query)}</p>
      ${methodChips(e)}
      ${e.limitation ? html`<p class="caveat"><b>Caveat.</b> ${mark(e.limitation, query)}</p>` : ""}
    </div>
    <div class="finding-aside">
      ${est
        ? html`<div class="estimate">
            <span class="estimate-dir"><i aria-hidden="true"></i>${directionLabel(e)}</span>
            <strong>${est.value}</strong>
            <span class="estimate-detail">${measureTerm ? term(measureTerm, e.measure) : e.measure}${est.ci ? html` · ${term("ci", est.ci)}` : ""}</span>
          </div>`
        : html`<div class="estimate estimate-none">${term("narrative", "Reported without a single effect size")}</div>`}
      <div class="finding-foot">
        ${sourceLink(src, "Read the source")}
        ${src?.doi ? html`<span class="doi">doi:${src.doi}</span>` : ""}
        <span class="cite-links"><button type="button" class="link-btn" data-cite="${e.id}">Copy citation</button>
        <button type="button" class="link-btn" data-cite-bib="${e.id}">BibTeX</button></span>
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
