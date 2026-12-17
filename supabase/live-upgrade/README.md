# Upgrading the live project: account approval and study submissions

The live Supabase project was set up with the first migration (`20261217000000_program_workspaces.sql`,
through `setup.sql`). The site now also uses two later ones:

- `20261218000000_account_approval.sql`: every account has a status (waiting, approved, not
  approved), and an atlas admin reviews new accounts.
- `20261219000000_study_submissions.sql`: *Add a study* sends to the database, and an admin publishes.

This folder brings the live project up to date: a backup first, one transaction that either
applies completely or changes nothing, checks before and after, and a way back. Nothing here runs
by itself. Every step is something you start, and steps 1, 2 and 5 only read.

The site already copes with either schema. Against the old one, *Add a study* and the admin
dashboard say they are not set up yet, and the public pages show no community submissions (checked
in a browser, 11 of 11). So it does not matter that the site was deployed first.

## The steps at a glance

| Step | What | File | Changes the database? |
|---|---|---|---|
| 0 | Check that the API does not expose the `private` schema | dashboard | no |
| 1 | Preflight: what the project holds now; who becomes approved or waiting | `1a-preflight.sql`, `1b-accounts-preview.sql` | no |
| 2 | Backup with `pg_dump`, checked without a server | Mac terminal | no |
| 3 | Make your own account an atlas admin | `3-admin.sql` | yes: your `is_admin` flag, one row in `private.admin_emails` |
| 4 | Apply both migrations in one transaction | `4-apply.sql` | yes |
| 5 | Verify, and compare with the preflight | `5-verify.sql` | no |
| 6 | Auth settings, if not already set | dashboard | no (Auth settings only) |
| 7 | Try it on the site | browser | only what you do there |
| – | Rollback, only if needed | `rollback.sql` | yes |

Allow about an hour, at a time when few people use the site. Step 4 itself took 63–82 ms in every
rehearsal. It waits at most 10 seconds for a lock and otherwise stops without changing anything.

## What is known, and what only the live project can show

**Known: rehearsed here** on PostgreSQL 16. The rehearsal used copies built from both versions of
the first migration that the live project could have (commits `15729a1` and `131e497`). Each copy
held sample data covering every case the upgrade sorts:

- an account asking to lead a program;
- an active lead and an active member;
- a former member whose public item stays public;
- an account that proposed a program;
- an account that only asked to join.

The copies also held items of each visibility, graph links, an invite and a file.

| Check | From 15729a1 | From 131e497 |
|---|---|---|
| Preflight (28 rows) | 13 ok, 15 info, 0 look | 13 ok, 15 info, 0 look |
| Backup: tables in the archive / row counts equal to the live counts | 7 / yes | 7 / yes |
| Step 4 without an admin; step 3 with the placeholder; step 4 failing just before commit | all refused, nothing changed | all refused, nothing changed |
| Step 4 | applied in 67 ms | applied in 71 ms |
| Step 5 (21 rows) | 14 ok, 5 compare (all equal), 2 info, 0 FAIL | the same |
| Content fingerprint (7 tables), before = after | identical | identical |
| Step 4 run a second time | no change; verify identical | no change; verify identical |
| Upgraded schema compared with a new project built from `setup.sql` | identical | identical |
| Access-rule suites on an upgraded copy: policies, account approval, study submissions | 58, 48, 61 checks: all pass | 58, 48, 61 checks: all pass |
| Rollback while a study and an account decision exist | refused | refused |
| Rollback with the discard switch on | schema back to the first migration; all content kept | the same |
| Step 4 again after the rollback | applied; 0 FAIL | applied; 0 FAIL |

The rehearsal's database user was a superuser. Supabase's `postgres` user is not, so one Postgres
rule was tested separately with a non-owner role. Creating a trigger on a table you do not own
needs only the trigger privilege, but dropping it needs owner rights. `auth.users` belongs to
Supabase's auth service. The first migration therefore now replaces its sign-up trigger only when
the trigger is missing or wrong, and re-running it needs no more rights than the first run did.
Tested: a non-owner can create the trigger on a first run, and a re-run is a no-op.

