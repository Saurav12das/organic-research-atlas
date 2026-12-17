// Programs: where the people who run a long-term study sign in, form a team and share
// papers, findings, data and news, each linked into the study's knowledge graph.
// ?view=programs[&program=<id>][&tab=shared|share|team|settings][&invite=<token>][&link=<graph node>]
import { $, $$, html, raw, setHTML, plural, fold, copyText, toast, debounce, icon } from "../lib/util.js";
import { hero, siteFoot, callout } from "../lib/present.js";
import { community, ITEM_KINDS, RELATIONS, LICENSES, lookupDoi } from "../lib/community.js";
import { itemCard } from "../lib/items.js";

const TABS = [
  ["shared", "Shared"],
  ["share", "Share something"],
  ["team", "Team"],
  ["settings", "Program details"],
];
const ROLE_LABEL = { lead: "Program lead (PI)", member: "Member" };
const DIRECTIONS = ["higher", "lower", "no clear difference", "mixed"];
// Supabase's built-in mailer only reaches the project's own team. Sign-in links and password
// resets are offered once js/config.js says the project sends email (custom SMTP).
const SB_CONFIG = (globalThis.ATLAS_CONFIG || {}).supabase || {};
const CAN_EMAIL = Boolean(SB_CONFIG.email);

export function mount({ atlas, route, root }) {
  const el = $("#programs-root", root);
  const domains = [...new Set(atlas.evidence.map((e) => e.outcome_domain))].sort();
  const state = {
    params: new URLSearchParams(),
    user: null,
    profile: null,
    memberships: [],
    programs: null,
    graphNodes: new Map(), // program id -> nodes of its knowledge graph
    editing: null,
    error: "",
  };

  const atlasStudy = (p) => (p?.atlas_project_id ? atlas.projects.get(p.atlas_project_id) : null);
  const membership = (programId) => state.memberships.find((m) => m.program_id === programId);
  // An atlas admin approves each site account before it acts as a member (the database enforces
  // it too). A database without the account-approval migration has no status: as before.
  const accountStatus = () => (state.profile?.is_admin ? "approved" : state.profile?.account_status || "approved");
  const approved = () => accountStatus() === "approved";
  const isMember = (programId) => membership(programId)?.status === "active" && approved();
  const isLead = (programId) => (isMember(programId) && membership(programId).role === "lead") || state.profile?.is_admin;
  const programName = (id) => state.programs?.find((p) => p.id === id)?.name || atlas.projects.get(id)?.name || id;

  function go(params, replace = false) {
    const next = Object.fromEntries([...state.params].filter(([k]) => !["tab", "item", "link"].includes(k)));
    route.go("programs", { ...next, ...params }, { replace });
  }

  // ---------- Data ----------
  async function refresh() {
    state.error = "";
    try {
      state.user = await community.user();
      state.profile = state.user ? await community.profile() : null;
      [state.programs, state.memberships] = await Promise.all([community.programs(), community.myMemberships()]);
    } catch (error) {
      state.error = error.message;
      state.programs = state.programs || [];
    }
  }

  async function graphNodesFor(programId) {
    if (state.graphNodes.has(programId)) return state.graphNodes.get(programId);
    const program = state.programs?.find((p) => p.id === programId);
    const study = program?.atlas_project_id || programId;
    let nodes = [];
    try {
      const res = await fetch(`data/graph/${study}.json`, { cache: "no-cache" });
      if (res.ok) nodes = (await res.json()).nodes;
    } catch { /* a program outside the atlas has no graph yet */ }
    state.graphNodes.set(programId, nodes);
    return nodes;
  }

  // Back from an email link: say plainly if it failed, or that the email is now confirmed.
  const authReturn = readAuthReturn();
  function authNotice() {
    if (authReturn.error) {
      const expired = /expired|invalid|otp/i.test(authReturn.code + " " + authReturn.error);
      return callout({
        tone: "rose", glyph: "alert", title: "That email link did not work",
        body: [
          expired ? "Links in our emails work once and expire after a while." : authReturn.error,
          "If you have already confirmed your email, sign in below with your password. If not, contact the atlas team (About and contact) and we will confirm it for you.",
        ],
      });
    }
    if (authReturn.type === "signup" && state.user && !authReturn.shown) {
      authReturn.shown = true;
      return callout({ tone: "field", glyph: "check", title: "Your email is confirmed and you are signed in",
        body: approved() ? "" : "An atlas admin approves new accounts before they join a team; see below." });
    }
    return "";
  }

  function accountNotice() {
    if (!state.user) return "";
    const status = accountStatus();
    if (status === "rejected") {
      const note = state.profile?.account_review_note;
      return callout({ tone: "rose", glyph: "alert", title: "Your account was not approved",
        body: [note ? html`The atlas admins noted: “${note}”` : "", html`You can still read everything public on the atlas. If you think this is a mistake, write to the atlas team (<a href="?view=about" data-nav="about">About and contact</a>).`].filter(Boolean) });
    }
    if (status !== "pending") return "";
    return html`<section class="panel account-wait" aria-labelledby="account-wait-title">
      <h2 id="account-wait-title">${icon("clock")}Your account is waiting for an atlas admin</h2>
      <p>New accounts are checked by a person before they join a team. Meanwhile you can read everything public and ask to join a program: its lead sees the request and can let you in once your account is approved.</p>
      <form class="form" id="access-note-form">
        <label><span class="label">Tell the admins who you are</span>
          <textarea class="field" name="access_note" rows="2" maxlength="600" placeholder="Your role, your program, and someone who can vouch for you">${state.profile?.access_note || ""}</textarea></label>
        <div class="btn-row"><button type="submit" class="btn">Save the note</button></div>
        <p class="form-status" aria-live="polite"></p>
      </form>
    </section>`;
  }

  function adminLink(counts) {
    if (!state.profile?.is_admin) return "";
    // studies: how many sent studies wait for review (absent until that migration is run).
    const studies = counts?.studies ?? null;
    const waiting = counts ? counts.pending_accounts + counts.lead_requests + counts.proposed_programs + (studies || 0) : null;
    return html`<section class="panel admin-link">
      <div><b>Atlas admin</b>
        <span class="muted">${counts
          ? `${plural(counts.pending_accounts, "new account")}, ${plural(counts.lead_requests, "lead request")}, ${plural(counts.proposed_programs, "proposed program")}${studies != null ? ` and ${plural(studies, "study", "studies")} to review` : ""} waiting.`
          : "New accounts, lead requests, proposed programs and studies sent in."}</span></div>
      <a class="btn ${waiting ? "btn-primary" : ""}" href="?view=admin" data-nav="admin">Open the admin dashboard${waiting ? html` <span class="n">${waiting}</span>` : ""}</a>
    </section>`;
  }

  // ---------- Pieces ----------
  function introHero() {
    return hero({
      kind: "programs",
      kicker: "Programs",
      title: "Where long-term research teams share their work",
      lead: html`The people who run a trial or a cohort know its papers, data and caveats best. Here a program's
        lead (PI) and their team, postdocs, students and technicians, can sign in and share <b>papers, findings, datasets,
        methods and news</b>, each linked into the study's knowledge graph. Items for the team stay inside it; items for
        everyone are published once a program lead approves them, under an open licence, with the author's credit.`,
      stats: [
        { value: atlas.projectList.length, label: "programs from the atlas", tone: "field" },
        // Live counts only once the database is connected.
        ...(state.programs?.length ? [
          { value: state.programs.reduce((n, p) => n + (p.stats?.leads ? 1 : 0), 0), label: "with a lead signed in", tone: "cool" },
          { value: state.programs.reduce((n, p) => n + (p.stats?.public_items || 0), 0), label: "items shared publicly", tone: "clover" },
        ] : []),
      ],
    });
  }

  function notEnabled() {
    return html`${introHero()}<div class="page">
      ${callout({
        tone: "sun", glyph: "info", title: "Sign-in is being switched on",
        body: [
          "The database behind program workspaces is ready but this copy of the site is not connected to it yet.",
          html`Maintainers: follow <a class="ext" href="https://github.com/${(globalThis.ATLAS_CONFIG || {}).githubRepo || "Saurav12das/organic-research-atlas"}/blob/main/supabase/README.md" target="_blank" rel="noopener">supabase/README.md</a> (about ten minutes), then add the project URL and public key to js/config.js.`,
        ],
      })}
      ${howItWorks()}
      <section class="block"><div class="block-head"><div><h2>Programs ready to be claimed</h2>
        <p>Every study in the atlas starts as a program. Its lead claims it once sign-in is on.</p></div></div>
        <ul class="program-grid">${atlas.projectList.map((p) => html`<li class="program-card">
          <span class="kicker">${p.design}</span><b>${p.name}</b><span class="muted">${p.place}</span></li>`)}</ul>
      </section></div>${siteFoot(atlas)}`;
  }

  function howItWorks() {
    return html`<ol class="steps-strip" aria-label="How it works">
      <li><b>1</b><span><strong>Sign in</strong>${CAN_EMAIL ? "With your email and a password, or a link we email you." : "With your work email and a password."}</span></li>
      <li><b>2</b><span><strong>Join your program</strong>The PI claims it; the team joins with the PI's invite link.</span></li>
      <li><b>3</b><span><strong>Share</strong>Papers, findings, data, methods and news, linked into the graph.</span></li>
      <li><b>4</b><span><strong>Review</strong>A program lead approves what goes public. Team items stay in the team.</span></li>
    </ol>`;
  }

  function signInCard() {
    const redirect = community.returnUrl({ invite: state.params.get("invite") });
    return html`<section class="panel auth" id="auth" aria-labelledby="auth-title">
      <h2 id="auth-title">Sign in or create an account</h2>
      <p class="muted">Use the email you use for work, so your program lead recognises you.</p>
      ${CAN_EMAIL ? html`<div class="seg auth-seg" role="group" aria-label="How to sign in">
        <button type="button" data-auth-mode="password" aria-pressed="true">Email and password</button>
        <button type="button" data-auth-mode="link" aria-pressed="false">Email me a link</button>
      </div>` : ""}
      <form class="form auth-form" id="auth-form" data-mode="password" data-redirect="${redirect}" novalidate>
        <label><span class="label">Email</span><input class="field" name="email" type="email" autocomplete="email" required></label>
        <label class="auth-pw"><span class="label">Password <span class="muted">(at least 8 characters)</span></span><input class="field" name="password" type="password" autocomplete="current-password" minlength="8"></label>
        <div class="auth-new" hidden>
          <label><span class="label">Your name, as it should appear on what you share</span><input class="field" name="display_name" autocomplete="name"></label>
          <label><span class="label">Affiliation</span><input class="field" name="affiliation" autocomplete="organization"></label>
          <label><span class="label">Who you are, for the atlas admins <span class="muted">(optional)</span></span>
            <textarea class="field" name="access_note" rows="2" maxlength="600" placeholder="Your role and program, so an admin can approve the account"></textarea></label>
          <p class="note-line">An atlas admin approves each new account before it joins a team. Everything public stays open to read meanwhile.</p>
        </div>
        <div class="btn-row">
          <button type="submit" class="btn btn-primary" data-submit="signin">Sign in</button>
          <button type="button" class="btn" data-auth-new>New here? Create an account</button>
          <button type="button" class="btn btn-ghost" data-auth-forgot>Forgot password</button>
        </div>
        <p class="form-status" aria-live="polite"></p>
      </form>
      ${(SB_CONFIG.providers || []).length ? html`<div class="btn-row auth-providers">
        ${SB_CONFIG.providers.map((p) => html`<button type="button" class="btn" data-provider="${p}">Continue with ${p[0].toUpperCase() + p.slice(1)}</button>`)}
      </div>` : ""}
    </section>`;
  }

  function accountBar() {
    const p = state.profile;
    return html`<div class="account-bar">
      <span class="avatar" aria-hidden="true">${initials(p?.display_name || state.user.email)}</span>
      <span><b>${p?.display_name || state.user.email}</b>${p?.affiliation ? html` · ${p.affiliation}` : ""}${p?.is_admin ? html` <span class="badge badge-strong">Atlas admin</span>` : ""}${
        accountStatus() === "pending" ? html` <span class="badge badge-warn">Account waiting for approval</span>` : accountStatus() === "rejected" ? html` <span class="badge badge-rose">Account not approved</span>` : ""}<br>
        <span class="muted">${state.user.email}</span></span>
      <span class="btn-row">
        ${p?.is_admin ? html`<a class="btn btn-sm" href="?view=admin" data-nav="admin">Admin dashboard</a>` : ""}
        <button type="button" class="btn btn-sm" data-edit-profile>Your profile</button>
        <button type="button" class="btn btn-sm btn-ghost" data-sign-out>Sign out</button>
      </span>
    </div>`;
  }

  function profileForm() {
    const p = state.profile || {};
    return html`<form class="form panel profile-form" id="profile-form">
      <h2>Your profile</h2>
      <p class="muted">Your name and affiliation go on what you share, as the credit line. Your email is seen only by the leads of programs you join.</p>
      <div class="form-row cols-2">
        <label><span class="label">Name</span><input class="field" name="display_name" value="${p.display_name || ""}" required maxlength="120"></label>
        <label><span class="label">Affiliation</span><input class="field" name="affiliation" value="${p.affiliation || ""}" maxlength="200"></label>
      </div>
      <div class="form-row cols-2">
        <label><span class="label">Position</span><input class="field" name="job_title" value="${p.job_title || ""}" placeholder="Postdoctoral researcher" maxlength="80"></label>
        <label><span class="label">ORCID</span><input class="field" name="orcid" value="${p.orcid || ""}" placeholder="0000-0000-0000-0000" pattern="\\d{4}-\\d{4}-\\d{4}-\\d{3}[\\dX]"></label>
      </div>
      <label><span class="label">Web page</span><input class="field" name="website" type="url" value="${p.website || ""}" placeholder="https://"></label>
      <label class="check"><input type="checkbox" name="training_consent_default" ${p.training_consent_default ? "checked" : ""}>
        By default, let what I share be used to train open agricultural AI models (you can change it for each item)</label>
      <div class="btn-row"><button type="submit" class="btn btn-primary">Save profile</button><button type="button" class="btn btn-ghost" data-close-profile>Close</button></div>
      <p class="form-status" aria-live="polite"></p>
    </form>`;
  }

  function inviteCard(token, info) {
    if (!info) return callout({ tone: "rose", glyph: "alert", title: "This invite link does not work", body: "Check that the whole link was copied, or ask the program lead for a new one." });
    if (!info.valid) return callout({ tone: "rose", glyph: "alert", title: `This invite to ${info.program_name} has expired or been used`, body: "Ask the program lead for a new link." });
    return html`<section class="panel invite-card">
      <p class="kicker">You are invited</p>
      <h2>Join ${info.program_name} as ${info.role === "lead" ? "a program lead" : info.title || "a team member"}</h2>
      ${state.user
        ? html`<div class="btn-row"><button type="button" class="btn btn-primary" data-accept-invite="${token}">Accept and join</button></div>`
        : html`<p>Sign in or create an account below, then accept.</p>`}
    </section>`;
  }

  function programRow(p) {
    const m = membership(p.id);
    const study = atlasStudy(p);
    let action;
    if (!state.user) action = html`<a class="btn btn-sm" href="#auth">Sign in to join</a>`;
    else if (accountStatus() === "rejected") action = "";
    else if (m?.status === "active" && !approved()) action = html`<span class="badge badge-warn">Joined; opens when your account is approved</span>`;
    else if (m?.status === "active") action = html`<a class="btn btn-sm btn-primary" href="?view=programs&program=${p.id}" data-program="${p.id}">Open workspace</a>`;
    else if (m?.status === "requested") action = html`<span class="badge badge-warn">${m.role === "lead" ? "Lead request sent" : "Request sent"}</span>`;
    else action = html`<span class="btn-row">
      <button type="button" class="btn btn-sm" data-join="${p.id}" data-role="member">Ask to join</button>
      ${p.stats?.leads ? "" : html`<button type="button" class="btn btn-sm" data-join="${p.id}" data-role="lead">I lead this program</button>`}</span>`;
    return html`<li class="program-row" data-name="${fold(p.name + " " + (p.institution || "") + " " + (p.country || ""))}">
      <div>
        <a class="program-name" href="?view=programs&program=${p.id}" data-program="${p.id}">${p.name}</a>
        <span class="muted">${[p.institution, p.country, p.start_year ? "since " + p.start_year : ""].filter(Boolean).join(" · ")}</span>
        ${p.status === "proposed" ? html`<span class="badge badge-warn">Proposed, waiting for an admin</span>` : ""}
      </div>
      <span class="program-stats">
        ${p.stats?.leads ? html`<span class="badge badge-strong">${icon("check")}Lead signed in</span>` : html`<span class="badge">No lead yet</span>`}
        <span class="num">${plural(p.stats?.members || 0, "member")}</span>
        <span class="num">${plural(p.stats?.public_items || 0, "public item")}</span>
        ${study ? html`<a href="?view=graph&study=${study.id}" data-nav="graph">Graph</a>` : ""}
      </span>
      ${action}
    </li>`;
  }

  // ---------- Overview ----------
  async function renderOverview() {
    const token = state.params.get("invite");
    let invite = null;
    if (token) { try { invite = await community.peekInvite(token); } catch { invite = null; } }
    const counts = state.profile?.is_admin ? await community.adminCounts().catch(() => null) : null;
    if (counts) counts.studies = await community.submissionCounts().then((c) => c.submitted).catch(() => null);
    const mine = state.memberships.filter((m) => m.status !== "left" && m.status !== "declined");
    const listed = (state.programs || []).filter((p) => p.status === "listed" || p.created_by === state.user?.id);

    setHTML(el, html`${introHero()}<div class="page">
      ${state.error ? callout({ tone: "rose", glyph: "alert", title: "Something went wrong", body: state.error }) : ""}
      ${authNotice()}
      ${token ? inviteCard(token, invite) : ""}
      ${state.user ? accountBar() : ""}
      <div id="profile-slot"></div>
      ${accountNotice()}
      ${adminLink(counts)}
      ${state.user ? "" : html`${howItWorks()}${signInCard()}`}
      ${mine.length ? html`<section class="block"><div class="block-head"><div><h2>Your programs</h2></div></div>
        <ul class="program-list">${mine.map((m) => {
          const p = state.programs.find((x) => x.id === m.program_id) || { id: m.program_id, name: m.program_id };
          return html`<li class="program-row">
            <div><a class="program-name" href="?view=programs&program=${p.id}" data-program="${p.id}">${p.name}</a>
              <span class="muted">${ROLE_LABEL[m.role]}${m.title ? ` · ${m.title}` : ""}</span></div>
            <span>${m.status === "active" && approved() ? html`<span class="badge badge-strong">Active</span>`
              : m.status === "active" ? html`<span class="badge badge-warn">Starts when your account is approved</span>`
              : html`<span class="badge badge-warn">${m.role === "lead" ? "Waiting for an atlas admin" : "Waiting for the program lead"}</span>`}</span>
            ${m.status === "active" && approved() ? html`<span class="btn-row"><a class="btn btn-sm btn-primary" href="?view=programs&program=${p.id}&tab=share" data-program="${p.id}" data-tab="share">Share something</a>
              <a class="btn btn-sm" href="?view=programs&program=${p.id}" data-program="${p.id}">Workspace</a></span>` : ""}
          </li>`;
        })}</ul></section>` : ""}
      <section class="block"><div class="block-head"><div><h2>All programs</h2>
        <p>Every study in the atlas is a program its team can claim. A program's first lead is approved by an atlas admin; after that the lead approves the team.</p></div>
        <div class="block-tools"><label class="search-field">${icon("search")}<span class="sr-only">Filter programs</span><input class="field" id="program-q" type="search" placeholder="Filter by name, institution, country"></label></div></div>
        <ul class="program-list" id="program-list">${listed.map(programRow)}</ul>
        ${state.user && approved() ? html`<details class="propose"><summary>Your program is not in the atlas? Propose it</summary>
          <form class="form" id="propose-form">
            <div class="form-row cols-2">
              <label><span class="label">Program name</span><input class="field" name="name" required minlength="3" maxlength="200"></label>
              <label><span class="label">Short id for links</span><input class="field" name="id" required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="my-long-term-trial"></label>
            </div>
            <div class="form-row cols-2">
              <label><span class="label">Institution</span><input class="field" name="institution"></label>
              <label><span class="label">Country</span><input class="field" name="country"></label>
            </div>
            <div class="form-row cols-2">
              <label><span class="label">Started</span><input class="field" name="start_year" type="number" min="1850" max="2100"></label>
              <label><span class="label">Web page</span><input class="field" name="url" type="url" placeholder="https://"></label>
            </div>
            <div class="btn-row"><button type="submit" class="btn btn-primary">Propose the program</button></div>
            <p class="form-status" aria-live="polite"></p>
          </form></details>` : ""}
      </section>
    </div>${siteFoot(atlas)}`);
    const q = $("#program-q", el);
    q?.addEventListener("input", debounce(() => {
      const text = fold(q.value.trim());
      for (const li of $$("#program-list > li", el)) li.hidden = Boolean(text) && !li.dataset.name.includes(text);
    }, 100));
  }

  // ---------- A program's workspace ----------
  async function renderProgram(programId) {
    const program = state.programs.find((p) => p.id === programId);
    if (!program) {
      setHTML(el, html`<div class="page">${callout({ tone: "rose", glyph: "alert", title: "No such program", body: html`It may still be waiting for an admin. <a href="?view=programs" data-nav="programs">See all programs</a>.` })}</div>`);
      return;
    }
    const study = atlasStudy(program);
    const member = isMember(programId);
    const lead = isLead(programId);
    const tab = TABS.some(([k]) => k === state.params.get("tab")) ? state.params.get("tab") : "shared";
    const tabs = TABS.filter(([k]) => k === "shared" || (k === "share" && (member || state.profile?.is_admin)) || k === "team" || (k === "settings" && lead));

    setHTML(el, html`<header class="hero hero--programs"><div class="hero-in"><div>
        <nav class="crumb" aria-label="Breadcrumb"><a href="?view=programs" data-nav="programs">Programs</a><span aria-hidden="true">/</span><span>${program.name}</span></nav>
        <p class="kicker">${program.design || "Program"}${program.country ? ` · ${program.country}` : ""}</p>
        <h1>${program.name}</h1>
        <p class="hero-lead">${program.institution || ""}${program.start_year ? ` · running since ${program.start_year}` : ""}</p>
        <div class="detail-actions">
          ${study?.page_url ? html`<a class="btn" href="${study.page_url}">Trial page</a>` : ""}
          ${study ? html`<a class="btn" href="?view=graph&study=${study.id}" data-nav="graph">Knowledge graph</a>` : ""}
          ${study ? html`<a class="btn" href="?trial=${study.id}" data-trial="${study.id}">On the map</a>` : ""}
          ${program.url ? html`<a class="btn ext" href="${program.url}" target="_blank" rel="noopener">Program web page</a>` : ""}
        </div>
      </div></div></header>
      <div class="page">
        ${authNotice()}
        ${state.user ? accountBar() : signInCard()}
        <div id="profile-slot"></div>
        ${accountNotice()}
        ${state.user && !member && !state.profile?.is_admin && accountStatus() !== "rejected" ? joinPrompt(program) : ""}
        <nav class="subnav program-tabs" aria-label="Workspace">${tabs.map(([k, label]) => html`<a href="?view=programs&program=${programId}&tab=${k}" data-tab="${k}" ${k === tab ? raw('aria-current="page"') : ""}>${label}</a>`)}</nav>
        <div id="program-body"><p class="note-line">Loading…</p></div>
      </div>${siteFoot(atlas)}`);

    const body = $("#program-body", el);
    if (tab === "share" && (member || state.profile?.is_admin)) return renderShare(body, program);
    if (tab === "team") return renderTeam(body, program);
    if (tab === "settings" && lead) return renderSettings(body, program);
    return renderShared(body, program);
  }

  function joinPrompt(program) {
    const m = membership(program.id);
    if (m?.status === "active") return callout({ tone: "sky", glyph: "clock", title: "You have joined; the workspace opens once your account is approved", body: "An atlas admin approves each new account. Nothing else is needed from you." });
    const after = approved() ? "" : " Your account is still waiting for an atlas admin, so this can only happen once it is approved.";
    if (m?.status === "requested") return callout({ tone: "sky", glyph: "clock", title: "Your request has been sent", body: (m.role === "lead" ? "An atlas admin will check it and approve you as the program's lead." : "A program lead will approve it. You can then see the team's items and share your own.") + after });
    return html`<section class="panel join-card"><h2>Join this program</h2>
      <p>Members see what the team shares and can share their own. A program lead approves each request; a lead's invite link skips the wait.</p>
      <form class="form" id="join-form" data-program="${program.id}">
        <div class="form-row cols-2">
          <label><span class="label">Your part in the program</span><input class="field" name="title" placeholder="Postdoctoral researcher, field manager, collaborator…" maxlength="80"></label>
          <label><span class="label">Role</span><select class="select" name="role"><option value="member">Team member</option>${program.stats?.leads ? "" : html`<option value="lead">Program lead (PI)</option>`}</select></label>
        </div>
        <label><span class="label">A note for whoever approves it</span><textarea class="field" name="message" rows="2" maxlength="600" placeholder="How you are involved, so they can check"></textarea></label>
        <div class="btn-row"><button type="submit" class="btn btn-primary">Send request</button></div>
        <p class="form-status" aria-live="polite"></p>
      </form></section>`;
  }

  async function renderShared(body, program) {
    let items = [];
    try { items = await community.items(program.id); } catch (error) { setHTML(body, callout({ tone: "rose", glyph: "alert", title: "Could not load items", body: error.message })); return; }
    const lead = isLead(program.id);
    const waiting = items.filter((i) => i.status === "submitted");
    const study = atlasStudy(program);
    const graphFor = study ? (node) => `?view=graph&study=${study.id}&node=${encodeURIComponent(node)}` : null;
    const kinds = [...new Set(items.map((i) => i.kind))];
    const actionsFor = (item) => {
      const out = [];
      if (lead && item.status === "submitted") {
        out.push(html`<button type="button" class="btn btn-sm btn-primary" data-review="${item.id}" data-status="published">Publish</button>`);
        out.push(html`<button type="button" class="btn btn-sm" data-review="${item.id}" data-status="declined">Decline with a note</button>`);
      }
      if (item.author_id === state.user?.id) out.push(html`<a class="btn btn-sm" href="?view=programs&program=${program.id}&tab=share&item=${item.id}" data-tab="share" data-item="${item.id}">Edit</a>`);
      if (item.author_id === state.user?.id || lead) out.push(html`<button type="button" class="btn btn-sm btn-ghost" data-delete-item="${item.id}">Delete</button>`);
      return out.length ? html`${out}` : "";
    };
    setHTML(body, html`
      ${lead && waiting.length ? html`<section class="block"><div class="block-head"><div><h2>Waiting for you <span class="n">${waiting.length}</span></h2>
        <p>Members asked for these to be public. Publishing puts them on the trial page and in the open export, with the author's credit and licence.</p></div></div>
        <div class="items">${waiting.map((i) => itemCard(i, { actions: actionsFor(i), graphFor }))}</div></section>` : ""}
      <section class="block"><div class="block-head"><div><h2>Shared by the program</h2>
        <p>${state.user && isMember(program.id) ? "Everything the team has shared with you, newest first." : "Items the program has published for everyone."} ${plural(items.length, "item")}.</p></div>
        ${isMember(program.id) ? html`<div class="block-tools"><a class="btn btn-primary" href="?view=programs&program=${program.id}&tab=share" data-tab="share">${icon("plus")}Share something</a></div>` : ""}</div>
        ${kinds.length > 1 ? html`<div class="chips" id="kind-chips" role="group" aria-label="Kind">${kinds.map((k) => html`<button type="button" class="chip" data-kind="${k}" aria-pressed="false">${ITEM_KINDS[k]?.label || k}</button>`)}</div>` : ""}
        ${items.length ? html`<div class="items" id="item-list">${items.filter((i) => !(lead && i.status === "submitted")).map((i) => itemCard(i, { actions: actionsFor(i), graphFor }))}</div>`
          : html`<div class="empty panel"><strong>Nothing shared yet.</strong>${isMember(program.id) ? "Be the first: a paper, a dataset, a field update." : "When the team publishes something, it appears here and on the trial page."}</div>`}
      </section>`);
    const chips = $("#kind-chips", body);
    chips?.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-kind]");
      if (!chip) return;
      const on = chip.getAttribute("aria-pressed") !== "true";
      for (const c of $$("[data-kind]", chips)) c.setAttribute("aria-pressed", String(c === chip && on));
      for (const card of $$("#item-list .item", body)) card.hidden = on && !card.classList.contains("item--" + chip.dataset.kind);
    });
    const target = state.params.get("item");
    if (target) requestAnimationFrame(() => { const card = document.getElementById("item-" + target); card?.scrollIntoView({ block: "center" }); card?.classList.add("is-flash"); });
  }

  async function renderShare(body, program) {
    const nodes = await graphNodesFor(program.id);
    const editId = state.params.get("item");
    let item = null;
    if (editId) {
      try { item = (await community.items(program.id)).find((i) => i.id === editId) || null; } catch { item = null; }
    }
    const linkFromUrl = state.params.get("link");
    const initialLinks = item ? (item.item_links || []).map((l) => ({ node: l.node_id, relation: l.relation, label: l.label }))
      : linkFromUrl ? [{ node: linkFromUrl, relation: "about", label: nodes.find((n) => n.id === linkFromUrl)?.label || linkFromUrl }] : [];
    state.editing = { program, item, links: initialLinks, files: item?.attachments || [], key: item?.id || crypto.randomUUID() };
    const f = item?.finding || {};
    const kind = item?.kind || "paper";
    const lead = isLead(program.id);
    const nodeOptions = nodes.filter((n) => n.type !== "study" || n.id === `study:${program.atlas_project_id}`)
      .sort((a, b) => a.type.localeCompare(b.type) || String(a.label).localeCompare(String(b.label)));
    setHTML(body, html`<form class="form share-form" id="share-form" novalidate>
      <fieldset class="step"><legend><span class="step-n">1</span>What are you sharing?</legend>
        <div class="chips kind-pick" role="radiogroup" aria-label="Kind">${Object.entries(ITEM_KINDS).map(([k, v]) => html`<label class="chip kind-chip"><input type="radio" name="kind" value="${k}" ${k === kind ? "checked" : ""}>${v.label}</label>`)}</div>
        <p class="note-line" id="kind-hint">${ITEM_KINDS[kind].hint}</p>
      </fieldset>
      <fieldset class="step"><legend><span class="step-n">2</span>The details</legend>
        <div class="doi-bar" data-for="paper dataset method">
          <label class="grow"><span class="label">DOI</span><input class="field" name="doi" value="${item?.doi || ""}" placeholder="10.xxxx/…" autocomplete="off"></label>
          <button type="button" class="btn" data-lookup>Fill in from the DOI</button>
        </div>
        <label><span class="label">Title</span><input class="field" name="title" required minlength="3" maxlength="300" value="${item?.title || ""}"></label>
        <div class="form-row cols-2-1">
          <label data-for="paper dataset method"><span class="label">Authors, separated by semicolons</span><input class="field" name="authors" value="${(item?.authors || []).join("; ")}"></label>
          <label><span class="label">Year</span><input class="field" name="year" type="number" min="1900" max="2100" value="${item?.year || ""}"></label>
        </div>
        <div class="form-row cols-2">
          <label data-for="paper dataset method"><span class="label">Journal or repository</span><input class="field" name="venue" value="${item?.venue || ""}"></label>
          <label><span class="label">Link</span><input class="field" name="url" type="url" placeholder="https://" value="${item?.url || ""}"></label>
        </div>
        <label data-for="event"><span class="label">Date</span><input class="field" name="event_date" type="date" value="${item?.event_date || ""}"></label>
        <label><span class="label">Summary, in plain words</span><textarea class="field" name="summary" rows="5" maxlength="6000" placeholder="What it is, what it found, and what a reader should know">${item?.summary || ""}</textarea></label>
        <div class="finding-fields" data-for="finding">
          <div class="form-row cols-2">
            <label><span class="label">What was tested (exposure)</span><input class="field" name="f_exposure" value="${f.exposure || ""}" placeholder="Organic manure system"></label>
            <label><span class="label">Compared with</span><input class="field" name="f_comparator" value="${f.comparator || ""}" placeholder="Conventional system"></label>
          </div>
          <div class="form-row cols-2">
            <label><span class="label">Outcome</span><input class="field" name="f_outcome" value="${f.outcome || ""}" placeholder="Soil organic carbon, 0–30 cm"></label>
            <label><span class="label">Outcome area</span><select class="select" name="outcome_domain"><option value="">Choose…</option>${domains.map((d) => html`<option ${d === item?.outcome_domain ? "selected" : ""}>${d}</option>`)}</select></label>
          </div>
          <div class="form-row cols-3">
            <label><span class="label">Direction</span><select class="select" name="f_direction"><option value="">Choose…</option>${DIRECTIONS.map((d) => html`<option ${d === f.direction ? "selected" : ""}>${d}</option>`)}</select></label>
            <label><span class="label">Number, if reported</span><input class="field" name="f_estimate" value="${f.estimate || ""}" placeholder="+12 or 0.85"></label>
            <label><span class="label">Unit</span><input class="field" name="f_unit" value="${f.unit || ""}" placeholder="%, Mg C/ha, HR"></label>
          </div>
          <label><span class="label">Main caveat</span><input class="field" name="f_limitation" value="${f.limitation || ""}" placeholder="Depth, years, site, how soil mass was handled…"></label>
        </div>
        <label><span class="label">Tags, separated by commas</span><input class="field" name="tags" value="${(item?.tags || []).join(", ")}" placeholder="soil carbon, cover crops"></label>
        <div class="files" data-for="paper dataset method update event finding">
          <label><span class="label">Files (up to 25 MB each). A file on a public item can be read by anyone, so attach only what you may share.</span>
            <input class="field" type="file" name="files" multiple></label>
          <ul class="file-list" id="file-list"></ul>
        </div>
      </fieldset>
      <fieldset class="step"><legend><span class="step-n">3</span>Where it sits in the knowledge graph</legend>
        <p class="note-line">Link it to the systems, findings, papers, crops or topics it is about. It joins the graph through these links.</p>
        ${nodeOptions.length ? html`<div class="link-pick">
          <label class="grow"><span class="label">Find a node</span><input class="field" id="node-q" list="node-list" placeholder="Organic Manure, soil carbon, Maize, Lorenz…" autocomplete="off">
            <datalist id="node-list">${nodeOptions.map((n) => html`<option value="${n.label}">${n.type}</option>`)}</datalist></label>
          <label><span class="label">Relationship</span><select class="select" id="node-rel">${Object.entries(RELATIONS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
          <button type="button" class="btn" data-add-link>Add link</button>
        </div>` : html`<p class="note-line">This program has no graph in the atlas yet; the item is linked to the program itself.</p>`}
        <ul class="chips" id="link-list"></ul>
      </fieldset>
      <fieldset class="step"><legend><span class="step-n">4</span>Who sees it</legend>
        <div class="radio-cards">
          <label class="radio-card"><input type="radio" name="visibility" value="program" ${item?.visibility !== "public" ? "checked" : ""}><b>The program team</b><span>Members see it at once.</span></label>
          <label class="radio-card"><input type="radio" name="visibility" value="public" ${item?.visibility === "public" ? "checked" : ""}><b>Everyone</b><span>${lead ? "Published at once, because you lead the program." : "A program lead approves it first."} It appears on the trial page and in the open export.</span></label>
        </div>
        <div class="form-row cols-2">
          <label><span class="label">Licence</span><select class="select" name="license">${Object.entries(LICENSES).map(([k, v]) => html`<option value="${k}" ${k === (item?.license || "CC-BY-4.0") ? "selected" : ""}>${v}</option>`)}</select></label>
          <label class="check consent"><input type="checkbox" name="training_consent" ${(item ? item.training_consent : state.profile?.training_consent_default) ? "checked" : ""}>
            Let this item be used to train open agricultural AI models (OpenAgData). Off unless you tick it.</label>
        </div>
      </fieldset>
      <div class="btn-row share-actions">
        <button type="submit" class="btn btn-primary" data-status="published">${item ? "Save" : "Share"}</button>
        <button type="submit" class="btn" data-status="draft">Save as a draft</button>
        <a class="btn btn-ghost" href="?view=programs&program=${program.id}" data-tab="shared">Cancel</a>
      </div>
      <p class="form-status" aria-live="polite"></p>
    </form>`);
    const form = $("#share-form", body);
    const syncKind = () => {
      const k = form.kind.value;
      $("#kind-hint", form).textContent = ITEM_KINDS[k].hint;
      for (const part of $$("[data-for]", form)) part.hidden = !part.dataset.for.split(" ").includes(k);
    };
    form.addEventListener("change", (e) => { if (e.target.name === "kind") syncKind(); });
    syncKind();
    renderLinks();
    renderFiles();
    const nodeByLabel = new Map(nodeOptions.map((n) => [fold(n.label), n]));
    const addLink = () => {
      const q = $("#node-q", form);
      const n = nodeByLabel.get(fold(q.value.trim())) || nodeOptions.find((x) => fold(x.label).includes(fold(q.value.trim())));
      if (!n || !q.value.trim()) { toast("Pick a node from the list"); return; }
      const relation = $("#node-rel", form).value;
      if (!state.editing.links.some((l) => l.node === n.id && l.relation === relation)) state.editing.links.push({ node: n.id, relation, label: n.label });
      q.value = "";
      renderLinks();
    };
    $("[data-add-link]", form)?.addEventListener("click", addLink);
    $("#node-q", form)?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } });
  }

  function renderLinks() {
    const list = $("#link-list", el);
    if (!list) return;
    setHTML(list, html`${state.editing.links.map((l, i) => html`<li class="chip">${RELATIONS[l.relation] || l.relation}: <b>${l.label || l.node}</b>
      <button type="button" class="link-btn" data-drop-link="${i}" aria-label="Remove">×</button></li>`)}`);
  }
  function renderFiles() {
    const list = $("#file-list", el);
    if (!list) return;
    setHTML(list, html`${state.editing.files.map((f, i) => html`<li>${f.name} <span class="muted">${f.size ? Math.round(f.size / 1024) + " KB" : ""}</span>
      <button type="button" class="link-btn" data-drop-file="${i}">Remove</button></li>`)}`);
  }

  async function submitShare(form, status) {
    const out = $(".form-status", form);
    const v = (name) => (form.elements[name]?.value || "").trim();
    const kind = form.kind.value;
    if (v("title").length < 3) { out.textContent = "Give it a title."; form.title.focus(); return; }
    const doi = v("doi").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
    if (doi && !/^10\.\d{4,9}\/\S+$/.test(doi)) { out.textContent = "That DOI does not look right (10.xxxx/…)."; return; }
    const url = v("url");
    if (url && !/^https:\/\//.test(url)) { out.textContent = "Links must start with https://"; return; }
    const visibility = form.visibility.value;
    const license = v("license");
    if (visibility === "public" && license === "all-rights-reserved") { out.textContent = "Public items need an open licence (CC BY or CC0)."; return; }
    const consent = form.training_consent.checked && license !== "all-rights-reserved";
    const { program, item } = state.editing;
    out.textContent = "Saving…";
    try {
      // Files first, so a failed upload does not leave a half-saved item.
      const picked = [...(form.files?.files || [])];
      for (const file of picked) {
        if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name} is over 25 MB.`);
        out.textContent = `Uploading ${file.name}…`;
        state.editing.files.push(await community.upload(program.id, state.editing.key, file));
      }
      const record = {
        id: item?.id || (picked.length || state.editing.files.length ? state.editing.key : undefined),
        program_id: program.id, kind, title: v("title"), summary: v("summary") || null,
        doi: doi || null, url: url || null, year: v("year") ? Number(v("year")) : null,
        authors: v("authors") ? v("authors").split(";").map((a) => a.trim()).filter(Boolean) : null,
        venue: v("venue") || null,
        tags: v("tags") ? v("tags").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20) : [],
        outcome_domain: kind === "finding" ? v("outcome_domain") || null : null,
        finding: kind === "finding" ? {
          exposure: v("f_exposure"), comparator: v("f_comparator"), outcome: v("f_outcome"), direction: v("f_direction"),
          estimate: v("f_estimate"), unit: v("f_unit"), limitation: v("f_limitation"),
        } : null,
        event_date: kind === "event" && v("event_date") ? v("event_date") : null,
        attachments: state.editing.files,
        visibility, license, training_consent: consent, status,
      };
      const links = state.editing.links.length ? state.editing.links
        : program.atlas_project_id ? [{ node: `study:${program.atlas_project_id}`, relation: "about", label: program.name }] : [];
      const saved = await community.saveItem(record, links, { isNew: !item });
      const msg = saved.status === "published" ? (saved.visibility === "public" ? "Published for everyone." : "Shared with the team.")
        : saved.status === "submitted" ? "Sent to the program lead for approval." : "Saved as a draft.";
      toast(msg);
      go({ program: program.id, tab: "shared", item: saved.id });
    } catch (error) {
      out.textContent = error.message;
    }
  }

  async function renderTeam(body, program) {
    const lead = isLead(program.id);
    let team = [];
    let roster = [];
    let invites = [];
    try {
      team = await community.publicTeam(program.id);
      if (lead) [roster, invites] = await Promise.all([community.roster(program.id), community.invites(program.id)]);
    } catch (error) { setHTML(body, callout({ tone: "rose", glyph: "alert", title: "Could not load the team", body: error.message })); return; }
    const requests = roster.filter((r) => r.status === "requested");
    const mine = membership(program.id);
    // Whose site account is still waiting for an atlas admin: their requests cannot be approved yet.
    const states = lead ? await community.accountStates(roster.map((r) => r.user_id)).catch(() => new Map()) : new Map();
    const waiting = (r) => states.has(r.user_id) && states.get(r.user_id) !== "approved";
    const accountBadge = (r) => !waiting(r) ? ""
      : states.get(r.user_id) === "rejected" ? html`<span class="badge badge-rose">Site account not approved</span>`
      : html`<span class="badge badge-warn">Site account waiting for an atlas admin</span>`;
    setHTML(body, html`
      ${lead && requests.length ? html`<section class="block"><div class="block-head"><div><h2>Asking to join <span class="n">${requests.length}</span></h2>
        <p>Check each person before approving. Their email is the one they signed in with.</p></div></div>
        <ul class="queue">${requests.map((r) => html`<li class="panel queue-row">
          <div><b>${r.display_name || r.email}</b> <span class="muted">${[r.title, r.affiliation, r.email].filter(Boolean).join(" · ")}</span>
            ${r.role === "lead" ? html`<span class="badge badge-warn">Asks to be a lead</span>` : ""}
            ${accountBadge(r)}
            ${r.message ? html`<p>“${r.message}”</p>` : ""}
            ${waiting(r) ? html`<span class="note-line" id="wait-${r.user_id}">You can approve this once an atlas admin has approved their site account.</span>` : ""}</div>
          <span class="btn-row">
            <button type="button" class="btn btn-sm btn-primary" data-decide="${program.id}" data-user="${r.user_id}" data-status="active" ${waiting(r) ? raw(`disabled aria-describedby="wait-${r.user_id}"`) : ""}>Approve</button>
            <button type="button" class="btn btn-sm" data-decide="${program.id}" data-user="${r.user_id}" data-status="declined">Decline</button></span>
        </li>`)}</ul></section>` : ""}
      <section class="block"><div class="block-head"><div><h2>The team</h2>
        <p>People who chose to be listed publicly. ${plural(team.length, "person", "people")}.</p></div></div>
        ${team.length ? html`<ul class="people-list">${team.map((t) => html`<li class="person">
          <span class="person-name">${t.display_name}${t.role === "lead" ? html` <span class="badge badge-strong">Lead</span>` : ""}</span>
          <span class="person-role">${[t.title || t.job_title, t.affiliation].filter(Boolean).join(", ")}</span>
          ${t.orcid ? html`<span class="person-links"><a class="ext" href="https://orcid.org/${t.orcid}" target="_blank" rel="noopener">ORCID</a></span>` : ""}
        </li>`)}</ul>` : html`<div class="empty panel"><strong>No one is listed yet.</strong>The program's lead signs in and claims it first.</div>`}
        ${mine?.status === "active" ? html`<p class="note-line"><label class="check"><input type="checkbox" data-listed ${mine.listed ? "checked" : ""}>Show me on this public list</label>
          <button type="button" class="link-btn" data-leave="${program.id}">Leave the program</button></p>` : ""}
      </section>
      ${lead ? html`<section class="block"><div class="block-head"><div><h2>Invite people</h2>
        <p>Make a link and send it yourself, by email or chat. Whoever opens it and signs in joins the program at once, with the role you pick.</p></div></div>
        <form class="form panel invite-form" id="invite-form">
          <div class="form-row cols-4">
            <label><span class="label">Role</span><select class="select" name="role"><option value="member">Member</option><option value="lead">Co-lead (PI)</option></select></label>
            <label><span class="label">Their part</span><input class="field" name="title" placeholder="Postdoctoral researcher" maxlength="80"></label>
            <label><span class="label">Uses</span><select class="select" name="uses"><option value="1">One person</option><option value="5">Up to 5 people</option><option value="20">Up to 20 people</option></select></label>
            <label><span class="label">Valid for</span><select class="select" name="days"><option value="7">7 days</option><option value="14" selected>14 days</option><option value="30">30 days</option></select></label>
          </div>
          <label><span class="label">Note to yourself (who it is for)</span><input class="field" name="note" maxlength="300"></label>
          <div class="btn-row"><button type="submit" class="btn btn-primary">Make an invite link</button></div>
          <div id="invite-out"></div>
        </form>
        ${invites.length ? html`<div class="table-scroll"><table class="plain"><thead><tr><th>For</th><th>Role</th><th class="r">Used</th><th>Expires</th><th></th></tr></thead>
          <tbody>${invites.map((i) => html`<tr><td>${i.note || i.title || "—"}</td><td>${ROLE_LABEL[i.role]}</td><td class="r num">${i.uses} of ${i.max_uses}</td>
            <td>${i.revoked ? "Revoked" : new Date(i.expires_at).toLocaleDateString()}</td>
            <td>${!i.revoked && new Date(i.expires_at) > new Date() && i.uses < i.max_uses ? html`<button type="button" class="link-btn" data-revoke="${i.id}">Revoke</button>` : ""}</td></tr>`)}</tbody></table></div>` : ""}
      </section>
      <section class="block"><div class="block-head"><div><h2>Everyone on the roster</h2></div></div>
        <div class="table-scroll"><table class="plain"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
        <tbody>${roster.filter((r) => r.status !== "requested").map((r) => html`<tr>
          <td>${r.display_name}<small>${[r.title, r.affiliation].filter(Boolean).join(", ")}</small></td><td>${r.email}</td>
          <td>${ROLE_LABEL[r.role]}</td><td>${r.status}${accountBadge(r)}</td>
          <td>${r.user_id !== state.user.id && r.status === "active" ? html`<span class="btn-row">
            ${r.role === "member" ? html`<button type="button" class="link-btn" data-decide="${program.id}" data-user="${r.user_id}" data-role="lead">Make co-lead</button>`
              : html`<button type="button" class="link-btn" data-decide="${program.id}" data-user="${r.user_id}" data-role="member">Make member</button>`}
            <button type="button" class="link-btn" data-remove="${program.id}" data-user="${r.user_id}">Remove</button></span>` : ""}</td></tr>`)}</tbody></table></div>
      </section>` : ""}`);
  }

  function renderSettings(body, program) {
    setHTML(body, html`<form class="form panel" id="program-form" data-program="${program.id}">
      <p class="muted">The atlas keeps the program's name and design in step with the study's record. You can set where people find it.</p>
      <div class="form-row cols-2">
        <label><span class="label">Institution</span><input class="field" name="institution" value="${program.institution || ""}" maxlength="200"></label>
        <label><span class="label">Country</span><input class="field" name="country" value="${program.country || ""}" maxlength="80"></label>
      </div>
      <label><span class="label">Program web page</span><input class="field" name="url" type="url" value="${program.url || ""}"></label>
      <div class="btn-row"><button type="submit" class="btn btn-primary">Save</button></div>
      <p class="form-status" aria-live="polite"></p>
    </form>`);
  }

  // ---------- Events ----------
  el.addEventListener("click", async (e) => {
    const t = e.target;
    const modeBtn = t.closest("[data-auth-mode]");
    if (modeBtn) {
      const form = $("#auth-form", el);
      form.dataset.mode = modeBtn.dataset.authMode;
      for (const b of $$("[data-auth-mode]", el)) b.setAttribute("aria-pressed", String(b === modeBtn));
      $(".auth-pw", form).hidden = form.dataset.mode === "link";
      $("[data-auth-forgot]", form).hidden = form.dataset.mode === "link";
      $("[data-auth-new]", form).hidden = form.dataset.mode === "link";
      $(".auth-new", form).hidden = true;
      $("[data-submit]", form).textContent = form.dataset.mode === "link" ? "Email me a sign-in link" : "Sign in";
      return;
    }
    if (t.closest("[data-auth-new]")) {
      const form = $("#auth-form", el);
      const creating = form.dataset.mode !== "signup";
      form.dataset.mode = creating ? "signup" : "password";
      $(".auth-new", form).hidden = !creating;
      $("[data-submit]", form).textContent = creating ? "Create account" : "Sign in";
      t.closest("[data-auth-new]").textContent = creating ? "I already have an account" : "New here? Create an account";
      form.password.autocomplete = creating ? "new-password" : "current-password";
      return;
    }
    if (t.closest("[data-auth-forgot]")) {
      const form = $("#auth-form", el);
      const out = $(".form-status", form);
      if (!CAN_EMAIL) { out.textContent = "Ask the atlas team to reset it: see About and contact. Email resets are not switched on yet."; return; }
      if (!form.email.value.trim()) { out.textContent = "Type your email first."; return; }
      try { await community.resetPassword(form.email.value.trim()); out.textContent = "If that email has an account, a reset link is on its way."; } catch (error) { out.textContent = error.message; }
      return;
    }
    const provider = t.closest("[data-provider]");
    if (provider) { community.signInWithProvider(provider.dataset.provider, community.returnUrl({ invite: state.params.get("invite") })).catch((error) => toast(error.message)); return; }
    if (t.closest("[data-sign-out]")) { await community.signOut().catch(() => {}); toast("Signed out"); return; }
    if (t.closest("[data-edit-profile]")) { setHTML($("#profile-slot", el), profileForm()); $("#profile-form", el).scrollIntoView({ block: "nearest" }); return; }
    if (t.closest("[data-close-profile]")) { setHTML($("#profile-slot", el), ""); return; }

    const join = t.closest("[data-join]");
    if (join) {
      try {
        await community.requestToJoin(join.dataset.join, { role: join.dataset.role });
        toast(join.dataset.role === "lead" ? "Request sent to the atlas admins" : "Request sent to the program lead");
        await reload();
      } catch (error) { toast(error.message); }
      return;
    }
    const accept = t.closest("[data-accept-invite]");
    if (accept) {
      try {
        const joined = await community.redeemInvite(accept.dataset.acceptInvite);
        toast("Welcome to the program");
        await refresh();
        go({ program: joined.program_id, invite: null }, true);
      } catch (error) { toast(error.message); }
      return;
    }
    const decide = t.closest("[data-decide]");
    if (decide) {
      const fields = decide.dataset.status ? { status: decide.dataset.status } : { role: decide.dataset.role };
      try { await community.decide(decide.dataset.decide, decide.dataset.user, fields); toast("Done"); await reload(); } catch (error) { toast(error.message); }
      return;
    }
    const remove = t.closest("[data-remove]");
    if (remove) {
      if (!confirmInline(remove, "Remove from the program?")) return;
      try { await community.removeMember(remove.dataset.remove, remove.dataset.user); toast("Removed"); await reload(); } catch (error) { toast(error.message); }
      return;
    }
    const list = t.closest("[data-list-program]");
    if (list) {
      try { await community.updateProgram(list.dataset.listProgram, { status: "listed" }); toast("Program listed"); await reload(); } catch (error) { toast(error.message); }
      return;
    }
    const review = t.closest("[data-review]");
    if (review) {
      let note = "";
      if (review.dataset.status === "declined") {
        note = prompt("A short note to the author: why it is not published, or what to change.") || "";
      }
      try { await community.reviewItem(review.dataset.review, review.dataset.status, note); toast(review.dataset.status === "published" ? "Published" : "Declined"); await reload(); } catch (error) { toast(error.message); }
      return;
    }
    const del = t.closest("[data-delete-item]");
    if (del) {
      if (!confirmInline(del, "Delete for good?")) return;
      try { await community.deleteItem(del.dataset.deleteItem); toast("Deleted"); await reload(); } catch (error) { toast(error.message); }
      return;
    }
    const revoke = t.closest("[data-revoke]");
    if (revoke) { try { await community.revokeInvite(revoke.dataset.revoke); toast("Invite revoked"); await reload(); } catch (error) { toast(error.message); } return; }
    const leave = t.closest("[data-leave]");
    if (leave) {
      if (!confirmInline(leave, "Leave the program?")) return;
      try { await community.leave(leave.dataset.leave); toast("You left the program"); await reload(); } catch (error) { toast(error.message); }
      return;
    }
    const file = t.closest("[data-file]");
    if (file) { try { window.open(await community.fileUrl(file.dataset.file), "_blank", "noopener"); } catch (error) { toast(error.message); } return; }
    const dropLink = t.closest("[data-drop-link]");
    if (dropLink) { state.editing.links.splice(Number(dropLink.dataset.dropLink), 1); renderLinks(); return; }
    const dropFile = t.closest("[data-drop-file]");
    if (dropFile) { state.editing.files.splice(Number(dropFile.dataset.dropFile), 1); renderFiles(); return; }
    const lookup = t.closest("[data-lookup]");
    if (lookup) {
      const form = $("#share-form", el);
      const out = $(".form-status", form);
      out.textContent = "Looking it up…";
      try {
        const w = await lookupDoi(form.doi.value);
        form.doi.value = w.doi;
        if (w.title) form.title.value = w.title;
        if (w.year) form.year.value = w.year;
        if (w.venue) form.venue.value = w.venue;
        if (w.authors.length) form.authors.value = w.authors.join("; ");
        if (w.abstract && !form.summary.value.trim()) form.summary.value = w.abstract;
        out.textContent = "Filled in from Crossref and OpenAlex. Check it, and say in the summary what it means for the program.";
      } catch (error) { out.textContent = error.message; }
      return;
    }
    const copy = t.closest("[data-copy]");
    if (copy) { copyText(copy.dataset.copy).then((ok) => toast(ok ? "Link copied" : "Select the link and copy it")); return; }
    // Workspace navigation without reloading the page.
    const tabLink = t.closest("a[data-tab], a[data-program]");
    if (tabLink && e.button === 0 && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const params = Object.fromEntries(new URLSearchParams(tabLink.getAttribute("href").split("?")[1] || ""));
      delete params.view;
      route.go("programs", params);
    }
  });

  el.addEventListener("change", async (e) => {
    if (e.target.matches("[data-listed]")) {
      const programId = state.params.get("program");
      try { await community.setListed(programId, e.target.checked); toast(e.target.checked ? "You are listed" : "You are no longer listed"); } catch (error) { toast(error.message); }
    }
  });

  el.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const out = $(".form-status", form);
    const val = (name) => (form.elements[name]?.value || "").trim();
    try {
      if (form.id === "auth-form") {
        const email = val("email");
        if (!/^\S+@\S+\.\S+$/.test(email)) { out.textContent = "Type a valid email."; return; }
        const mode = form.dataset.mode;
        out.textContent = "…";
        if (mode === "link") {
          await community.signInWithLink(email, form.dataset.redirect);
          out.textContent = "Check your email for a sign-in link. It may take a minute; look in spam too.";
        } else if (mode === "signup") {
          if (val("password").length < 8) { out.textContent = "Use at least 8 characters for the password."; return; }
          const ready = await community.signUp({ email, password: val("password"), displayName: val("display_name"), affiliation: val("affiliation"), accessNote: val("access_note") }, form.dataset.redirect);
          out.textContent = ready ? "Account created. An atlas admin approves it before you join a team." : "Account created. Check your email to confirm it, then sign in. An atlas admin approves new accounts before they join a team.";
        } else {
          await community.signInWithPassword(email, val("password"));
          out.textContent = "Signed in.";
        }
        return;
      }
      if (form.id === "profile-form") {
        if (val("orcid") && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(val("orcid"))) { out.textContent = "ORCID looks like 0000-0002-1825-0097."; return; }
        if (val("website") && !/^https:\/\//.test(val("website"))) { out.textContent = "The web page must start with https://"; return; }
        await community.saveProfile({
          display_name: val("display_name"), affiliation: val("affiliation"), job_title: val("job_title"),
          orcid: val("orcid"), website: val("website"), training_consent_default: form.training_consent_default.checked,
        });
        toast("Profile saved");
        await reload();
        return;
      }
      if (form.id === "access-note-form") {
        await community.saveProfile({ access_note: val("access_note") });
        out.textContent = "Saved. The atlas admins see it next to your account.";
        state.profile = await community.profile();
        return;
      }
      if (form.id === "join-form") {
        await community.requestToJoin(form.dataset.program, { role: val("role"), title: val("title"), message: val("message") });
        toast("Request sent");
        await reload();
        return;
      }
      if (form.id === "propose-form") {
        await community.proposeProgram({
          id: val("id"), name: val("name"), institution: val("institution") || null, country: val("country") || null,
          url: val("url") || null, start_year: val("start_year") ? Number(val("start_year")) : null,
        });
        toast("Proposed. An atlas admin will list it.");
        await reload();
        return;
      }
      if (form.id === "invite-form") {
        const programId = state.params.get("program");
        const link = await community.createInvite(programId, { role: val("role"), title: val("title"), note: val("note"), maxUses: Number(val("uses")), days: Number(val("days")) });
        const program = state.programs.find((p) => p.id === programId);
        const mail = `mailto:?subject=${encodeURIComponent(`Join ${program.name} on the Organic Research Atlas`)}&body=${encodeURIComponent(`You are invited to join ${program.name} on the Organic Research Atlas, where the team shares papers, findings and data.\n\nOpen this link, sign in with your email, and accept:\n${link}\n\nThe link works for ${val("days")} days.`)}`;
        setHTML($("#invite-out", form), html`<div class="invite-link"><code>${link}</code>
          <span class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-copy="${link}">${icon("copy")}Copy</button>
          <a class="btn btn-sm" href="${mail}">${icon("mail")}Write an email</a></span>
          <p class="note-line">This is the only time the link is shown. Anyone who has it can join until it is used up or expires.</p></div>`);
        return;
      }
      if (form.id === "program-form") {
        await community.updateProgram(form.dataset.program, { institution: val("institution") || null, country: val("country") || null, url: val("url") || null });
        toast("Saved");
        await reload();
        return;
      }
      if (form.id === "share-form") {
        const status = e.submitter?.dataset.status || "published";
        await submitShare(form, status);
      }
    } catch (error) {
      if (out) out.textContent = error.message; else toast(error.message);
    }
  });

  function confirmInline(button, question) {
    // A second click within four seconds confirms; no blocking browser dialog.
    if (button.dataset.armed === "1") return true;
    const label = button.textContent;
    button.dataset.armed = "1";
    button.textContent = question;
    setTimeout(() => { button.dataset.armed = ""; button.textContent = label; }, 4000);
    return false;
  }

  async function reload() {
    await refresh();
    await render();
  }

  let rendering = 0;
  async function render() {
    const mine = ++rendering;
    if (!community.enabled) { setHTML(el, notEnabled()); return; }
    if (!state.programs) { setHTML(el, html`${introHero()}<div class="page"><p class="note-line" role="status">Loading programs…</p></div>`); await refresh(); }
    if (mine !== rendering) return;
    const program = state.params.get("program");
    if (program) await renderProgram(program); else await renderOverview();
  }

  // Re-render when someone signs in or out (including on return from an email link).
  let firstUser = true;
  community.onUser(async () => {
    if (firstUser) { firstUser = false; return; }
    state.programs = null;
    if (!el.closest(".view")?.hidden) await render();
  });

  return {
    show(params) {
      state.params = params;
      render();
    },
  };
}

/** What Supabase put in the address on the way back from an email link. A failure (an expired or
 *  used link) is cleared from the address, so a reload does not show it again. */
function readAuthReturn() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(location.search);
  const error = hash.get("error_description") || query.get("error_description");
  if (error) {
    const code = hash.get("error_code") || query.get("error_code") || "";
    for (const key of ["error", "error_code", "error_description"]) query.delete(key);
    history.replaceState(null, "", location.pathname + (query.toString() ? "?" + query : ""));
    return { error, code };
  }
  return { type: hash.get("type") || "" };
}

function initials(name) {
  return String(name || "?").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
}
