// Program workspaces through Supabase: sign-in, teams, and items shared by a program.
// Optional: with no Supabase project in js/config.js, `community.enabled` is false, nothing
// is loaded, and the site stays a static atlas. The Supabase library (vendor/supabase) is
// loaded only the first time it is needed.
// Who may do what is enforced by the database (supabase/migrations); this file only asks.

const config = (globalThis.ATLAS_CONFIG || {}).supabase || {};
const LIB = new URL("../../vendor/supabase/supabase.js", import.meta.url).href;
const SITE_ROOT = new URL("../../", import.meta.url).href;

export const ITEM_KINDS = {
  paper: { label: "Paper", hint: "A published paper, preprint, thesis or report" },
  finding: { label: "Finding", hint: "A result, stated the way the atlas records findings" },
  dataset: { label: "Dataset", hint: "Data others can reuse, with where to get it" },
  method: { label: "Method or protocol", hint: "How something is sampled, measured or managed" },
  update: { label: "Update", hint: "News from the field: a harvest, a sampling campaign, a visit" },
  event: { label: "Event", hint: "A field day, a workshop, a seminar" },
};
export const RELATIONS = {
  about: "is about",
  supports: "supports",
  contradicts: "contradicts",
  extends: "extends",
  "uses-data-from": "uses data from",
  "method-for": "is a method for",
};
export const LICENSES = {
  "CC-BY-4.0": "CC BY 4.0: reuse with credit",
  "CC0-1.0": "CC0: no rights reserved",
  "all-rights-reserved": "All rights reserved (program members only)",
};

let clientPromise = null;
let sessionUser = null;
const listeners = new Set();

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (globalThis.supabase?.createClient) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load the sign-in library."));
    document.head.appendChild(s);
  });
}