**Only the live project can show** these. Each one has a row or a step that checks it:

| Unknown | Checked by |
|---|---|
| Postgres version (`pg_dump` 17 reads 15, 16 and 17) | preflight row 1 |
| Which version of the first migration is live, and anything added by hand (policies, functions) | rows 6–9 |
| How many accounts, and who becomes approved or waiting | rows 11–15 and `1b` |
| Whether the sign-up trigger is in place, and the owner rights step 4 needs | rows 25–26 |
| Whether the API exposes `private` | step 0 and row 27 |
| What `public.rls_auto_enable` is, and whether an event trigger runs it | step 1c |
| That the session pooler accepts `pg_dump`, and whether `postgres` may read `auth` and `storage` tables | step 2 |
| How the SQL editor handles a script with its own `begin`/`commit` | not tested; use `psql`, as rehearsed |
| Auth URL settings and email delivery | step 6 |

## Before you start

- The Mac copy of the repository is up to date (`git pull`), so it has this folder.
- `psql` and `pg_dump` 17 on the Mac (you have 17.11). No Supabase CLI and no local server are needed.
- You have signed in to the site at least once with the address you will make an admin.
- You know the database password. If not, reset it under *Project Settings → Database*. The site
  never uses this password (it uses the publishable key), so a reset affects nothing else here.
- A private folder for the outputs, outside the repository. Some outputs list email addresses,
  and the backup holds every row:

  ```bash
  mkdir -p ~/atlas-upgrade && chmod 700 ~/atlas-upgrade
  ```

### Connecting without exposing the password

In the dashboard, press *Connect* and copy the **Session pooler** URI. Delete the
`:[YOUR-PASSWORD]` part, so that no password is written anywhere, and add `?sslmode=require`:

```bash
export ATLAS_DB='postgresql://postgres.<project-ref>@<pooler-host>:5432/postgres?sslmode=require'
```

Every `psql` or `pg_dump` command then asks `Password:`. What you type is not shown, stored or
kept in shell history. Test the connection:

```bash
psql "$ATLAS_DB" -X -c 'select current_user, version()'
```

It should print `postgres` and the server version. Run every command below from the top folder of
your copy of the repository (`cd` there first).

## Step 0: the private schema stays private

*Project Settings → Data API* (older dashboards: *API*) → *Exposed schemas*: `public` (and
`graphql_public`) only. If `private` is listed, remove it. Preflight row 27 shows the same
setting from the database side (`pgrst.db_schemas`).

## Step 1: preflight (read-only)

```bash
psql "$ATLAS_DB" -X -f supabase/live-upgrade/1a-preflight.sql > ~/atlas-upgrade/1a-preflight.txt
psql "$ATLAS_DB" -X -f supabase/live-upgrade/1b-accounts-preview.sql > ~/atlas-upgrade/1b-accounts.txt
```

Or paste each file into the SQL editor and download the result as CSV. `1b` lists email
addresses: keep it private.

Every row of `1a` says `ok`, `look` or `info`. Go on when nothing says `look`, or when each `look`
is explained by the table below.

