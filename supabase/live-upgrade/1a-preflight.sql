-- Organic Research Atlas, live upgrade, step 1a: what the live project holds now. Read-only.
-- See supabase/live-upgrade/README.md. Run it before the upgrade and keep the output: the
-- verification in step 5 compares against it.
--   psql "$ATLAS_DB" -f supabase/live-upgrade/1a-preflight.sql > preflight.txt
-- or paste it into the SQL editor (one result table) and export the result as CSV.
--
-- Columns: check, value, expect (what a project ready for the upgrade shows), status
--   ok     as expected
--   look   differs from what the upgrade was tested on: read the README before going on
--   info   a number to keep for the comparison after the upgrade
-- Dates print in UTC, so the per-table fingerprint is the same from psql and the SQL editor.
set timezone = 'UTC';
with
policy_names(schema_name, table_name, policy_name) as (values
  ('public', 'profiles', 'profiles: read own, teammates, admin'), ('public', 'profiles', 'profiles: update own'),
  ('public', 'programs', 'programs: read listed'), ('public', 'programs', 'programs: propose'),
  ('public', 'programs', 'programs: leads and admins edit'), ('public', 'programs', 'programs: admins delete'),
  ('public', 'memberships', 'memberships: read'), ('public', 'memberships', 'memberships: ask or add'),
  ('public', 'memberships', 'memberships: update'), ('public', 'memberships', 'memberships: withdraw or remove'),
  ('public', 'invites', 'invites: leads read'), ('public', 'invites', 'invites: leads revoke'), ('public', 'invites', 'invites: leads delete'),
  ('public', 'shared_items', 'items: read'), ('public', 'shared_items', 'items: members share'),
  ('public', 'shared_items', 'items: author or lead edits'), ('public', 'shared_items', 'items: author or lead deletes'),
  ('public', 'item_links', 'links: read with item'), ('public', 'item_links', 'links: author or lead writes'),
  ('public', 'item_links', 'links: author or lead deletes'),
  ('storage', 'objects', 'program files: members read'), ('storage', 'objects', 'program files: members upload'),
  ('storage', 'objects', 'program files: uploader or lead deletes'),
  -- Added by the upgrade; present only if it was run before.
  ('public', 'study_submissions', 'submissions: sender or admin reads'), ('public', 'study_submissions', 'submissions: send'),
  ('public', 'study_submissions', 'submissions: sender or admin edits'),
  ('public', 'study_submissions', 'submissions: sender withdraws, admin deletes')),
function_names(schema_name, function_name) as (values
  ('private', 'is_admin'), ('private', 'is_member'), ('private', 'is_lead'), ('private', 'can_review'),
  ('private', 'program_listed'), ('private', 'shares_program'), ('private', 'touch_updated_at'),
  ('private', 'handle_new_user'), ('private', 'guard_profile'), ('private', 'guard_membership'),
  ('private', 'guard_item'), ('private', 'guard_program'),
  ('public', 'create_invite'), ('public', 'peek_invite'), ('public', 'redeem_invite'), ('public', 'public_team'),
  ('public', 'program_stats'), ('public', 'program_roster'), ('public', 'admin_queue'),
  -- Added by the upgrade.
  ('private', 'is_approved'), ('private', 'user_approved'), ('private', 'guard_submission'),
  ('public', 'admin_accounts'), ('public', 'review_account'), ('public', 'admin_counts'), ('public', 'account_states'),
  ('public', 'published_studies'), ('public', 'admin_submissions'), ('public', 'review_submission'),
  ('public', 'submission_counts')),
live_policies as (
  select schemaname as schema_name, tablename as table_name, policyname as policy_name from pg_policies
  where (schemaname = 'public') or (schemaname = 'storage' and tablename = 'objects' and policyname like 'program files:%')),
live_functions as (
  select n.nspname as schema_name, p.proname as function_name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')),
first_tables as (
  select t from unnest(array['public.profiles', 'public.programs', 'public.memberships', 'public.invites',
                             'public.shared_items', 'public.item_links', 'private.admin_emails', 'public.open_items']) t),
counts as (
  select
    (select count(*) from auth.users) as users,
    (select count(*) from public.profiles) as profiles,
    (select count(*) from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)) as users_without_profile,
    (select count(*) from public.profiles where is_admin) as admins,
    (select count(*) from private.admin_emails) as admin_emails,
    (select count(*) from private.admin_emails a join auth.users u on lower(u.email) = lower(a.email)) as admin_emails_with_account,
    (select count(*) from public.programs) as programs,
    (select string_agg(status || ' ' || n, ' · ' order by status) from (select status::text, count(*) n from public.programs group by 1) s) as programs_by_status,
    (select string_agg(status || ' ' || n, ' · ' order by status) from (select status::text, count(*) n from public.memberships group by 1) s) as memberships_by_status,
    (select count(*) from public.memberships where status = 'requested' and role = 'lead') as lead_requests,
    (select string_agg(status || '/' || visibility || ' ' || n, ' · ' order by status, visibility)
       from (select status::text, visibility::text, count(*) n from public.shared_items group by 1, 2) s) as items_by_status,
    (select count(*) from public.item_links) as links,
    (select count(*) from public.invites) as invites,
    (select count(*) from storage.objects where bucket_id = 'program-files') as files,
    (select count(*) from public.open_items) as open_items,
    (select count(*) from public.public_team()) as public_team_rows,
    (select coalesce(sum(leads), 0) || ' leads · ' || coalesce(sum(members), 0) || ' members · ' || coalesce(sum(public_items), 0) || ' public items'
       from public.program_stats()) as program_stats),
