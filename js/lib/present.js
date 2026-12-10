// Shared presentation: how a finding, an estimate and a citation are shown everywhere.
import { html, raw, safeUrl, signed } from "./util.js";
import { mark } from "./search.js";

const TRANSITION_LABELS = {
  "Mature (>=5 yrs)": "Established system, 5+ years",
  "Conversion (<5 yrs)": "Conversion years",
  "Transition + established": "Conversion and established years",
};

/** { value, detail } for a numeric estimate, or null when the source reports no single number. */
export function estimateParts(e) {
  if (e.estimate == null) return null;
  if (e.scale === "pct") {
    const ci = e.ci95_low != null ? `95% CI ${signed(e.ci95_low)} to ${signed(e.ci95_high)}%` : null;
    return { value: signed(e.estimate) + "%", detail: [e.measure, ci].filter(Boolean).join(" · ") };
  }
  const prefix = e.unit === "HR" ? "HR " : "";
  const ci = e.ci95_low != null ? `95% CI ${e.ci95_low}–${e.ci95_high}` : null;
  return { value: prefix + e.estimate, detail: [e.measure, ci].filter(Boolean).join(" · ") };
}

export function methodChips(e) {
  const chips = [];
  if (e.sampling_depth_cm) chips.push(html`<span class="badge">Depth ${e.sampling_depth_cm}</span>`);
  if (e.esm_standardized === true) {
    chips.push(html`<span class="badge badge-strong" title="Carbon stocks compared on an equivalent soil mass basis">Equivalent soil mass</span>`);
  } else if (e.esm_standardized === false) {
    chips.push(html`<span class="badge" title="Compared at fixed depth, not corrected to equivalent soil mass">Fixed depth</span>`);
  }
  const transition = TRANSITION_LABELS[e.transition_status];
  if (transition) chips.push(html`<span class="badge">${transition}</span>`);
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
export function findingBlock(e, { showTrial = true, query = null, base = "" } = {}) {
  const est = estimateParts(e);
  const src = e.source;
  return html`<article class="finding" id="finding-${e.id}" data-finding="${e.id}">
    <div class="finding-meta">
      <span class="domain">${e.outcome_domain}</span>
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
        ? html`<div class="estimate"><strong>${est.value}</strong><span>${est.detail}</span></div>`
        : html`<div class="estimate estimate-none"><span>Reported without a single effect size</span></div>`}
      <div class="finding-foot">
        ${sourceLink(src, "Read the source")}
        ${src?.doi ? html`<span class="doi">doi:${src.doi}</span>` : ""}
        <span class="cite-links"><button type="button" class="link-btn" data-cite="${e.id}">Copy citation</button>
        <button type="button" class="link-btn" data-cite-bib="${e.id}">BibTeX</button></span>
      </div>
    </div>
  </article>`;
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
