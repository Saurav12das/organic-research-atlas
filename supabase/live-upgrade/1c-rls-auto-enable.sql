-- Organic Research Atlas, live upgrade, step 1c: the extra function public.rls_auto_enable, which
-- preflight row 9 lists because it is not part of the atlas. Read-only. See README.md, "The extra
-- function rls_auto_enable". Keep the output with the preflight: the backup (step 2) holds the
-- function but not the event trigger that runs it.
--   psql "$ATLAS_DB" -X -f supabase/live-upgrade/1c-rls-auto-enable.sql > ~/atlas-upgrade/1c-rls-auto-enable.txt
-- or paste it into the SQL editor (one result table).
--
-- Columns: check, value, expect, status (ok / look / info, as in the preflight)
with
f as (
  select p.oid, p.oid::regprocedure::text as signature, pg_get_userbyid(p.proowner) as owner, p.prosecdef,
         coalesce(array_to_string(p.proconfig, ', '), '') as settings, p.prorettype::regtype::text as returns,
         l.lanname as language, coalesce(p.proacl::text, '(default)') as acl, left(md5(p.prosrc), 12) as body_md5,
         p.prosrc as body
  from pg_proc p join pg_language l on l.oid = p.prolang
  where p.pronamespace = 'public'::regnamespace and p.proname = 'rls_auto_enable'),
body as (
  select f.body ~* 'enable\s+row\s+level\s+security' as enables,
         f.body ~* 'force\s+row\s+level\s+security' as forces,
         f.body ~* '\mexception\M' as catches,
         f.body ~* 'raise\s+exception' as raises,
         f.body ~* 'pg_event_trigger_ddl_commands' as reads_commands,
         coalesce((select string_agg(distinct lower(m[1]), ', ')
                   from regexp_matches(f.body, '\m(grant|revoke|drop|truncate|delete|update|insert|notify|disable|owner)\M', 'gi') as m), 'none') as other_words
  from f),
t as (
  select e.oid, e.evtname, e.evtevent, pg_get_userbyid(e.evtowner) as owner, e.evtenabled,
         coalesce(array_to_string(e.evttags, ', '), 'every command') as tags
  from pg_event_trigger e where e.evtfoid in (select oid from f)),
rows(n, check_name, value, expect, status) as (
  select 1, 'function', coalesce((select signature || ' returns ' || returns || ', ' || language || ', body md5 ' || body_md5 from f), 'not found'),
         'returns event_trigger (only an event trigger can run it); the md5 is the same when you run this again just before step 4',
         coalesce((select case when returns = 'event_trigger' then 'ok' else 'look' end from f), 'info')
  union all select 2, 'owner', coalesce((select owner from f), ''), 'postgres: made in this project; supabase_admin: made by Supabase', 'info'
  union all select 3, 'security', coalesce((select case when prosecdef then 'definer' else 'invoker' end
           || case when settings <> '' then ' · ' || settings else ' · no fixed settings' end from f), ''),
         'invoker, or definer with a search_path; a definer without one appears as FAIL in 5-verify row 10',
         coalesce((select case when prosecdef and settings not like '%search_path%' then 'look' else 'ok' end from f), 'info')
  union all select 4, 'what the body does',
         coalesce((select 'enables RLS: ' || case when enables then 'yes' else 'no' end || ' · forces RLS: ' || case when forces then 'YES' else 'no' end
           || ' · catches errors: ' || case when catches then 'yes' else 'no' end || ' · raises: ' || case when raises then 'yes' else 'no' end
           || ' · other statements named: ' || other_words from body), ''),
         'enables yes, forces no, catches yes, raises no, other statements none',
         coalesce((select case when enables and not forces and catches and not raises and other_words = 'none' then 'ok' else 'look' end from body), 'info')
  union all select 5, 'event triggers that run it',
         coalesce((select string_agg(evtname || ' on ' || evtevent || ', ' || case evtenabled when 'O' then 'enabled' when 'D' then 'disabled'
                   when 'R' then 'replica only' when 'A' then 'always' else evtenabled::text end || ', owner ' || owner || ', for ' || tags, '; ') from t), 'none'),
         'on ddl_command_end and enabled (it then runs once in step 4, for the one new table); none: it never runs',
         case when not exists (select 1 from t) then 'info'
              when exists (select 1 from t where evtevent <> 'ddl_command_end') then 'look'
              else 'ok' end
  union all select 6, 'already there when the atlas tables were made?',
         coalesce((select case when max(x.oid) < 'public.profiles'::regclass::oid then 'yes' else 'no' end
                   || ' (function ' || (select oid from f) || coalesce(', event trigger ' || (select min(oid) from t), '')
                   || ', public.profiles ' || 'public.profiles'::regclass::oid || ')'
                   from (select oid from f union all select oid from t) x), 'not found'),
         'yes: the first migration already ran under it. Object ids grow over time, so this is a strong hint, not a record.', 'info'
  union all select 7, 'public tables without row-level security',
         coalesce((select string_agg(c.relname, ', ' order by c.relname) from pg_class c
                   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity), 'none'),
         'none', case when exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace
                   and c.relkind in ('r', 'p') and not c.relrowsecurity) then 'look' else 'ok' end
  union all select 8, 'public tables with forced row-level security',
         coalesce((select string_agg(c.relname, ', ' order by c.relname) from pg_class c
                   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relforcerowsecurity), 'none')
         || ' · ' || current_user || ' bypasses RLS: ' || (select case when rolsuper or rolbypassrls then 'yes' else 'no' end
                   from pg_roles where rolname = current_user),
         'none. Forced RLS would hide rows from the atlas functions that read as the owner, unless that role bypasses RLS.',
         case when exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace
                   and c.relkind in ('r', 'p') and c.relforcerowsecurity) then 'look' else 'ok' end
  union all select 9, 'who may execute it', coalesce((select 'anon ' || has_function_privilege('anon', oid, 'execute')
           || ' · authenticated ' || has_function_privilege('authenticated', oid, 'execute') || ' · ' || acl from f), ''),
         'either: an event_trigger function cannot be called directly, nor through the API', 'info'
  union all select 10, 'all event triggers in the database',
         coalesce((select string_agg(evtname || ' -> ' || evtfoid::regproc::text || ' on ' || evtevent
                   || case when evtenabled = 'D' then ' (disabled)' else '' end, '; ' order by evtname) from pg_event_trigger), 'none'),
         'Supabase adds its own (they ran through the first migration too)', 'info')
select check_name as check, value, expect, status from rows order by n;