async function client() {
  if (!community.enabled) throw new Error("Sign-in is not switched on for this site yet.");
  if (!clientPromise) {
    clientPromise = loadScript(LIB).then(() => {
      const sb = globalThis.supabase.createClient(config.url, config.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      sb.auth.onAuthStateChange((_event, session) => {
        const next = session?.user || null;
        if ((next && next.id) !== (sessionUser && sessionUser.id)) {
          sessionUser = next;
          profileCache = null;
          for (const fn of listeners) fn(sessionUser);
        }
        dispatchEvent(new CustomEvent("atlas:user", { detail: sessionUser }));
      });
      return sb;
    });
  }
  return clientPromise;
}

function fail(error) {
  if (!error) return;
  const message = error.message || String(error);
  // Turn database refusals into plain sentences where we can.
  if (/row-level security/i.test(message)) throw new Error("You do not have permission to do that.");
  if (/duplicate key/i.test(message)) throw new Error("That is already recorded.");
  // The browser could not reach Supabase at all (offline, blocked by a network, or an outage).
  if (/Failed to fetch|NetworkError|Load failed|network request failed/i.test(message)) {
    throw new Error("Could not reach the programs database. Check your connection and try again; the rest of the atlas works without it.");
  }
  throw new Error(message);
}

let profileCache = null;

export const community = {
  enabled: Boolean(config.url && config.anonKey),
  siteRoot: SITE_ROOT,

  /** Call `fn(user | null)` now and whenever someone signs in or out. */
  onUser(fn) {
    listeners.add(fn);
    if (community.enabled) this.user().then(fn).catch(() => fn(null));
    else fn(null);
    return () => listeners.delete(fn);
  },

  async user() {
    if (!community.enabled) return null;
    const sb = await client();
    const { data } = await sb.auth.getSession();
    sessionUser = data.session?.user || null;
    return sessionUser;
  },

  // ---------- Signing in ----------
  /** Where sign-in and confirmation emails bring people back to: this site's Programs page, with
   *  the invite they were accepting. Supabase sends people only to addresses on its Redirect URLs
   *  list (Authentication, URL Configuration); any other address falls back to the Site URL. */
  returnUrl({ invite } = {}) {
    return SITE_ROOT + "?view=programs" + (invite ? "&invite=" + encodeURIComponent(invite) : "");
  },
  async signInWithLink(email, redirect) {
    const sb = await client();
    fail((await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect || SITE_ROOT + "?view=programs", shouldCreateUser: true } })).error);
  },
  async signInWithPassword(email, password) {
    const sb = await client();
    fail((await sb.auth.signInWithPassword({ email, password })).error);
  },
  /** Returns true when the account is ready, false when the email must be confirmed first. */
  async signUp({ email, password, displayName, affiliation, accessNote }, redirect) {
    const sb = await client();
    const { data, error } = await sb.auth.signUp({
      email, password,
      options: { emailRedirectTo: redirect || SITE_ROOT + "?view=programs", data: { display_name: displayName, affiliation, access_note: accessNote || undefined } },
    });
    fail(error);
    return Boolean(data.session);
  },
  async signInWithProvider(provider, redirect) {
    const sb = await client();
    fail((await sb.auth.signInWithOAuth({ provider, options: { redirectTo: redirect || SITE_ROOT + "?view=programs" } })).error);
  },
  async resetPassword(email) {
    const sb = await client();
    fail((await sb.auth.resetPasswordForEmail(email, { redirectTo: SITE_ROOT + "?view=programs&reset=1" })).error);
  },
  async setPassword(password) {
    const sb = await client();
    fail((await sb.auth.updateUser({ password })).error);
  },
  async signOut() {
    const sb = await client();
    fail((await sb.auth.signOut()).error);
  },

  // ---------- Profile ----------
  async profile() {
    const user = await this.user();
    if (!user) return null;
    if (profileCache) return profileCache;
    const sb = await client();
    const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    fail(error);
    profileCache = data ? { ...data, email: user.email } : null;
    return profileCache;
  },
  async saveProfile(fields) {
    const user = await this.user();
    const sb = await client();
    const allowed = ["display_name", "affiliation", "job_title", "orcid", "website", "bio", "training_consent_default", "access_note"];
    const patch = Object.fromEntries(Object.entries(fields).filter(([k]) => allowed.includes(k)).map(([k, v]) => [k, v === "" ? null : v]));
    if ("display_name" in patch && patch.display_name == null) patch.display_name = "";
    fail((await sb.from("profiles").update(patch).eq("id", user.id)).error);
    profileCache = null;
  },

  // ---------- Programs and teams ----------
  async programs() {
    const sb = await client();
    const [{ data, error }, stats] = await Promise.all([
      sb.from("programs").select("*").order("name"),
      sb.rpc("program_stats"),
    ]);
    fail(error);
    const byId = new Map((stats.data || []).map((s) => [s.program_id, s]));
    return data.map((p) => ({ ...p, stats: byId.get(p.id) || { leads: 0, members: 0, public_items: 0 } }));
  },
  async myMemberships() {
    const user = await this.user();
    if (!user) return [];
    const sb = await client();
    const { data, error } = await sb.from("memberships").select("*").eq("user_id", user.id);
    fail(error);
    return data;
  },
  async requestToJoin(programId, { role = "member", title = "", message = "" } = {}) {
    const user = await this.user();
    const sb = await client();
    const row = { program_id: programId, user_id: user.id, role, title: title || null, message: message || null, status: "requested" };
    const { error } = await sb.from("memberships").upsert(row, { onConflict: "program_id,user_id" });
    fail(error);
  },
  async leave(programId) {
    const user = await this.user();
    const sb = await client();
    fail((await sb.from("memberships").update({ status: "left" }).eq("program_id", programId).eq("user_id", user.id)).error);
  },
  async setListed(programId, listed) {
    const user = await this.user();
    const sb = await client();
    fail((await sb.from("memberships").update({ listed }).eq("program_id", programId).eq("user_id", user.id)).error);
  },
  async publicTeam(programId) {
    const sb = await client();
    const { data, error } = await sb.rpc("public_team", { p_program: programId });
    fail(error);
    return data;
  },
  async roster(programId) {
    const sb = await client();
    const { data, error } = await sb.rpc("program_roster", { p_program: programId });
    fail(error);
    return data;
  },
  async decide(programId, userId, fields) {
    const sb = await client();
    fail((await sb.from("memberships").update(fields).eq("program_id", programId).eq("user_id", userId)).error);
  },
  async removeMember(programId, userId) {
    const sb = await client();
    fail((await sb.from("memberships").delete().eq("program_id", programId).eq("user_id", userId)).error);
  },
  async proposeProgram(fields) {
    const sb = await client();
    fail((await sb.from("programs").insert({ ...fields, status: "proposed" })).error);
  },
  async updateProgram(programId, fields) {
    const sb = await client();
    fail((await sb.from("programs").update(fields).eq("id", programId)).error);
  },
  async adminQueue() {
    const sb = await client();
    const { data, error } = await sb.rpc("admin_queue");
    fail(error);
    return data;
  },

  // ---------- Site accounts (atlas admins) ----------
  /** Accounts with status "pending", "approved" or "rejected"; null for all. */
  async adminAccounts(status = "pending") {
    const sb = await client();
    const { data, error } = await sb.rpc("admin_accounts", { p_status: status });
    fail(error);
    return data;
  },
  async adminCounts() {
    const sb = await client();
    const { data, error } = await sb.rpc("admin_counts");
    fail(error);
    return data?.[0] || { pending_accounts: 0, lead_requests: 0, proposed_programs: 0 };
  },
  async reviewAccount(userId, status, note = "") {
    const sb = await client();
    fail((await sb.rpc("review_account", { p_user: userId, p_status: status, p_note: note || null })).error);
  },
  /** Account status of the given people, as far as the signed-in person may see it. */
  async accountStates(userIds) {
    if (!userIds.length) return new Map();
    const sb = await client();
    const { data, error } = await sb.rpc("account_states", { p_users: userIds });
    fail(error);
    return new Map(data.map((r) => [r.user_id, r.account_status]));
  },

  // ---------- Study submissions (Add a study) ----------
  /** Where a confirmation email sent from Add a study brings the person back to. */
  contributeUrl() {
    return SITE_ROOT + "?view=contribute";
  },
  /** The signed-in person's own studies, newest first, with the admins' notes. */
  async myStudies() {
    const user = await this.user();
    if (!user) return [];
    const sb = await client();
    const { data, error } = await sb.from("study_submissions").select("*").eq("submitted_by", user.id).order("created_at", { ascending: false });
    fail(error);
    return data;
  },
  /** Sends a new study, or saves changes to one that waits (which sends it back for review). */
  async saveStudy(fields, id = null) {
    const sb = await client();
    const query = id ? sb.from("study_submissions").update(fields).eq("id", id) : sb.from("study_submissions").insert(fields);
    const { data, error } = await query.select("id, status").single();
    fail(error);
    return data;
  },
  async withdrawStudy(id) {
    const sb = await client();
    fail((await sb.from("study_submissions").delete().eq("id", id)).error);
  },
  /** For admins: studies with status "submitted", "changes_requested", "published" or "declined"; null for all. */
  async adminSubmissions(status = "submitted") {
    const sb = await client();
    const { data, error } = await sb.rpc("admin_submissions", { p_status: status });
    fail(error);
    return data;
  },
  async reviewSubmission(id, status, note = "") {
    const sb = await client();
    fail((await sb.rpc("review_submission", { p_id: id, p_status: status, p_note: note || null })).error);
    publishedCache = null;
  },
  async submissionCounts() {
    const sb = await client();
    const { data, error } = await sb.rpc("submission_counts");
    fail(error);
    return data?.[0] || { submitted: 0, changes_requested: 0, published: 0, declined: 0 };
  },

  // ---------- Invites ----------
  async createInvite(programId, { role = "member", title = "", note = "", maxUses = 1, days = 14 } = {}) {
    const sb = await client();
    const { data, error } = await sb.rpc("create_invite", {
      p_program: programId, p_role: role, p_title: title || null, p_note: note || null, p_max_uses: maxUses, p_days: days,
    });
    fail(error);
    return `${SITE_ROOT}?view=programs&invite=${data}`;
  },
  async invites(programId) {
    const sb = await client();
    const { data, error } = await sb.from("invites").select("id, role, title, note, created_at, expires_at, max_uses, uses, revoked")
      .eq("program_id", programId).order("created_at", { ascending: false });
    fail(error);
    return data;
  },
  async revokeInvite(id) {
    const sb = await client();
    fail((await sb.from("invites").update({ revoked: true }).eq("id", id)).error);
  },
  async peekInvite(token) {
    const sb = await client();
    const { data, error } = await sb.rpc("peek_invite", { p_token: token });
    fail(error);
    return data?.[0] || null;
  },
  async redeemInvite(token) {
    const sb = await client();
    const { data, error } = await sb.rpc("redeem_invite", { p_token: token });
    fail(error);
    return data?.[0] || null;
  },

  // ---------- Shared items ----------
  async items(programId, { status, mine = false } = {}) {
    const sb = await client();
    let q = sb.from("shared_items").select("*, item_links(node_id, relation, label)").order("created_at", { ascending: false }).limit(200);
    if (programId) q = q.eq("program_id", programId);
    if (status) q = q.in("status", [].concat(status));
    if (mine) {
      const user = await this.user();
      if (!user) return [];
      q = q.eq("author_id", user.id);
    }
    const { data, error } = await q;
    fail(error);
    return data;
  },
  /**
   * Published items of a program. Public ones only, unless `team` is set: then also the
   * team-only items the signed-in person may see (the database decides which).
   */
  async publishedItems(programId, { team = false } = {}) {
    if (!community.enabled) return [];
    const rows = await this.items(programId, { status: "published" });
    return team ? rows : rows.filter((r) => r.visibility === "public");
  },
  // isNew: insert, keeping item.id when the page chose one (files are uploaded under it first).
  async saveItem(item, links = [], { isNew = !item.id } = {}) {
    const sb = await client();
    const fields = { ...item };
    if (!fields.id) delete fields.id;
    let id = item.id;
    if (!isNew) {
      delete fields.id;
      delete fields.program_id;
      fail((await sb.from("shared_items").update(fields).eq("id", id)).error);
    } else {
      const { data, error } = await sb.from("shared_items").insert(fields).select("id, status").single();
      fail(error);
      id = data.id;
    }
    // Replace the item's links with the ones given.
    fail((await sb.from("item_links").delete().eq("item_id", id)).error);
    if (links.length) {
      fail((await sb.from("item_links").insert(links.map((l) => ({ item_id: id, node_id: l.node, relation: l.relation || "about", label: l.label || null })))).error);
    }
    const { data: saved, error } = await sb.from("shared_items").select("id, status, visibility").eq("id", id).single();
    fail(error);
    return saved;
  },
  async reviewItem(id, status, note = "") {
    const sb = await client();
    fail((await sb.from("shared_items").update({ status, review_note: note || null }).eq("id", id)).error);
  },
  async deleteItem(id) {
    const sb = await client();
    fail((await sb.from("shared_items").delete().eq("id", id)).error);
  },

  // ---------- Files ----------
  async upload(programId, itemKey, file) {
    const sb = await client();
    const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-120);
    const path = `${programId}/${itemKey}/${Date.now()}-${safe}`;
    fail((await sb.storage.from("program-files").upload(path, file, { upsert: false, contentType: file.type || undefined })).error);
    return { path, name: file.name, size: file.size, type: file.type };
  },
  async fileUrl(path) {
    const sb = await client();
    const { data, error } = await sb.storage.from("program-files").createSignedUrl(path, 600);
    fail(error);
    return data.signedUrl;
  },
};