| Row | If it says `look` |
|---|---|
| 1 database | Not 15–17: stop. `pg_dump` 17 cannot back up a newer server. |
| 2 connected as | Not `postgres`: use the session pooler URI (user `postgres.<project-ref>`). |
| 3 first-migration tables | Fewer than 8: this is not the atlas project, or its setup did not finish. Stop. |
| 4, 5 already applied | Someone ran a migration before. Step 4 is safe to run again (rehearsed), but compare closely in step 5. |
| 7 atlas policies missing | Step 4 puts them back. Note which ones. |
| 8, 9 not from the repository | Added by hand. Step 4 leaves them as they are. Check what they allow: a policy added by hand can widen access. |
| 9 lists `public.rls_auto_enable` | Seen on the live project. Run step 1c below before going on. |
| 10 storage bucket | Missing: step 4 creates it. |
| 11, 12 accounts without a profile | Those people cannot use the program features before or after the upgrade. Note who; ask before step 4. |
| 25 sign-up trigger | Not `in place`: step 4 has to replace it, which needs owner rights on `auth.users` (row 26). Without them, step 4 stops and changes nothing. |
| 26 owner rights | Atlas objects owned by another role: step 4 will stop with `must be owner of …`, changing nothing. `storage.objects: neither seen`: the three file policies exist (row 7), so the rights to make them existed. Supabase grants those rights through an extension this row cannot always see. Step 4 then either succeeds or stops with `must be owner of table objects`, changing nothing. |

Keep `1a-preflight.txt`: step 5 compares with rows 15 and 21–24. Row 24 is a fingerprint of every
row of seven tables. It gives the number of rows and a hash of their content, for profiles
(excluding `is_admin`, `updated_at` and the new columns), programs, memberships, shared items,
links, invites and files. The upgrade must leave it unchanged, character for character.

In `1b`, read the column `after_upgrade` for each person:

- `approved: atlas admin`, or `approved: active member` (an active member keeps access).
- `waiting for an admin`: everyone else. They can still sign in. Their earlier requests are kept,
  and `what_changes` says what waits for approval. After step 4, approve the people you
  recognise under *Admin → Site accounts*.

### Step 1c: the extra function `rls_auto_enable` (seen on the live project)

The live preflight lists one function that is not part of the atlas: `public.rls_auto_enable`. As
seen in the dashboard, it:

- loops over `pg_event_trigger_ddl_commands()` for `CREATE TABLE`, `CREATE TABLE AS` and `SELECT INTO`;
- for a table or partitioned table in `public`, runs `ALTER TABLE … ENABLE ROW LEVEL SECURITY`;
- catches any error and logs it.

Check it read-only, and keep the output. The backup in step 2 holds the function, but not the event
trigger that runs it.

```bash
psql "$ATLAS_DB" -X -f supabase/live-upgrade/1c-rls-auto-enable.sql > ~/atlas-upgrade/1c-rls-auto-enable.txt
```

| Row | Expect | If not |
|---|---|---|
| 1 function | returns `event_trigger` | Another return type means it is not run by DDL at all, so it cannot touch step 4. But `public` is exposed through the API: look at what it does. |
| 3 security | `invoker`, or `definer` with a `search_path` | A `definer` without a `search_path` makes 5-verify row 10 FAIL, naming only `public.rls_auto_enable`. That is not caused by the upgrade, so it is not a reason to roll back. Fixing it is a separate change. |
| 4 body | enables yes, forces no, catches yes, raises no, other statements none | **forces YES:** stop. `study_submissions` would get forced RLS, and with row 8's "bypasses RLS: no" the admin and published-studies functions would see no rows. **Raises, or no catch:** an error in it stops step 4, which then changes nothing. **Other statements:** read the body before step 4. |
| 5 event triggers | on `ddl_command_end`, enabled | **none or disabled:** it never runs, so it has no effect on the upgrade. **Another event:** `pg_event_trigger_ddl_commands()` fails outside `ddl_command_end`, before its catch, so step 4 would stop (changing nothing); ask first. |
| 6 already there | `yes`, or `no` | `yes`: the first migration already ran under it, which is direct evidence that they coexist. `no`: it was added later; the rehearsal below covers that case. |
| 7, 8 RLS | none without it; none forced | A table listed here existed before the upgrade. Note it. |

Run 1c again just before step 4. The body md5 in row 1 should be unchanged.

**Rehearsed** with a reconstruction attached to `ddl_command_end` for every command (the widest
case), in three variants:

