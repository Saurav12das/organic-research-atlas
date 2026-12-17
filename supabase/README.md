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
   It creates the tables, the rules for who may do what, a private bucket for files, and one
   program for each of the 24 studies in the atlas. It is safe to run again: after a schema
   change, paste the new `setup.sql` and run it; shared items and teams are kept.

3. **Make yourself an atlas admin.** Admins approve the first lead of each program and list
   new programs. In the SQL Editor, run (with your own address):

   ```sql
   insert into private.admin_emails (email) values ('you@your-institute.org');
   ```

   Do this *before* you create your account on the site. If you already have one:

   ```sql
   update public.profiles set is_admin = true
   where id = (select id from auth.users where email = 'you@your-institute.org');
   ```

   Admin addresses live only in the database, never in this repository.

4. **How people sign in.** *Authentication → Sign In / Providers → Email*: keep Email on, and
   **turn off "Confirm email"** for now. Supabase's built-in mailer only delivers to members of
   your Supabase organisation (and a few messages an hour), so confirmation mails would not
   reach invited postdocs. With it off, people create an account with their work email and a
   password and are signed in at once. See *Email* below for switching email on properly.

5. **Where sign-in may return to.** *Authentication → URL Configuration*:
   - Site URL: `https://saurav12das.github.io/organic-research-atlas/`
   - Redirect URLs: `https://saurav12das.github.io/organic-research-atlas/**` and, for testing
     on your own computer, `http://localhost:3000/**`

6. **Connect the site.** *Project Settings → API Keys* (older projects: *Project Settings → API*)
   shows the **Project URL** and the **anon / publishable key**. Put both in `js/config.js`:

   ```js
   supabase: { url: "https://<project-ref>.supabase.co", anonKey: "<anon or publishable key>", email: false, providers: [] }
   ```

   Both are public by design: the database's row-level security decides who sees what. **Never**
   put the `service_role` / secret key in the site or the repository.

7. **Try it.** Open the site, go to *Programs*, create your account, find your program and
   press *I lead this program*; as an admin, approve yourself in *Waiting for an admin* at the
   top of the same page. Then, in your program's *Team* tab, make an invite link for a colleague.

## Who may do what

| | Visitor | Signed in | Member | Program lead (PI) | Atlas admin |
|---|:-:|:-:|:-:|:-:|:-:|
| See programs, public items and listed team members | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ask to join a program, or to lead one with no lead yet | | ✓ | | | |
| Propose a program that is not in the atlas | | ✓ | | | |
| See the team's items and files | | | ✓ | ✓ | ✓ |
| Share with the team (published at once) | | | ✓ | ✓ | ✓ |
| Share with everyone | | | after a lead approves | at once | at once |
| Approve members, make invite links, publish or decline items | | | | ✓ | ✓ |
| Approve a program's first lead, list proposed programs | | | | | ✓ |

- A member's public item waits as *submitted* until a lead publishes it. If a member edits a
  public item after it is published, it goes back to *submitted*.
- Nobody approves themselves: the first lead of a program is approved by an atlas admin, and
  later members by a lead.
- Invite links carry a long random token (244 random bits) that the database keeps only as a
  SHA-256 hash; they expire (14 days unless the lead picks 7 or 30), can be limited to a number
  of uses, and can be revoked.
- People's email addresses are visible only to the leads of programs they joined (and admins).
  Public credit lines come from the name and affiliation people choose.
- Files sit in a private bucket. Members read their program's files; a file attached to a
  public item can be read by anyone, so the form warns before upload.

All of this is enforced by the database (`migrations/`), not by the page, and is tested case by
case in `tests/policies_test.sql` (58 checks, run in CI on every push).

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

Until then, accounts are not tied to a verified address. That is why an admin approves each
program's first lead and a lead approves each member: check that the person is who they say
before approving, for example by replying to their institutional address.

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
psql -d atlas_test -f supabase/migrations/20261217000000_program_workspaces.sql
psql -d atlas_test -f supabase/tests/policies_test.sql
```

The last command ends with `All policy checks passed.` and leaves nothing behind (it rolls back).

## Files

| File | What it is |
|---|---|
| `migrations/*.sql` | The schema, rules and functions. Edit these. |
| `seed.sql` | One program per atlas study. Generated by `scripts/build_data.py`. |
| `setup.sql` | Migrations and seed in one file, to paste into the SQL Editor. Generated. |
| `tests/local_stub.sql` | The few Supabase pieces the schema uses, for a plain Postgres. |
| `tests/policies_test.sql` | Who may do what, checked case by case. |