-- What the account-approval backfill will decide for each existing account (see 1b for names).
preview as (
  select count(*) filter (where after = 'approved') as approved, count(*) filter (where after = 'pending') as pending
  from (select case when p.is_admin
                      or exists (select 1 from auth.users u join private.admin_emails a on lower(a.email) = lower(u.email) where u.id = p.id)
                      or exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'active')
                    then 'approved' else 'pending' end as after
        from public.profiles p where to_jsonb(p) ->> 'account_status' is null) x),
fingerprints as (
  -- Per table: rows, then the first 8 characters of an md5 over every row. The upgrade must leave
  -- this exactly as it was: profiles are taken without is_admin, updated_at and the columns the
  -- upgrade adds; files by id and name. Dates are part of it, hence the time zone set above.
  select string_agg(t || ' ' || n || ' ' || h, ' · ' order by k) as value from (
    select k, t, count(s.x) as n, left(md5(coalesce(string_agg(s.x::text, '|' order by s.x::text), '')), 8) as h
    from (values (1, 'profiles'), (2, 'programs'), (3, 'memberships'), (4, 'shared_items'), (5, 'item_links'),
                 (6, 'invites'), (7, 'files')) as b(k, t)
    left join (
      select 1 as k, to_jsonb(r) - array['is_admin', 'updated_at', 'account_status', 'access_note', 'account_reviewed_by',
                                         'account_reviewed_at', 'account_review_note'] as x from public.profiles r
      union all select 2, to_jsonb(r) from public.programs r
      union all select 3, to_jsonb(r) from public.memberships r
      union all select 4, to_jsonb(r) from public.shared_items r
      union all select 5, to_jsonb(r) from public.item_links r
      union all select 6, to_jsonb(r) from public.invites r
      union all select 7, jsonb_build_object('id', o.id, 'name', o.name) from storage.objects o where o.bucket_id = 'program-files'
    ) s using (k)
    group by k, t) f),
