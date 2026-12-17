# Program workspaces (Supabase)

Sign-in for the people who run a program (a long-term trial, a cohort, a diet study), so they
can share papers, findings, datasets, methods and news with their team and, once a program
lead approves, with everyone. Everything shared links into the study's knowledge graph.

The atlas works without this. Until `js/config.js` names a Supabase project, nothing here is
loaded and the site stays a static atlas.

## Set it up (about ten minutes)

You need a free Supabase account. Everything below happens in the Supabase dashboard, in
your own browser; nothing needs a command line.

1. **Organisation and project.** At [supabase.com/dashboard](https://supabase.com/dashboard),
   create an organisation (plan: Free) and, in it, a project. Name it `organic-research-atlas`,
   choose the region nearest most users (for Pennsylvania, *East US*), and save the database
   password in a password manager. The site never needs it.

2. **Create the tables.** Open *SQL Editor*, start a new query, paste the whole of
   [`setup.sql`](setup.sql) and press *Run*. If the editor warns about a destructive operation,
   confirm: that is the `drop policy if exists` lines that make the file safe to run twice. It
   should end with *Success. No rows returned*.
   It creates the tables, the rules for who may do what, a private bucket for files, the table
   that *Add a study* sends to, and one program for each of the 24 studies in the atlas. It is safe to run again on a
   new project. On a project people already use, follow
   [`live-upgrade/README.md`](live-upgrade/README.md) instead: it takes a backup first, and
   it does not re-run the program seed (which resets the name, design, category and start
   year of the 24 seeded programs to the atlas's values, undoing a lead's edits).

3. **Make yourself an atlas admin.** Admins approve new site accounts, approve the first lead of
   each program and list new programs. In the SQL Editor, run (with the address you sign in with):

   ```sql
   insert into private.admin_emails (email) values ('you@your-institute.org')
   on conflict do nothing;
   ```

   Do this *before* you create your account on the site: an address on that list is made an
   approved admin the moment its account is created. If you already have an account, also run:

   ```sql
   update public.profiles set is_admin = true, account_status = 'approved'
   where id = (select id from auth.users where email = 'you@your-institute.org');
   ```

   It should report `UPDATE 1`. Check with
   `select display_name, is_admin, account_status from public.profiles where is_admin;`.
   Admin addresses live only in the database, never in this repository.

4. **How people sign in.** *Authentication → Sign In / Providers → Email*: keep Email on, and
   **turn off "Confirm email"** for now. Supabase's built-in mailer only delivers to members of
   your Supabase organisation (and a few messages an hour), so confirmation mails would not
   reach invited postdocs. With it off, people create an account with their work email and a
   password and are signed in at once. See *Email* below for switching email on properly.
   If "Confirm email" is on, a new account cannot sign in until its confirmation link is opened,
   and the built-in mailer will not deliver that link to colleagues outside your Supabase team.
   Turning it off does not let anyone in unchecked: every new account waits for an admin.

5. **Where sign-in may return to.** *Authentication → URL Configuration*:
   - Site URL: `https://saurav12das.github.io/organic-research-atlas/`
   - Redirect URLs: `https://saurav12das.github.io/organic-research-atlas/**` and, for testing
     on your own computer, `http://localhost:3000/**`

   Why this matters: a new project's Site URL is `http://localhost:3000`. The site asks Supabase
   to send people back to `…/organic-research-atlas/?view=programs` (with `&invite=…` when they
   came from an invite link, or `?view=contribute` when they signed up on *Add a study*); when that address is not on the Redirect URLs list, Supabase
   silently uses the Site URL instead, which is how confirmation links ended up on
   `localhost:3000`. With both settings above, links return to the Programs page, which reports
   whether the link worked (an expired or used link says so and can be retried).

6. **Connect the site.** *Project Settings → API Keys* (older projects: *Project Settings → API*)
   shows the **Project URL** and the **anon / publishable key**. Put both in `js/config.js`:

   ```js
   supabase: { url: "https://<project-ref>.supabase.co", anonKey: "<anon or publishable key>", email: false, providers: [] }
   ```

   Both are public by design: the database's row-level security decides who sees what. **Never**
   put the `service_role` / secret key in the site or the repository.

7. **Try it.** Open the site, go to *Programs* and sign in (or create your account). As an
   admin you see *Open the admin dashboard* (also at `?view=admin`). There:
   - **Site accounts** lists new accounts, waiting by default, with their email, whether it is
     confirmed, sign-up and last sign-in dates, the note they left and any program requests.
     *Approve* or *Reject* each (an optional note is kept with the decision; *Reject* asks you to
     press twice). Your own account and other admins' accounts have no buttons.
   - **Program lead requests** lists people asking to be the first lead of a program. *Approve as
     lead* stays disabled until that person's site account is approved. Your own request is
     marked; approving it is allowed for an admin and recorded with your name as the decider.
   - **Study submissions** lists studies sent in through *Add a study*, waiting by default, with
     the paper, the finding, the sender, their email and whether their site account is approved.
     *Publish*, *Ask for changes* (needs a note), *Decline*; published ones can be unpublished.
     See *Study submissions* below.
   - **Proposed programs** lists programs people asked to add; *List it* publishes one.

   To test the lead review the way a colleague will meet it, use a second address that is not
   on the admin list (a colleague's, or a second address of your own):
   1. In a private window, create an account with it, leave a note, and press *I lead this
      program* (or *Ask to join*) on a program. The page says the account is waiting.
   2. As the admin, open the dashboard: the account is under *Site accounts* and its request
      under *Program lead requests*, with *Approve as lead* disabled. Approve the account, then
      the request.
   3. Back in the private window, reload *Programs*: the account is approved and the person leads
      the program. In its *Team* tab, make an invite link and open it in a third window to see
      how an invited member joins (they also wait for account approval before they gain access).

   Approving or rejecting a real person's account is a real decision: use test addresses you
   control for trials, and delete the test accounts afterwards (*Authentication → Users*).

## Who may do what

| | Visitor | Signed in, waiting | Signed in, approved | Member | Program lead (PI) | Atlas admin |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| See programs, public items and listed team members | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Edit own profile, leave a note for the admins | | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ask to join a program, or to lead one with no lead yet | | ✓ (waits) | ✓ | | | |
| Propose a program that is not in the atlas | | | ✓ | | | |
| See the team's items and files | | | | ✓ | ✓ | ✓ |
| Share with the team (published at once) | | | | ✓ | ✓ | ✓ |
| Share with everyone | | | | after a lead approves | at once | at once |
| Approve members, make invite links, publish or decline items | | | | | ✓ | ✓ |
| Approve site accounts and a program's first lead, list proposed programs | | | | | | ✓ |
| Send a study through *Add a study*; edit or withdraw it while it waits | | ✓ (published once approved) | ✓ | ✓ | ✓ | ✓ |
| Read published studies (community submissions) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Publish, send back, decline, unpublish or delete sent studies | | | | | | ✓ |

- A member's public item waits as *submitted* until a lead publishes it. If a member edits a
  public item after it is published, it goes back to *submitted*.
- Nobody but an admin approves themselves: the first lead of a program is approved by an atlas
  admin, and later members by a lead. Membership counts only once the person's site account is
  approved (see *Account approval*).
- Invite links carry a long random token (244 random bits) that the database keeps only as a
  SHA-256 hash; they expire (14 days unless the lead picks 7 or 30), can be limited to a number
  of uses, and can be revoked.
- People's email addresses are visible only to the leads of programs they joined (and admins).
  Public credit lines come from the name and affiliation people choose.
- Files sit in a private bucket. Members read their program's files; a file attached to a
  public item can be read by anyone, so the form warns before upload.

All of this is enforced by the database (`migrations/`), not by the page, and is tested case by
case in `tests/policies_test.sql` (58 checks), `tests/account_approval_test.sql` (48 checks)
and `tests/study_submissions_test.sql` (61 checks), all run in CI on every push.

## Account approval

Every new site account starts **waiting**. Until an atlas admin approves it, the database treats
the person as a visitor who can also edit their own profile and ask to join programs: they read
everything public, but their memberships, even active ones from an invite link, give no access,
and they cannot share, propose programs, or edit or delete anything they wrote. The page explains
this and lets them leave a note for the admins (`access_note`, up to 600 characters).

- **Approve**: the account works normally. Who decided, when, and the note are recorded.
- **Reject**: the person stays signed in as a visitor. Public content they published earlier stays
  public under its licence and credit, but they no longer appear in public team lists or counts,
  cannot edit or delete it, and cannot ask to join or redeem invites (they can still leave a
  program). Rejection can be undone by moving the account back to waiting or approving it.
- Public content is never hidden by an account decision: visitors see exactly what they saw before.

**Accounts made before this was introduced** (migration `20261218000000_account_approval.sql`)
are sorted once, when the migration runs:

| Existing account | Becomes | Recorded reason |
|---|---|---|
| An admin (`is_admin`, or its email on `private.admin_emails`) | approved | atlas admin |
| Anyone with at least one *active* membership | approved | already an active program member |
| Everyone else (signed up only, requested only, or left) | waiting | — |

Requests already waiting are kept and wait for the account review. Running the migration again
changes nothing: it only fills accounts that have no status yet. This is tested in
`tests/account_backfill_test.sql` (11 checks). On a live project,
[`live-upgrade/1b-accounts-preview.sql`](live-upgrade/1b-accounts-preview.sql) lists each account
and what it will become, before anything changes.

To see the outcome after running it:

```sql
select account_status, count(*) from public.profiles group by 1;
```

## Study submissions (Add a study)

*Add a study* sends a study straight to the database (`public.study_submissions`, migration
`20261219000000_study_submissions.sql`); it no longer opens a GitHub issue. Anyone with a site
account can send one, including an account that is still waiting for approval, so a new
contributor does not wait twice.

| Status | Who sets it | What happens |
|---|---|---|
| `submitted` | the sender (sending, or saving an edit) | Waits on the admin dashboard. The sender can edit or withdraw it. |
| `changes_requested` | an admin, with a note | The sender sees the note under *Your studies*, edits, and it goes back to `submitted`. |
| `published` | an admin, once the sender's site account is approved | Shown on the atlas to everyone, credited to the sender. The sender can no longer change or withdraw it. |
| `declined` | an admin | Not shown. The sender sees it as *Not published* and can delete it; an admin can move it back to waiting. |

What the database enforces, whatever the page does:

- Visitors cannot read the table at all. They get published studies only through
  `public.published_studies()`, which returns the study, the finding, its licence and the
  sender's chosen name and affiliation, never the sender's id, email, the admins' notes or the
  sender's note to the admins.
- *Add a study* does not ask whether a study may be used to train AI models. The page never sends
  `training_consent`, so a new study keeps the column's default (`false`, not consented) whatever
  the sender's profile default, and an edit leaves the answer a study already has. Admins still
  see each study's recorded answer. Program items keep their own per-item opt-in.
- A sender reads and changes only their own studies, only while they wait, and cannot set the
  status, the review fields, the credit line or move a study to someone else. Each account may
  have 10 studies waiting at once. A rejected account cannot send or edit.
- Only an admin changes the status (`public.review_submission`), and a study is published only
  if the sender's account is approved. Who reviewed it and when is recorded.
- Every study needs a DOI or a citation, a named study, a researcher, an outcome area, both sides
  of the comparison and a one- or two-sentence finding, and carries CC BY 4.0 or CC0.

Where published studies appear: under *Community submissions* on Evidence (each has a link,
`?view=evidence&submission=<id>`) and, for a study the atlas already holds, in its panel on the
map. They are marked as community submissions and kept out of the curated dataset: the atlas's
counts, charts, gap table, downloads and knowledge graph leave them out. To fold one into the
curated data, use *Copy as atlas JSON* on its card and add it under `content/` after checking
it against the paper.

**On a project set up before this was added**, follow
[`live-upgrade/README.md`](live-upgrade/README.md): it applies account approval and this
migration together, in one transaction, after a preflight and a backup. Until the
upgrade is run, *Add a study* and the dashboard say that sending is not set up yet, and the public pages
simply show no community submissions. To check afterwards:

```sql
select status, count(*) from public.study_submissions group by 1;
select count(*) from public.published_studies();
```

## Built to be merged later

The workspace is independent of the rest of the atlas, and shaped so it can feed or join a
larger database such as OpenAgData:

- **Stable ids.** Rows have UUID keys. Items link to the atlas's knowledge graph by node id
  (`system:rodale-fst/MNR`, `finding:…`, `paper:…`, `crop:maize`; see `scripts/build_graph.py`),
  which do not change between releases.
- **Provenance and rights on every item.** Author, affiliation, licence (CC BY 4.0 by default,
  or CC0), publication time, and an `origin` column naming where the row came from.
- **Consent for training is explicit and per item.** `training_consent` is off unless the
  author ticks it; the database refuses it on an all-rights-reserved item.
- **An open export.** The `open_items` view holds exactly what any visitor can see. To write it
  as JSON Lines in the same shape as `data/knowledge-graph.jsonl`:

  ```bash
  python3 scripts/export_community.py --training-only
  ```

  It reads with the public key, so it cannot leak anything private. Output goes to `exports/`
  (not committed).
- **Portable SQL.** `migrations/` is plain Postgres plus Supabase's `auth.uid()` and storage
  tables; `tests/local_stub.sql` stands in for those on any Postgres.

## Email

To send sign-in links and password resets to anyone, give Supabase your own SMTP server
(*Authentication → Emails → SMTP Settings*; a free tier of Resend, Postmark or your institute's
mail server works). Then turn "Confirm email" back on and set `email: true` in `js/config.js`,
which adds *Email me a link* and *Forgot password* to the sign-in form.

Until then, accounts are not tied to a verified address. That is why an admin approves each new
account and each program's first lead, and a lead approves each member: check that the person is
who they say before approving, for example by replying to their institutional address. The
dashboard shows whether an address is confirmed.

## Limits of the free plan

At the time of writing: a 500 MB database, 1 GB of files, 50,000 monthly active users, and
projects that **pause after a week without activity** (restore them from the dashboard with one
click; nothing is lost). Check [supabase.com/pricing](https://supabase.com/pricing) for current
numbers. Text items take a few kilobytes, so the database limit is far away; files are the
thing to watch.

## Testing locally

On any machine with PostgreSQL 15 or later:

```bash
createdb atlas_test
psql -d atlas_test -f supabase/tests/local_stub.sql
for f in supabase/migrations/*.sql; do psql -d atlas_test -f "$f"; done
psql -d atlas_test -f supabase/tests/policies_test.sql
psql -d atlas_test -f supabase/tests/account_approval_test.sql
psql -d atlas_test -f supabase/tests/study_submissions_test.sql
```

The last three end with `All policy checks passed.`, `All account approval checks passed.` and
`All study submission checks passed.` and leave nothing behind (they roll back). The backfill test needs a database that has only the
first migration, because it runs the approval migration itself:

```bash
createdb atlas_backfill
psql -d atlas_backfill -f supabase/tests/local_stub.sql
psql -d atlas_backfill -f supabase/migrations/20261217000000_program_workspaces.sql
psql -d atlas_backfill -f supabase/tests/account_backfill_test.sql
```

## Files

| File | What it is |
|---|---|
| `migrations/*.sql` | The schema, rules and functions. Edit these. |
| `seed.sql` | One program per atlas study. Generated by `scripts/build_data.py`. |
| `setup.sql` | Migrations and seed in one file, to paste into the SQL Editor. Generated. |
| `tests/local_stub.sql` | The few Supabase pieces the schema uses, for a plain Postgres. |
| `tests/policies_test.sql` | Who may do what, checked case by case. |
| `tests/account_approval_test.sql` | Waiting, approved and rejected accounts, and the admin tools. |
| `tests/account_backfill_test.sql` | How accounts made before account approval are sorted. |
| `tests/study_submissions_test.sql` | Sending, reviewing and publishing studies from *Add a study*. |
| `live-upgrade/` | Upgrading a project people already use: preflight, backup, apply, verify, rollback. Its README is the runbook. |
