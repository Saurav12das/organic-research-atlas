// How an item shared by a program team is shown, here and on the trial pages.
import { html, raw } from "./util.js";
import { ITEM_KINDS, RELATIONS, LICENSES } from "./community.js";

const STATUS = {
  draft: ["Draft, only you can see it", "badge-warn"],
  submitted: ["Waiting for a program lead", "badge-warn"],
  declined: ["Not published", "badge-warn"],
  archived: ["Archived", ""],
};

export function statusBadge(item) {
  if (item.status === "published") {
    return item.visibility === "public"
      ? html`<span class="badge badge-strong">Public</span>`
      : html`<span class="badge">Team only</span>`;
  }
  const [label, cls] = STATUS[item.status] || [item.status, ""];
  return html`<span class="badge ${cls}">${label}</span>`;
}

function when(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * One item. opts.base: path to the site root; opts.actions: extra buttons (html);
 * opts.graphFor(nodeId): href for a graph node chip, or null to show it as text.
 */
export function itemCard(item, { base = "", actions = "", graphFor = null, showProgram = false, programName = "" } = {}) {
  const kind = ITEM_KINDS[item.kind] || { label: item.kind };
  const links = item.item_links || [];
  const finding = item.kind === "finding" && item.finding ? item.finding : null;
  const doiLink = item.doi ? `https://doi.org/${item.doi}` : "";
  const by = [item.authors?.length ? item.authors.slice(0, 6).join("; ") + (item.authors.length > 6 ? " et al." : "") : "", item.venue].filter(Boolean).join(" · ");
  return html`<article class="item item--${item.kind}" id="item-${item.id}">
    <div class="item-meta">
      <span class="item-kind">${kind.label}</span>
      ${item.year ? html`<span class="num">${item.year}</span>` : ""}
      ${item.event_date ? html`<span class="num">${when(item.event_date)}</span>` : ""}
      ${statusBadge(item)}
      ${showProgram ? html`<span class="badge">${programName || item.program_id}</span>` : ""}
    </div>
    <h3 class="item-title">${doiLink || item.url
      ? html`<a class="ext" href="${doiLink || item.url}" target="_blank" rel="noopener">${item.title}</a>`
      : item.title}</h3>
    ${by ? html`<p class="item-by">${by}</p>` : ""}
    ${finding ? html`<p class="item-finding"><b>${finding.exposure || "Treatment"}</b> compared with <b>${finding.comparator || "the comparator"}</b>${finding.outcome ? html`: ${finding.outcome}` : ""}${finding.direction ? html` · <i>${finding.direction}</i>` : ""}${finding.estimate ? html` · <span class="num">${finding.estimate}${finding.unit ? " " + finding.unit : ""}</span>` : ""}</p>` : ""}
    ${item.summary ? html`<p class="item-summary">${item.summary}</p>` : ""}
    ${finding?.limitation ? html`<p class="caveat"><b>Caveat.</b> ${finding.limitation}</p>` : ""}
    ${links.length ? html`<p class="item-links"><span class="chips-label">In the graph</span>${links.map((l) => {
      const href = graphFor ? graphFor(l.node_id) : null;
      const text = html`<span class="muted">${RELATIONS[l.relation] || l.relation}</span> ${l.label || l.node_id}`;
      return href ? html`<a class="chip" href="${href}" ${href.startsWith("?view=graph") ? raw('data-nav="graph"') : ""}>${text}</a>` : html`<span class="chip">${text}</span>`;
    })}</p>` : ""}
    ${(item.attachments || []).length ? html`<p class="item-files">${item.attachments.map((f) => html`<button type="button" class="link-btn" data-file="${f.path}">${f.name || "File"}</button>`)}</p>` : ""}
    ${item.status === "declined" && item.review_note ? html`<p class="item-note"><b>From the program lead:</b> ${item.review_note}</p>` : ""}
    <p class="item-foot">
      <span>${item.author_name ? html`Shared by ${item.author_name}${item.author_affiliation ? html`, ${item.author_affiliation}` : ""}` : "Shared by the program team"}${item.published_at || item.created_at ? html` · ${when(item.published_at || item.created_at)}` : ""}</span>
      <span>${LICENSES[item.license]?.split(":")[0] || item.license}${item.training_consent ? raw(' · <span title="The author agreed that this item may be used to train open agricultural AI models">Open for AI training</span>') : ""}</span>
    </p>
    ${actions ? html`<div class="btn-row item-actions">${actions}</div>` : ""}
  </article>`;
}
