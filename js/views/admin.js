// Admin: for atlas admins. First the site accounts that wait for approval, then the studies
// sent in through Add a study, then the program requests that only an admin decides: a
// program's first lead, and programs proposed from outside the atlas. The database checks
// every decision; this page only asks for them.
// ?view=admin[&accounts=pending|approved|rejected|all][&studies=submitted|changes_requested|published|declined|all]
import { $, html, raw, setHTML, plural, toast, icon, safeUrl, copyText } from "../lib/util.js";
import { hero, siteFoot, callout } from "../lib/present.js";
import { community } from "../lib/community.js";
import { atlasRecord, LICENSE_LABELS } from "../lib/submissions.js";

const FILTERS = [
  ["pending", "Waiting"],
  ["approved", "Approved"],
  ["rejected", "Not approved"],
  ["all", "All"],
];
const STATUS_BADGE = {
  pending: ["badge-warn", "Waiting"],
  approved: ["badge-strong", "Approved"],
  rejected: ["badge-rose", "Not approved"],
};
const STUDY_FILTERS = [
  ["submitted", "Waiting"],
  ["changes_requested", "Changes requested"],
  ["published", "Published"],
  ["declined", "Not published"],
  ["all", "All"],
];
const STUDY_BADGE = {
  submitted: ["badge-warn", "Waiting for review"],
  changes_requested: ["badge-rose", "Changes requested"],
  published: ["badge-strong", "Published"],
  declined: ["badge", "Not published"],
};
const MEMBERSHIP_LABEL = { requested: "asked to join", active: "member", declined: "declined", left: "left" };