- security invoker;
- security definer without a `search_path`;
- one whose `ALTER` always fails, to exercise the catch.

| | Result |
|---|---|
| Preflight | the only `look` is row 9, naming this function, as live |
| Step 4 | applied in 85–92 ms (66 ms without it); 0 errors |
| What the event trigger did | It ran after each of the 188 DDL commands in step 4. It acted on exactly one, `public.study_submissions`: RLS enabled, or the error caught and logged. The 7 existing tables are `create table if not exists` and produce no command. |
| Step 5 | 0 FAIL, except row 10 for the definer variant, which names only `public.rls_auto_enable`; fingerprint before = after |
| Schema compared with the same upgrade without it | identical, apart from the function's own definition |
| Access-rule suites after the upgrade | 58, 48 and 61 checks pass |
| Rollback, then step 4 again | both succeed. The rollback creates no table, so the event trigger does nothing; the function and its event trigger are left as they were. |

Nothing in step 4 or the rollback names this function or any event trigger, or grants or revokes
across all of `public`. The study table's own migration enables RLS on it a few statements later in
the same transaction, so the event trigger changes nothing that step 4 does not do itself. The
rehearsal's `postgres` is a superuser, which bypasses even forced RLS, so the effect of a forcing
body could not be shown here. Rows 4 and 8 cover that case.

## Step 2: backup (Free plan: there are no project backups, so this is the backup)

```bash
cd ~/atlas-upgrade
pg_dump -d "$ATLAS_DB" -Fc -n public -n private -f atlas-before.dump
shasum -a 256 atlas-before.dump > atlas-before.dump.sha256
```

This holds every atlas table, view, function, policy and grant, and all their rows, in the
`public` and `private` schemas. Check it without a server:

```bash
pg_restore -l atlas-before.dump | grep -c 'TABLE DATA'
pg_restore -f atlas-before.sql atlas-before.dump
awk '/^COPY /{t=$2; n=0; next} $0 == "\\." {if (t != "") print t, n; t=""; next} t != "" {n++}' atlas-before.sql | sort
```

- The first command should print `7`. The tables are `admin_emails`, `invites`, `item_links`,
  `memberships`, `profiles`, `programs` and `shared_items`.
- The `awk` line counts the rows each table holds in the backup. They must equal the live counts in
  preflight row 24 (profiles, programs, memberships, shared_items, item_links, invites) and row
  14 (`admin_emails`, the first number).

In the rehearsal every count matched. Equal counts and a full table list show the archive is
complete and readable. A full restore cannot be tested on the Mac, because there is no local
Postgres server. `atlas-before.sql` is the same backup as readable SQL. Open it, or search it,
to see any row.

**Optional, sensitive:** account and file records. The upgrade does not change their rows.

```bash
pg_dump -d "$ATLAS_DB" -Fc --data-only -t auth.users -t auth.identities -t storage.buckets -t storage.objects -f auth-storage-before.dump
```

This file holds password hashes and email addresses. Keep it in `~/atlas-upgrade` and delete it
once step 5 passes. If `pg_dump` answers `permission denied`, skip it. Uploaded files themselves
live in Supabase Storage, not in the database. The upgrade leaves them alone. To keep copies,
download them from *Storage → program-files* (preflight row 20 says how many there are).

**Without a terminal:** the Table Editor can export each table as CSV, where your dashboard offers
it. This is a weaker backup (no functions, policies or grants), but it is better than none.

## Step 3: make your account an atlas admin

Step 4 refuses to run until an atlas admin exists. After the upgrade, only an admin can approve
accounts. Write your address into a copy outside the repository, so it never lands in git:

```bash
sed '/<- your sign-in address/s/you@your-institute.org/YOUR-SIGN-IN-ADDRESS/' supabase/live-upgrade/3-admin.sql > ~/atlas-upgrade/3-admin.sql
psql "$ATLAS_DB" -X -v ON_ERROR_STOP=1 -f ~/atlas-upgrade/3-admin.sql
```

