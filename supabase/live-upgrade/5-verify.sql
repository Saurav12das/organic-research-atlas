-- Organic Research Atlas, live upgrade, step 5: check the upgraded project. Read-only.
-- See supabase/live-upgrade/README.md. Every row should say ok; rows marked compare must equal
-- the same row of the preflight output (1a-preflight.sql) taken before the upgrade.
--   psql "$ATLAS_DB" -f supabase/live-upgrade/5-verify.sql > verify.txt
-- or paste it into the SQL editor (one result table).
-- Dates print in UTC, so the per-table fingerprint is the same from psql and the SQL editor.
set timezone = 'UTC';
with
expected_functions(signature) as (values
  ('private.is_admin()'), ('private.is_member(text)'), ('private.is_lead(text)'), ('private.can_review(text)'),
  ('private.program_listed(text)'), ('private.shares_program(uuid)'), ('private.is_approved()'), ('private.user_approved(uuid)'),
  ('private.handle_new_user()'), ('private.guard_profile()'), ('private.guard_membership()'), ('private.guard_item()'),
  ('private.guard_program()'), ('private.guard_submission()'), ('private.touch_updated_at()'),
  ('public.create_invite(text,public.program_role,text,text,integer,integer)'), ('public.peek_invite(text)'),
  ('public.redeem_invite(text)'), ('public.public_team(text)'), ('public.program_stats()'), ('public.program_roster(text)'),
  ('public.admin_queue()'), ('public.admin_accounts(public.account_status)'),
  ('public.review_account(uuid,public.account_status,text)'), ('public.admin_counts()'), ('public.account_states(uuid[])'),
  ('public.published_studies(text)'), ('public.admin_submissions(public.submission_status)'),
  ('public.review_submission(uuid,public.submission_status,text)'), ('public.submission_counts()')),
-- Functions a visitor (anon) must not be able to call.
admin_only(signature) as (values
  ('public.admin_accounts(public.account_status)'), ('public.review_account(uuid,public.account_status,text)'),
  ('public.admin_counts()'), ('public.account_states(uuid[])'), ('public.admin_submissions(public.submission_status)'),
  ('public.review_submission(uuid,public.submission_status,text)'), ('public.submission_counts()'), ('public.admin_queue()'),
  ('public.program_roster(text)'), ('public.create_invite(text,public.program_role,text,text,integer,integer)'),
  ('public.redeem_invite(text)')),