signup_trigger as (
  -- The trigger that gives each new account its profile. Step 4 leaves it alone when it is in place;
  -- otherwise it replaces it, which needs owner rights on auth.users (Supabase's auth service owns it).
  select coalesce((select case when t.tgfoid is distinct from to_regprocedure('private.handle_new_user()') then 'calls ' || t.tgfoid::regproc::text
                               when t.tgenabled = 'D' then 'disabled' when t.tgtype <> 5 then 'not after insert, for each row'
                               else 'in place' end
                   from pg_trigger t where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created'), 'missing') as state),
rights as (
  select
    (select count(*) from first_tables f join pg_class c on c.oid = to_regclass(f.t) where not pg_has_role(current_user, c.relowner, 'USAGE'))
    + (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       join function_names e on e.schema_name = n.nspname and e.function_name = p.proname
       where not pg_has_role(current_user, p.proowner, 'USAGE')) as atlas_not_owned,
    pg_has_role(current_user, (select relowner from pg_class where oid = 'storage.objects'::regclass), 'USAGE') as storage_owner,
    position('storage.objects' in coalesce(current_setting('supautils.policy_grants', true), '')) > 0 as storage_grant,
    pg_has_role(current_user, (select relowner from pg_class where oid = 'auth.users'::regclass), 'USAGE') as auth_owner),
rows(n, check_name, value, expect, status) as (
  select 1, 'database', version(), 'PostgreSQL 15, 16 or 17 (pg_dump 17 reads them)',
         case when current_setting('server_version_num')::int between 150000 and 179999 then 'ok' else 'look' end
  union all select 2, 'connected as', current_user, 'postgres', case when current_user = 'postgres' then 'ok' else 'look' end
  union all select 3, 'first-migration tables', (select count(*) from first_tables where to_regclass(t) is not null) || ' of 8',
         '8 of 8', case when (select count(*) from first_tables where to_regclass(t) is not null) = 8 then 'ok' else 'look' end
  union all select 4, 'account approval already applied',
         case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
                           and column_name = 'account_status') then 'yes' else 'no' end, 'no',
         case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
                           and column_name = 'account_status') then 'look' else 'ok' end
  union all select 5, 'study submissions already applied',
         case when to_regclass('public.study_submissions') is null then 'no' else 'yes' end, 'no',
         case when to_regclass('public.study_submissions') is null then 'ok' else 'look' end
  union all select 6, 'version of the first migration',
         case when has_table_privilege('authenticated', 'public.profiles', 'insert')
              then 'older (15729a1): no explicit grants' else 'current (131e497 or later)' end,
         'either; step 4 re-applies the current one', 'info'
  union all select 7, 'atlas policies missing', coalesce((select string_agg(e.table_name || ': ' || e.policy_name, '; ')
         from policy_names e where e.table_name <> 'study_submissions'
           and not exists (select 1 from live_policies l where l.schema_name = e.schema_name and l.table_name = e.table_name and l.policy_name = e.policy_name)), 'none'),
         'none', case when exists (select 1 from policy_names e where e.table_name <> 'study_submissions'
           and not exists (select 1 from live_policies l where l.schema_name = e.schema_name and l.table_name = e.table_name and l.policy_name = e.policy_name)) then 'look' else 'ok' end
  union all select 8, 'policies not from the repository', coalesce((select string_agg(l.schema_name || '.' || l.table_name || ': ' || l.policy_name, '; ')
         from live_policies l where not exists (select 1 from policy_names e where e.schema_name = l.schema_name and e.table_name = l.table_name and e.policy_name = l.policy_name)), 'none'),
         'none (anything listed was added by hand and is left as it is)', case when exists (select 1 from live_policies l
           where not exists (select 1 from policy_names e where e.schema_name = l.schema_name and e.table_name = l.table_name and e.policy_name = l.policy_name)) then 'look' else 'ok' end
  union all select 9, 'functions not from the repository', coalesce((select string_agg(l.schema_name || '.' || l.function_name, ', ')
         from live_functions l where not exists (select 1 from function_names e where e.schema_name = l.schema_name and e.function_name = l.function_name)), 'none'),
         'none', case when exists (select 1 from live_functions l
           where not exists (select 1 from function_names e where e.schema_name = l.schema_name and e.function_name = l.function_name)) then 'look' else 'ok' end
  union all select 10, 'storage bucket program-files', case when exists (select 1 from storage.buckets where id = 'program-files') then 'present' else 'missing' end,
         'present', case when exists (select 1 from storage.buckets where id = 'program-files') then 'ok' else 'look' end
  union all select 11, 'accounts (auth.users / profiles)', c.users || ' / ' || c.profiles, 'equal', case when c.users = c.profiles then 'ok' else 'look' end from counts c
  union all select 12, 'accounts without a profile', c.users_without_profile::text, '0', case when c.users_without_profile = 0 then 'ok' else 'look' end from counts c
  union all select 13, 'atlas admins (profiles.is_admin)', c.admins::text, 'at least 1 before step 4 (step 3 makes you one)', 'info' from counts c
  union all select 14, 'addresses on the admin list / with an account', c.admin_emails || ' / ' || c.admin_emails_with_account, '', 'info' from counts c
  union all select 15, 'after the upgrade: approved / waiting', p.approved || ' / ' || p.pending, 'see 1b for who', 'info' from preview p
  union all select 16, 'programs', c.programs || ' (' || coalesce(c.programs_by_status, '') || ')', '24 listed or more', 'info' from counts c
  union all select 17, 'memberships', coalesce(c.memberships_by_status, 'none'), '', 'info' from counts c
  union all select 18, 'lead requests waiting', c.lead_requests::text, '', 'info' from counts c
  union all select 19, 'shared items', coalesce(c.items_by_status, 'none'), '', 'info' from counts c
  union all select 20, 'graph links / invites / files', c.links || ' / ' || c.invites || ' / ' || c.files, '', 'info' from counts c
  union all select 21, 'public: open_items rows', c.open_items::text, 'the same after the upgrade', 'info' from counts c
  union all select 22, 'public: public_team() rows', c.public_team_rows::text, 'the same after the upgrade', 'info' from counts c
  union all select 23, 'public: program_stats() totals', c.program_stats, 'the same after the upgrade', 'info' from counts c
  union all select 24, 'rows and content per table', (select value from fingerprints),
         'row 19 of 5-verify.sql must equal this, character for character', 'info'
  union all select 25, 'sign-up trigger on auth.users', s.state, 'in place (step 4 then leaves it as it is)',
         case when s.state = 'in place' then 'ok' else 'look' end from signup_trigger s
  union all select 26, 'owner rights step 4 needs',
         'atlas tables and functions owned by another role: ' || r.atlas_not_owned
         || ' · storage.objects policies: ' || case when r.storage_owner then 'owner rights' when r.storage_grant then 'supautils grant' else 'neither seen' end
         || ' · auth.users owner rights: ' || case when r.auth_owner then 'yes' else 'no' end,
         '0 · owner rights or a grant (one file policy is replaced) · needed only if row 25 is not in place',
         case when r.atlas_not_owned = 0 and (r.storage_owner or r.storage_grant) and (r.auth_owner or s.state = 'in place') then 'ok' else 'look' end
         from rights r, signup_trigger s
  union all select 27, 'API role settings (authenticator)', coalesce((select array_to_string(rolconfig, '; ') from pg_roles where rolname = 'authenticator'), 'none'),
         'must not expose the private schema (also check Data API settings)', 'info'
  union all select 28, 'taken at', now()::text, '', 'info')
select check_name as check, value, expect, status from rows order by n;