Or paste `3-admin.sql` into the SQL editor and change the address on the marked line. The step
prints the admins and should list you. Then run `1b` again. Your row should now say
`approved: atlas admin`.

## Step 4: apply

```bash
psql "$ATLAS_DB" -X -v ON_ERROR_STOP=1 -f supabase/live-upgrade/4-apply.sql > ~/atlas-upgrade/4-apply.log 2>&1; echo "exit $?"
```

- `exit 0`: done. The log holds `NOTICE … does not exist, skipping` lines, which are normal.
- Any other exit code: read the last `ERROR` line in the log. Nothing changed, because the file is
  one transaction (`begin` … `commit`) and psql stops at the first error. Confirm with preflight
  row 4, which should still say `no`. Then ask before trying again.

What it does, in order:

1. Checks that atlas tables and an admin exist.
2. Re-applies the current first migration. Where it is already current, this leaves everything as
   it is. Where `15729a1` is live, it adds the explicit table grants.
3. Applies account approval, sorting existing accounts once.
4. Applies study submissions.
5. Checks the result before committing: every account has a status, an approved admin exists, the
   study table exists, and the sign-up trigger is in place.

It does not re-run the program seed. The seed would reset the 24 seeded programs' names, designs,
categories and start years to the atlas's values.

Do not run `setup.sql`, or the migration files one by one, on the live project. The
paste-into-SQL-editor route works in principle, because the file has its own `begin`/`commit`.
Only `psql` was rehearsed, though.

## Step 5: verify (read-only)

```bash
psql "$ATLAS_DB" -X -f supabase/live-upgrade/5-verify.sql > ~/atlas-upgrade/5-verify.txt
diff <(grep 'rows and content per table' ~/atlas-upgrade/1a-preflight.txt | cut -d'|' -f2) \
     <(grep 'rows and content per table' ~/atlas-upgrade/5-verify.txt | cut -d'|' -f2) && echo "content unchanged"
```

- Every row marked `ok`/`FAIL` should say `ok`.
- The `compare` rows must match the preflight:
  - Row 4 against row 15, except that you now count as approved if row 15 counted you as waiting.
  - Rows 16–18 against rows 21–23, which are what visitors see.
  - Row 19 against row 24: `content unchanged`.
- The verify also checks:
  - RLS on every public table, and a fixed `search_path` on every security-definer function.
  - Visitors cannot read the study table, but can list published studies.
  - None of the 11 admin functions is callable by visitors.
  - No active member lost access.
  - The sign-up trigger is in place.

A `FAIL`, or a `compare` row that differs, means: read *Rollback* below before anything else.

## Step 6: Auth settings

If the live project was set up from [`../README.md`](../README.md), these are already right.
Check them once:

- *Authentication → URL Configuration*: Site URL `https://saurav12das.github.io/organic-research-atlas/`
  and Redirect URLs `https://saurav12das.github.io/organic-research-atlas/**`. Without them,
  sign-in links return to `localhost:3000`.
- *Authentication → Sign In / Providers → Email*: see step 4 and *Email* in `../README.md`.
  Supabase's built-in mailer delivers only to members of your Supabase organisation, a few
  messages an hour. The guide therefore keeps "Confirm email" off until the project has its own
  SMTP. Every new account still waits for an admin.

## The admin page

**URL:** <https://saurav12das.github.io/organic-research-atlas/?view=admin>. It is also linked
from *Programs*: the *Atlas admin* panel has *Open the admin dashboard*, and *Admin dashboard*
sits next to your name.

**Prerequisites:**

1. You are signed in on the site (*Programs → Sign in*) with your own account.
2. That account's profile has `is_admin = true`, which step 3 sets. Otherwise the page says
   *This page is for atlas admins*. The page only decides what to show: each admin function
   checks `is_admin` again in the database.