const day = (value) => (value ? new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

export function mount({ atlas, route, root }) {
  const el = $("#admin-root", root);
  const state = {
    filter: "pending", user: null, profile: null, accounts: [], everyone: new Map(), queue: [], counts: null, error: "", missing: false,
    studyFilter: "submitted", studies: [], studyCounts: null, studiesMissing: false,
  };
  // Findings the atlas already holds, by the DOI of their paper, to set beside a study sent in.
  const byDoi = new Map();
  for (const e of atlas.evidence) {
    const doi = (e.source?.doi || "").toLowerCase();
    if (doi) byDoi.set(doi, [...(byDoi.get(doi) || []), e]);
  }

  async function refresh() {
    state.error = "";
    state.missing = false;
    state.user = await community.user();
    state.profile = state.user ? await community.profile() : null;
    if (!state.profile?.is_admin) return;
    try {
      const status = state.filter === "all" ? null : state.filter;
      const [accounts, everyone, queue, counts] = await Promise.all([
        community.adminAccounts(status),
        community.adminAccounts(null),
        community.adminQueue(),
        community.adminCounts(),
      ]);
      state.accounts = accounts;
      state.everyone = new Map(everyone.map((a) => [a.user_id, a]));
      state.queue = queue;
      state.counts = counts;
    } catch (error) {
      // The account-approval migration has not been run on this database yet.
      state.missing = /admin_accounts|admin_counts|function .* does not exist|schema cache/i.test(error.message);
      state.error = error.message;
      state.queue = await community.adminQueue().catch(() => []);
    }
    try {
      const [studies, studyCounts] = await Promise.all([
        community.adminSubmissions(state.studyFilter === "all" ? null : state.studyFilter),
        community.submissionCounts(),
      ]);
      state.studies = studies;
      state.studyCounts = studyCounts;
      state.studiesMissing = false;
    } catch (error) {
      // The study-submission migration has not been run on this database yet.
      state.studies = [];
      state.studyCounts = null;
      state.studiesMissing = /admin_submissions|submission_counts|submission_status|function .* does not exist|schema cache/i.test(error.message);
      if (!state.studiesMissing) state.error = state.error || error.message;
    }
  }

  function head() {
    const c = state.counts;
    return hero({
      kind: "programs",
      kicker: "Atlas admin",
      title: "Accounts, studies and requests",
      lead: "Approve the people who create accounts, check the studies they send in, then the first lead of each program and any program proposed from outside the atlas. Program leads approve their own teams. Everything public on the atlas stays open to read whatever you decide here.",
      stats: c ? [
        { value: c.pending_accounts, label: "accounts waiting", tone: "clover" },
        ...(state.studyCounts ? [{ value: state.studyCounts.submitted, label: "studies to review", tone: "sun" }] : []),
        { value: c.lead_requests, label: "lead requests", tone: "cool" },
        { value: c.proposed_programs, label: "proposed programs", tone: "field" },
      ] : [],
    });
  }

  function accountCard(a) {
    const self = a.user_id === state.user.id;
    const [badgeClass, badgeText] = STATUS_BADGE[a.is_admin ? "approved" : a.account_status] || ["", a.account_status];
    const site = safeUrl(a.website);
    const programs = a.programs || [];
    const noteId = `note-${a.user_id}`;
    return html`<li class="panel account-card" data-account="${a.user_id}">
      <div class="account-main">
        <div class="account-who">
          <b>${a.display_name || a.email}</b>
          <span class="badge ${badgeClass}">${badgeText}</span>
          ${a.is_admin ? html`<span class="badge badge-strong">Atlas admin</span>` : ""}
          ${self ? html`<span class="badge">You</span>` : ""}
        </div>
        <span class="muted">${[a.job_title, a.affiliation].filter(Boolean).join(", ") || "No affiliation given"}</span>
        <span class="account-facts">
          <span>${icon("mail")}${a.email}</span>
          <span>${a.email_confirmed_at ? html`${icon("check")}Email confirmed` : html`${icon("alert")}Email not confirmed`}</span>
          <span>Signed up ${day(a.signed_up_at)}</span>
          ${a.last_sign_in_at ? html`<span>Last signed in ${day(a.last_sign_in_at)}</span>` : ""}
          ${a.orcid ? html`<a class="ext" href="https://orcid.org/${a.orcid}" target="_blank" rel="noopener">ORCID ${a.orcid}</a>` : ""}
          ${site ? html`<a class="ext" href="${site}" target="_blank" rel="noopener">Web page</a>` : ""}
        </span>
        ${a.access_note ? html`<p class="account-note"><span class="sr-only">Their note: </span>“${a.access_note}”</p>` : html`<p class="muted account-note">No note from them.</p>`}
        ${programs.length ? html`<ul class="account-programs" aria-label="Programs">${programs.map((m) => html`<li>
          <b>${m.program_name}</b>: ${m.role === "lead" ? "lead" : "member"}, ${MEMBERSHIP_LABEL[m.status] || m.status}${m.title ? ` (${m.title})` : ""}${m.decided_by && m.status === "active" ? ` · let in by ${m.decided_by}` : ""}${m.message ? html` · <i>“${m.message}”</i>` : ""}
        </li>`)}</ul>` : ""}
        ${a.reviewed_at ? html`<span class="note-line">${a.account_status === "rejected" ? "Not approved" : "Approved"} ${a.reviewed_by_name ? `by ${a.reviewed_by_name} ` : ""}on ${day(a.reviewed_at)}${a.review_note ? ` · “${a.review_note}”` : ""}</span>` : ""}
      </div>
      ${a.is_admin || self ? html`<p class="note-line account-actions">${self ? "Your own account is not reviewed here." : "Admins are always approved. Remove admin rights in the SQL editor first."}</p>`
        : html`<div class="account-actions">
          <label><span class="label">Note with the decision <span class="muted">(optional; the person sees it if not approved)</span></span>
            <input class="field" id="${noteId}" maxlength="600" value="${a.account_status === "pending" ? "" : a.review_note || ""}"></label>
          <span class="btn-row">
            ${a.account_status !== "approved" ? html`<button type="button" class="btn btn-sm btn-primary" data-review="${a.user_id}" data-status="approved">Approve</button>` : ""}
            ${a.account_status !== "rejected" ? html`<button type="button" class="btn btn-sm" data-review="${a.user_id}" data-status="rejected">Reject</button>` : ""}
            ${a.account_status !== "pending" ? html`<button type="button" class="btn btn-sm btn-ghost" data-review="${a.user_id}" data-status="pending">Move back to waiting</button>` : ""}
          </span>
        </div>`}
    </li>`;
  }

  function accountsSection() {
    const c = state.counts;
    const count = (key) => (!c ? "" : key === "pending" ? c.pending_accounts : [...state.everyone.values()].filter((a) => key === "all" || a.account_status === key).length);
    return html`<section class="block" aria-labelledby="accounts-title"><div class="block-head"><div>
        <h2 id="accounts-title">Site accounts</h2>
        <p>Everyone who creates an account waits here until an admin approves it. Until then they read what any visitor reads and can ask to join a program, but no lead can let them in. Check the person against a public source (their institution's page, ORCID, a colleague) before approving.</p></div>
        <div class="block-tools"><div class="seg" role="group" aria-label="Show accounts">${FILTERS.map(([key, label]) => html`<button type="button" data-filter="${key}" aria-pressed="${String(state.filter === key)}">${label}${c ? html` <span class="n">${count(key)}</span>` : ""}</button>`)}</div></div></div>
      ${state.accounts.length ? html`<ul class="queue account-list">${state.accounts.map(accountCard)}</ul>`
        : html`<div class="empty panel"><strong>${state.filter === "pending" ? "No accounts are waiting." : "No accounts here."}</strong>${state.filter === "pending" ? "New sign-ups appear here." : ""}</div>`}
    </section>`;
  }

  function studyCard(s) {
    const [badge, label] = STUDY_BADGE[s.status] || ["badge", s.status];
    const project = s.atlas_project_id ? atlas.projects.get(s.atlas_project_id) : null;
    const approved = s.account_status === "approved";
    const [accountBadge, accountLabel] = STATUS_BADGE[s.account_status] || ["", s.account_status];
    const why = `study-why-${s.id}`;
    const noteId = `study-note-${s.id}`;
    const estimate = s.estimate != null
      ? `${s.estimate}${s.unit ? " " + s.unit : ""}${s.measure ? ` (${s.measure})` : ""}${s.ci95_low != null ? `, 95% CI ${s.ci95_low} to ${s.ci95_high}` : ""}` : "";
    const protocol = [s.sampling_depth ? `depth ${s.sampling_depth}` : "", s.esm_standardized === true ? "equivalent soil mass" : s.esm_standardized === false ? "fixed depth" : "",
      s.transition_status, s.nutrient_source ? `nutrients: ${s.nutrient_source}` : ""].filter(Boolean).join(" · ");
    const known = s.doi ? byDoi.get(s.doi.toLowerCase()) : null;
    const fact = (term, value) => (value ? html`<div><dt>${term}</dt><dd>${value}</dd></div>` : "");
    return html`<li class="panel account-card study-card" data-study="${s.id}">
      <div class="account-main">
        <div class="account-who">
          <b>${s.study_name}</b>
          <span class="badge ${badge}">${label}</span>
          <span class="badge">${project ? `Atlas study: ${project.short}` : "New study"}</span>
        </div>
        <span class="muted">${[s.design, [s.city, s.country].filter(Boolean).join(", "), s.lat != null ? `${s.lat}, ${s.lng}` : ""].filter(Boolean).join(" · ") || "No place given"}</span>
        <dl class="study-facts">
          ${fact("Paper", html`${s.citation || ""}${s.year ? ` (${s.year})` : ""} ${s.doi ? html`<a class="ext" href="https://doi.org/${s.doi}" target="_blank" rel="noopener">doi:${s.doi}</a>` : ""}`)}
          ${fact("Researchers", [(s.researchers || []).join("; "), s.institution, s.orcid ? `ORCID ${s.orcid}` : ""].filter(Boolean).join(" · "))}
          ${fact("Outcome", `${s.outcome_domain}${s.outcome ? `: ${s.outcome}` : ""}`)}
          ${fact("Compared", html`<b>${s.exposure}</b> with <b>${s.comparator}</b>`)}
          ${fact("Finding", s.finding)}
          ${fact("Estimate", estimate)}
          ${fact("Caveat", s.limitation)}
          ${fact("Protocol", protocol)}
          ${fact("Licence", `${LICENSE_LABELS[s.license] || s.license}; ${s.training_consent ? "may" : "may not"} be used to train AI models`)}
        </dl>
        ${known ? html`<p class="note-line">The atlas already holds ${plural(known.length, "finding")} from this paper: ${known.map((e) => e.outcome).join("; ")}.</p>` : ""}
        <span class="account-facts">
          <span><span>Sent by <b>${s.submitter_name || s.email}</b>${s.submitter_affiliation ? `, ${s.submitter_affiliation}` : ""}</span></span>
          <span>${icon("mail")}${s.email}</span>
          <span>${day(s.created_at)}${s.updated_at && s.updated_at.slice(0, 16) !== s.created_at.slice(0, 16) ? `, edited ${day(s.updated_at)}` : ""}</span>
          <span class="badge ${accountBadge}">Site account: ${String(accountLabel).toLowerCase()}</span>
        </span>
        ${s.collaboration_note ? html`<p class="account-note"><span class="sr-only">Their note: </span>“${s.collaboration_note}”</p>` : ""}
        ${s.reviewed_at ? html`<span class="note-line">${label} ${s.reviewed_by_name ? `by ${s.reviewed_by_name} ` : ""}on ${day(s.reviewed_at)}${s.review_note ? ` · “${s.review_note}”` : ""}</span>` : ""}
      </div>
      <div class="account-actions">
        <label><span class="label">Note to the sender <span class="muted">(needed to ask for changes)</span></span>
          <textarea class="field" id="${noteId}" rows="2" maxlength="1000">${s.status === "submitted" ? "" : s.review_note || ""}</textarea></label>
        <span class="btn-row">
          ${s.status !== "published" ? html`<button type="button" class="btn btn-sm btn-primary" data-review-study="${s.id}" data-status="published" ${approved ? "" : raw(`disabled aria-describedby="${why}"`)}>Publish</button>` : ""}
          ${s.status === "submitted" ? html`<button type="button" class="btn btn-sm" data-review-study="${s.id}" data-status="changes_requested">Ask for changes</button>` : ""}
          ${s.status === "submitted" || s.status === "changes_requested" ? html`<button type="button" class="btn btn-sm" data-review-study="${s.id}" data-status="declined">Decline</button>` : ""}
          ${s.status === "published" ? html`<a class="btn btn-sm" href="?view=evidence&submission=${s.id}" data-nav="evidence">See it on the atlas</a>
            <button type="button" class="btn btn-sm btn-ghost" data-review-study="${s.id}" data-status="submitted" data-unpublish>Unpublish</button>` : ""}
          ${s.status === "declined" || s.status === "changes_requested" ? html`<button type="button" class="btn btn-sm btn-ghost" data-review-study="${s.id}" data-status="submitted">Move back to waiting</button>` : ""}
          ${s.status === "declined" ? html`<button type="button" class="btn btn-sm btn-ghost" data-delete-study="${s.id}">Delete</button>` : ""}
          <button type="button" class="btn btn-sm btn-ghost" data-copy-study="${s.id}">Copy as atlas JSON</button>
        </span>
        ${approved || s.status === "published" ? "" : html`<span class="note-line" id="${why}">Approve ${s.submitter_name || "the sender"}'s site account above before publishing.</span>`}
      </div>
    </li>`;
  }

  function studiesSection() {
    const c = state.studyCounts;
    const count = (key) => (!c ? "" : key === "all" ? c.submitted + c.changes_requested + c.published + c.declined : c[key]);
    return html`<section class="block" aria-labelledby="studies-title"><div class="block-head"><div>
        <h2 id="studies-title">Study submissions</h2>
        <p>Studies sent in through <a href="?view=contribute" data-nav="contribute">Add a study</a>. Check each against the paper. Publishing shows it on the atlas as a community submission, credited to the sender; it stays out of the curated dataset and its downloads until it is added to content/ (Copy as atlas JSON). A study is published only once the sender's site account is approved.</p></div>
        ${state.studiesMissing ? "" : html`<div class="block-tools"><div class="seg" role="group" aria-label="Show studies">${STUDY_FILTERS.map(([key, text]) => html`<button type="button" data-study-filter="${key}" aria-pressed="${String(state.studyFilter === key)}">${text}${c ? html` <span class="n">${count(key)}</span>` : ""}</button>`)}</div></div>`}</div>
      ${state.studiesMissing ? callout({ tone: "sun", glyph: "alert", title: "Study submissions are not set up on the database yet",
          body: ["Upgrade the database with supabase/live-upgrade/README.md: it adds study submissions together with account approval. Until then, Add a study cannot send anything."] })
        : state.studies.length ? html`<ul class="queue account-list">${state.studies.map(studyCard)}</ul>`
        : html`<div class="empty panel"><strong>${state.studyFilter === "submitted" ? "No studies are waiting." : "No studies here."}</strong>${state.studyFilter === "submitted" ? "Studies sent in through Add a study appear here." : ""}</div>`}
    </section>`;
  }

  function leadRequests() {
    const rows = state.queue.filter((r) => r.kind === "lead-request");
    return html`<section class="block" aria-labelledby="leads-title"><div class="block-head"><div>
        <h2 id="leads-title">Program lead requests ${rows.length ? html`<span class="n">${rows.length}</span>` : ""}</h2>
        <p>The first lead of each program is approved by an admin; after that, the program's leads approve their own team in the program's Team tab. These are separate from account approval: approve the person's site account first.</p></div></div>
      ${rows.length ? html`<ul class="queue">${rows.map((r) => {
        const account = state.everyone.get(r.user_id);
        const status = account ? (account.is_admin ? "approved" : account.account_status) : "approved";
        const self = r.user_id === state.user.id;
        const blocked = status !== "approved";
        const why = `why-${r.program_id}-${r.user_id}`;
        return html`<li class="panel queue-row">
          <div><b>${self ? `You asked to lead ${r.program_name}` : `${r.display_name} wants to lead ${r.program_name}`}</b>
            <span class="muted">${[r.affiliation, r.email, day(r.created_at)].filter(Boolean).join(" · ")}</span>
            ${blocked ? html`<span><span class="badge ${STATUS_BADGE[status][0]}">Site account: ${STATUS_BADGE[status][1].toLowerCase()}</span></span>` : ""}
            ${r.message ? html`<p>“${r.message}”</p>` : ""}
            ${blocked ? html`<span class="note-line" id="${why}">Approve their site account above first.</span>` : ""}
            ${self ? html`<span class="note-line">Your own request: approving it is recorded with your name as the decider.</span>` : ""}</div>
          <span class="btn-row">
            <button type="button" class="btn btn-sm btn-primary" data-decide="${r.program_id}" data-user="${r.user_id}" data-status="active" ${blocked ? raw(`disabled aria-describedby="${why}"`) : ""}>Approve as lead</button>
            <button type="button" class="btn btn-sm" data-decide="${r.program_id}" data-user="${r.user_id}" data-status="declined">Decline</button>
            <a class="btn btn-sm btn-ghost" href="?view=programs&program=${r.program_id}" data-nav="programs">Program</a>
          </span>
        </li>`;
      })}</ul>` : html`<div class="empty panel"><strong>No lead requests.</strong>When someone says they lead a program that has no lead yet, it appears here.</div>`}
    </section>`;
  }

  function proposedPrograms() {
    const rows = state.queue.filter((r) => r.kind === "proposed-program");
    return html`<section class="block" aria-labelledby="proposed-title"><div class="block-head"><div>
        <h2 id="proposed-title">Proposed programs ${rows.length ? html`<span class="n">${rows.length}</span>` : ""}</h2>
        <p>Programs that are not studies in the atlas yet. Listing one makes it public and open for requests.</p></div></div>
      ${rows.length ? html`<ul class="queue">${rows.map((r) => html`<li class="panel queue-row">
        <div><b>${r.program_name}</b>
          <span class="muted">Proposed by ${[r.display_name, r.affiliation, r.email].filter(Boolean).join(" · ") || "unknown"} · ${day(r.created_at)}</span></div>
        <span class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-list-program="${r.program_id}">List it</button>
          <a class="btn btn-sm btn-ghost" href="?view=programs&program=${r.program_id}" data-nav="programs">Details</a></span>
      </li>`)}</ul>` : html`<div class="empty panel"><strong>No proposed programs.</strong></div>`}
    </section>`;
  }

  let rendering = 0;
  async function render() {
    const mine = ++rendering;
    if (!community.enabled) {
      setHTML(el, html`<div class="page">${callout({ tone: "sun", glyph: "info", title: "Sign-in is not switched on for this copy of the site", body: "The admin dashboard needs the program database. See supabase/README.md." })}</div>`);
      return;
    }
    setHTML(el, html`<div class="page"><p class="note-line">Loading…</p></div>`);
    await refresh().catch((error) => { state.error = error.message; });
    if (mine !== rendering) return;
    if (!state.user) {
      setHTML(el, html`${head()}<div class="page">${callout({ tone: "sky", glyph: "info", title: "Sign in as an atlas admin",
        body: html`This page is for the atlas admins. <a href="?view=programs#auth" data-nav="programs">Sign in on the Programs page</a>, then come back.` })}</div>${siteFoot(atlas)}`);
      return;
    }
    if (!state.profile?.is_admin) {
      setHTML(el, html`${head()}<div class="page">${callout({ tone: "sky", glyph: "info", title: "This page is for atlas admins",
        body: [html`You are signed in as ${state.user.email}, which is not an atlas admin. Program leads approve their team in their program's Team tab: <a href="?view=programs" data-nav="programs">Programs</a>.`,
          "Admins are added by the site's maintainers in the database (see supabase/README.md, “Make yourself an atlas admin”)."] })}</div>${siteFoot(atlas)}`);
      return;
    }
    setHTML(el, html`${head()}<div class="page admin-page">
      <nav class="crumb" aria-label="Breadcrumb"><a href="?view=programs" data-nav="programs">Programs</a><span aria-hidden="true">/</span><span>Admin</span></nav>
      ${state.missing ? callout({ tone: "sun", glyph: "alert", title: "Account approval is not set up on the database yet",
          body: ["Upgrade the database with supabase/live-upgrade/README.md: it adds account approval and study submissions together, after a backup. Until then, accounts are not reviewed and only program requests are shown."] })
        : state.error ? callout({ tone: "rose", glyph: "alert", title: "Something went wrong", body: state.error }) : ""}
      ${state.missing ? "" : accountsSection()}
      ${studiesSection()}
      ${leadRequests()}
      ${proposedPrograms()}
    </div>${siteFoot(atlas)}`);
  }

  function confirmInline(button, question) {
    // A second click within four seconds confirms; no blocking browser dialog.
    if (button.dataset.armed === "1") return true;
    const label = button.textContent;
    button.dataset.armed = "1";
    button.textContent = question;
    setTimeout(() => { button.dataset.armed = ""; button.textContent = label; }, 4000);
    return false;
  }

  el.addEventListener("click", async (e) => {
    const t = e.target;
    const filter = t.closest("[data-filter]");
    if (filter) {
      state.filter = filter.dataset.filter;
      route.sync({ accounts: state.filter === "pending" ? null : state.filter });
      await render();
      $(`[data-filter="${state.filter}"]`, el)?.focus();
      return;
    }
    const studyFilter = t.closest("[data-study-filter]");
    if (studyFilter) {
      state.studyFilter = studyFilter.dataset.studyFilter;
      route.sync({ studies: state.studyFilter === "submitted" ? null : state.studyFilter });
      await render();
      $(`[data-study-filter="${state.studyFilter}"]`, el)?.focus();
      return;
    }
    const reviewStudy = t.closest("[data-review-study]");
    if (reviewStudy) {
      const id = reviewStudy.dataset.reviewStudy;
      const status = reviewStudy.dataset.status;
      const noteField = $(`#study-note-${id}`, el);
      const note = noteField?.value.trim() || "";
      if (status === "changes_requested" && !note) { toast("Write what should change in the note first"); noteField?.focus(); return; }
      if (status === "declined" && !confirmInline(reviewStudy, "Decline? Click again")) return;
      if ("unpublish" in reviewStudy.dataset && !confirmInline(reviewStudy, "Unpublish? Click again")) return;
      reviewStudy.disabled = true;
      try {
        await community.reviewSubmission(id, status, note);
        toast({ published: "Published on the atlas", changes_requested: "Sent back with your note", declined: "Declined", submitted: "Moved back to waiting" }[status]);
        await render();
      } catch (error) { reviewStudy.disabled = false; toast(error.message); }
      return;
    }
    const deleteStudy = t.closest("[data-delete-study]");
    if (deleteStudy) {
      if (!confirmInline(deleteStudy, "Delete for good? Click again")) return;
      try { await community.withdrawStudy(deleteStudy.dataset.deleteStudy); toast("Deleted"); await render(); } catch (error) { toast(error.message); }
      return;
    }
    const copyStudy = t.closest("[data-copy-study]");
    if (copyStudy) {
      const study = state.studies.find((s) => s.id === copyStudy.dataset.copyStudy);
      if (study) copyText(JSON.stringify(atlasRecord(study, atlas.schemaVersion), null, 2)).then((ok) => toast(ok ? "Atlas record copied" : "Could not copy"));
      return;
    }
    const review = t.closest("[data-review]");
    if (review) {
      const status = review.dataset.status;
      if (status === "rejected" && !confirmInline(review, "Reject? Click again")) return;
      const note = $(`#note-${review.dataset.review}`, el)?.value.trim() || "";
      review.disabled = true;
      try {
        await community.reviewAccount(review.dataset.review, status, note);
        toast(status === "approved" ? "Account approved" : status === "rejected" ? "Account not approved" : "Moved back to waiting");
        await render();
      } catch (error) { review.disabled = false; toast(error.message); }
      return;
    }
    const decide = t.closest("[data-decide]");
    if (decide) {
      if (decide.dataset.status === "declined" && !confirmInline(decide, "Decline? Click again")) return;
      try { await community.decide(decide.dataset.decide, decide.dataset.user, { status: decide.dataset.status }); toast(decide.dataset.status === "active" ? "Approved as lead" : "Declined"); await render(); } catch (error) { toast(error.message); }
      return;
    }
    const list = t.closest("[data-list-program]");
    if (list) {
      try { await community.updateProgram(list.dataset.listProgram, { status: "listed" }); toast("Program listed"); await render(); } catch (error) { toast(error.message); }
    }
  });

  // Re-render when someone signs in or out; the first call is the current state, already shown.
  let firstUser = true;
  community.onUser(() => {
    if (firstUser) { firstUser = false; return; }
    if (!el.closest(".view")?.hidden) render();
  });

  return {
    show(params) {
      const filter = params.get("accounts");
      state.filter = FILTERS.some(([key]) => key === filter) ? filter : "pending";
      const studies = params.get("studies");
      state.studyFilter = STUDY_FILTERS.some(([key]) => key === studies) ? studies : "submitted";
      render();
    },
  };
}