let publishedCache = null;

/**
 * Studies an atlas admin has published from Add a study, for any visitor. One small request
 * to the database's public function, without loading the sign-in library; it sends the same
 * two headers that library sends for a visitor. Resolves to [] when program workspaces are
 * off, and rejects when the database cannot be reached (callers show nothing extra then).
 */
export function publishedStudies({ timeout = 8000 } = {}) {
  if (!community.enabled) return Promise.resolve([]);
  if (!publishedCache) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    publishedCache = fetch(config.url.replace(/\/+$/, "") + "/rest/v1/rpc/published_studies", {
      headers: { apikey: config.anonKey, Authorization: "Bearer " + config.anonKey, Accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => {
        // 404: the study-submissions migration has not been run, so nothing is published yet.
        if (res.status === 404) return [];
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((rows) => (Array.isArray(rows) ? rows : []))
      .finally(() => clearTimeout(timer));
    // A failed read is not kept, so the next page that asks tries again.
    publishedCache.catch(() => { publishedCache = null; });
  }
  return publishedCache;
}

export function graphItem(row) {
  const href = row.doi ? `https://doi.org/${row.doi}` : row.url || `${SITE_ROOT}?view=programs&program=${row.program_id}&item=${row.id}`;
  return {
    id: row.id, title: row.title, summary: row.summary, kind: row.kind, year: row.year,
    author_name: row.author_name, href, team: row.visibility !== "public",
    links: (row.item_links || []).map((l) => ({ node: l.node_id, relation: l.relation, label: l.label })),
  };
}

/** Pull a paper's details from Crossref and OpenAlex (both free, no key). */
export async function lookupDoi(raw) {
  const doi = String(raw || "").trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "").trim();
  if (!/^10\.\d{4,9}\/\S+$/.test(doi)) throw new Error("That does not look like a DOI (10.xxxx/…).");
  const get = (url) => fetch(url, { headers: { Accept: "application/json" } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [cr, oa] = await Promise.all([
    get("https://api.crossref.org/works/" + encodeURIComponent(doi)),
    get("https://api.openalex.org/works/https://doi.org/" + encodeURIComponent(doi)),
  ]);
  const w = cr?.message;
  if (!w && !oa) throw new Error("Neither Crossref nor OpenAlex knows that DOI.");
  const words = [];
  for (const [token, pos] of Object.entries(oa?.abstract_inverted_index || {})) for (const p of pos) words[p] = token;
  return {
    doi,
    title: w?.title?.[0] || oa?.display_name || "",
    year: w?.issued?.["date-parts"]?.[0]?.[0] || oa?.publication_year || null,
    venue: w?.["container-title"]?.[0] || oa?.primary_location?.source?.display_name || "",
    authors: (w?.author || []).map((a) => [a.family, a.given].filter(Boolean).join(", ")).filter(Boolean).slice(0, 60)
      .concat(!w ? (oa?.authorships || []).map((a) => a.author?.display_name).filter(Boolean).slice(0, 60) : []),
    abstract: words.filter(Boolean).join(" ") || String(w?.abstract || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
  };
}