3. Nothing else. The live site already names the project in `js/config.js`.

**What it shows, before and after step 4:**

| Section | Before step 4 (now) | After step 4 |
|---|---|---|
| Site accounts | *Account approval is not set up on the database yet* | Accounts, waiting first, with *Approve* / *Reject* |
| Program lead requests | Listed | Listed. *Approve as lead* waits until that person's account is approved. |
| Study submissions | *Study submissions are not set up on the database yet* | Studies, waiting first, with *Publish* / *Ask for changes* / *Decline* |
| Proposed programs | Listed | Listed |

Until the commit that fixes it reaches `main`, the live page's notices still say to run a single
migration file in the SQL editor. Follow this runbook instead: one file alone skips the backup
and the checks, and study submissions need account approval first.

## Step 7: try it on the site

These are real actions on the live project: use addresses you control.

- **As a visitor** (private window): *Programs* and the FST page show the same team and counts as
  before. *Evidence* loads, with no community submissions yet. *Add a study* asks you to sign in.
- **As yourself:** open <https://saurav12das.github.io/organic-research-atlas/?view=admin>. The counts under *Site accounts* match verify
  row 4. Approve the waiting people you recognise from `1b`.
- **With a second address** (optional, the full path):
  1. Create the account in a private window, or under *Authentication → Users → Add user*.
  2. Its page says it is waiting. Approve it in the dashboard.
  3. Send a study from *Add a study*. It appears under *Study submissions*.
  4. Publish it. It appears on *Evidence* under *Community submissions*.
  5. Then unpublish or delete it, and delete the test user under *Authentication → Users*. Its
     profile and its studies go with it.

## Rollback (only if needed)

`rollback.sql` removes study submissions and account approval, and puts back the first migration's
functions, triggers and policies. It is one transaction, like step 4.

1. It refuses while anything would be lost: studies sent in, account decisions, or access notes.
   If you need to, export them first:

   ```bash
   cd ~/atlas-upgrade
   psql "$ATLAS_DB" -X -c "\copy (select * from public.study_submissions) to 'studies.csv' csv header"
   psql "$ATLAS_DB" -X -c "\copy (select id, display_name, account_status, access_note, account_reviewed_at, account_review_note from public.profiles) to 'account-decisions.csv' csv header"
   ```

   Then copy `rollback.sql` into `~/atlas-upgrade`, and in the copy change
   `set_config('atlas.rollback_discards', 'off', true)` to `'on'`.
2. Run it, from the repository folder (or point `-f` at your edited copy):

   ```bash
   psql "$ATLAS_DB" -X -v ON_ERROR_STOP=1 -f supabase/live-upgrade/rollback.sql; echo "exit $?"
   ```

3. Run `1a` again. Rows 4 and 5 should say `no`, and row 24 should equal the original preflight.

What the rollback keeps and changes:

- **Kept:** all content (programs, memberships, items, links, invites, files, accounts), your admin
  flag and the admin-list row from step 3.
- **Lost:** only what the upgrade recorded, namely account decisions and notes, and studies sent in.
- **Changed:** `updated_at` on profiles stays at the upgrade time.
- **Stricter than before, in two harmless ways** (measured: these are the only schema differences;
  see *Grant changes*):
  - The six trigger functions are no longer executable by everyone. A trigger function cannot be
    called directly anyway.
  - Where `15729a1` was live, `anon` and `authenticated` lose INSERT/DELETE grants on `profiles`
    that no policy ever allowed them to use.
- The site works with the rolled-back schema, as it does today.

The backup from step 2 is the last resort, behind the rollback. Restoring it into the live project
has not been rehearsed against Supabase. Do not improvise it: a single table's rows can be put back
with `pg_restore --data-only -t <table>`, but ask first.

## Grant changes (measured)