missing_functions as (select signature from expected_functions where to_regprocedure(signature) is null),
public_tables as (
  select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'),
definers as (
  select n.nspname || '.' || p.proname as name, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef),
accounts as (
  select count(*) filter (where account_status is null) as no_status,
         count(*) filter (where account_status = 'approved') as approved,
         count(*) filter (where account_status = 'pending') as pending,
         count(*) filter (where account_status = 'rejected') as rejected,
         count(*) filter (where is_admin and account_status = 'approved') as admins
  from public.profiles),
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
rows(n, check_name, value, expect, status) as (
  select 1, 'account approval columns', (select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'profiles' and column_name in ('account_status', 'access_note', 'account_reviewed_by', 'account_reviewed_at', 'account_review_note')) || ' of 5',
         '5 of 5', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
         and column_name in ('account_status', 'access_note', 'account_reviewed_by', 'account_reviewed_at', 'account_review_note')) = 5 then 'ok' else 'FAIL' end
  union all select 2, 'new accounts start waiting', (select column_default from information_schema.columns where table_schema = 'public'
         and table_name = 'profiles' and column_name = 'account_status'), '''pending''::account_status',
         case when (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
         and column_name = 'account_status') like '''pending''%' then 'ok' else 'FAIL' end
  union all select 3, 'accounts without a status', a.no_status::text, '0', case when a.no_status = 0 then 'ok' else 'FAIL' end from accounts a
  union all select 4, 'accounts: approved / waiting / not approved', a.approved || ' / ' || a.pending || ' / ' || a.rejected,
         'row 15 of the preflight, except that you count as approved if that row counted you as waiting before step 3', 'compare' from accounts a
  union all select 5, 'approved atlas admins', a.admins::text, 'at least 1', case when a.admins > 0 then 'ok' else 'FAIL' end from accounts a
  union all select 6, 'active members whose account is not approved',
         (select count(*) from public.memberships m join public.profiles p on p.id = m.user_id
          where m.status = 'active' and not (p.is_admin or p.account_status = 'approved'))::text,
         '0 right after the upgrade (nobody loses access)', case when (select count(*) from public.memberships m join public.profiles p on p.id = m.user_id
          where m.status = 'active' and not (p.is_admin or p.account_status = 'approved')) = 0 then 'ok' else 'FAIL' end
  union all select 7, 'atlas functions missing', coalesce((select string_agg(signature, ', ') from missing_functions), 'none'), 'none',
         case when exists (select 1 from missing_functions) then 'FAIL' else 'ok' end
  union all select 8, 'public tables without row-level security', coalesce((select string_agg(relname, ', ') from public_tables where not relrowsecurity), 'none'),
         'none', case when exists (select 1 from public_tables where not relrowsecurity) then 'FAIL' else 'ok' end
  union all select 9, 'atlas policies (public / program files)',
         (select count(*) from pg_policies where schemaname = 'public') || ' / ' ||
         (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'program files:%'),
         '24 / 3 (more in public if the preflight listed policies added by hand)',
         case when (select count(*) from pg_policies where schemaname = 'public') >= 24
               and (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'program files:%') = 3 then 'ok' else 'FAIL' end
  union all select 10, 'security-definer functions without a fixed search_path',
         coalesce((select string_agg(name, ', ') from definers where not coalesce(proconfig::text, '') like '%search_path%'), 'none'), 'none',
         case when exists (select 1 from definers where not coalesce(proconfig::text, '') like '%search_path%') then 'FAIL' else 'ok' end
  union all select 11, 'visitor can read the study table', has_table_privilege('anon', 'public.study_submissions', 'select')::text, 'false',
         case when has_table_privilege('anon', 'public.study_submissions', 'select') then 'FAIL' else 'ok' end
  union all select 12, 'visitor can list published studies', has_function_privilege('anon', 'public.published_studies(text)', 'execute')::text, 'true',
         case when has_function_privilege('anon', 'public.published_studies(text)', 'execute') then 'ok' else 'FAIL' end
  union all select 13, 'admin functions a visitor can call',
         coalesce((select string_agg(signature, ', ') from admin_only where has_function_privilege('anon', signature, 'execute')), 'none'), 'none',
         case when exists (select 1 from admin_only where has_function_privilege('anon', signature, 'execute')) then 'FAIL' else 'ok' end
  union all select 14, 'signed-in people can call the admin functions (each checks for an admin inside)',
         (select count(*) from admin_only where has_function_privilege('authenticated', signature, 'execute')) || ' of ' || (select count(*) from admin_only),
         '11 of 11', case when (select count(*) from admin_only where has_function_privilege('authenticated', signature, 'execute')) = 11 then 'ok' else 'FAIL' end
  union all select 15, 'studies sent / published', (select count(*) from public.study_submissions) || ' / ' || (select count(*) from public.published_studies()),
         '0 / 0 right after the upgrade', 'info'
  union all select 16, 'public: open_items rows', (select count(*) from public.open_items)::text, 'row 21 of the preflight', 'compare'
  union all select 17, 'public: public_team() rows', (select count(*) from public.public_team())::text, 'row 22 of the preflight', 'compare'
  union all select 18, 'public: program_stats() totals',
         (select coalesce(sum(leads), 0) || ' leads · ' || coalesce(sum(members), 0) || ' members · ' || coalesce(sum(public_items), 0) || ' public items' from public.program_stats()),
         'row 23 of the preflight', 'compare'
  union all select 19, 'rows and content per table', (select value from fingerprints),
         'row 24 of the preflight, character for character (the upgrade adds, removes and changes no rows)', 'compare'
  union all select 20, 'sign-up trigger on auth.users', s.state, 'in place (new accounts get a profile, waiting for review)',
         case when s.state = 'in place' then 'ok' else 'FAIL' end from signup_trigger s
  union all select 21, 'taken at', now()::text, '', 'info')
select check_name as check, value, expect, status from rows order by n;