The rehearsal copies grant `anon` and `authenticated` everything on new tables by default, as
Supabase does. Comparing each copy's grants before and after step 4 gives the full list of
changes to objects that already existed. The upgraded schema equals a fresh `setup.sql` project,
so nothing else changes.

| Change | From 131e497 | From 15729a1 | Effect |
|---|---|---|---|
| `GRANT UPDATE (access_note) ON public.profiles TO authenticated` | added | added | People can edit the note they leave for the admins (new column) |
| `REVOKE ALL ON FUNCTION private.<6 trigger functions> FROM PUBLIC`: `guard_item`, `guard_membership`, `guard_profile`, `guard_program`, `handle_new_user`, `touch_updated_at` | added | added | None in practice. A trigger function cannot be called directly, and `private` is not exposed. The first run of the first migration had left these with the default grant; a fresh setup now revokes it too. |
| `public.profiles` for `anon` and `authenticated`: `SELECT, INSERT, REFERENCES, DELETE, TRIGGER, TRUNCATE` becomes `SELECT, REFERENCES, TRIGGER, TRUNCATE` | no change | INSERT and DELETE removed | None in practice. No policy ever allowed inserting or deleting a profile; the sign-up trigger creates them. |

The new objects get their own grants, and step 5 checks them:

- visitors cannot read `study_submissions` (row 11);
- visitors can call `published_studies` (row 12);
- none of the 11 admin functions is callable by visitors (row 13);
- signed-in people can call all 11, each of which checks for an admin inside (row 14).

The rollback does not put the removed grants back. It ends with the current first migration's
grants, which are the stricter ones, and the rehearsal measured exactly the differences in this
table.

## What changes for people

| Who | Before | After step 4 |
|---|---|---|
| Visitor | Programs, public teams, public items | The same (verify rows 16–18), plus studies an admin publishes. Cannot read the study table. |
| Active member or lead | Full access to their programs | Approved automatically; the same access (verify row 6: 0 lose access) |
| Signed up, never an active member (asked to join, asked to lead, proposed a program, or left) | Could ask to join, propose a program, edit items they wrote | Waiting: can sign in, ask to join (the request waits) and send a study (published only once approved). Proposing a program and editing their items need an approved account. Nothing they made is deleted, and their earlier requests and proposals are kept. |
| Someone who signs up later | Could act at once | Starts waiting; an admin approves |
| You | Admin only if `is_admin` was set | Admin: you review accounts, lead requests, studies and proposed programs |

- **Data values:** besides the five new account columns, the only existing values that change are
  `profiles.updated_at`, set to the time of the upgrade for every profile (the sorting touches each
  row once), and your admin flag from step 3. The fingerprint (verify row 19) checks the rest.
- **Rules:** editing or deleting items and graph links, proposing a program, and deleting a file
  now also require an approved account. Reading is unchanged for everyone.

## Files

| File | What it is |
|---|---|
| `1a-preflight.sql` | Step 1, read-only: 28 checks and the numbers step 5 compares with |
| `1c-rls-auto-enable.sql` | Step 1c, read-only: the extra function on the live project, and the event trigger that runs it |
| `1b-accounts-preview.sql` | Step 1, read-only: each account and what the upgrade decides for it (lists email addresses) |
| `3-admin.sql` | Step 3: makes one existing account an atlas admin. Holds a placeholder, never a real address. |
| `4-apply.sql` | Step 4: the three migrations in one transaction, with checks before and after. Generated by `scripts/build_data.py`; do not edit. |
| `5-verify.sql` | Step 5, read-only: 21 checks after the upgrade |
| `rollback.sql` | Undoes step 4, keeping content. Generated; only its one switch is meant to be edited, in a copy. |

`python3 scripts/build_data.py` regenerates `4-apply.sql` and `rollback.sql` from
`supabase/migrations/`, and `scripts/test_atlas.py` (`LiveUpgradeTests`) checks that they hold the
migrations verbatim, in order, without the seed.
