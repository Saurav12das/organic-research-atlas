-- How accounts that existed before account approval are handled. Run on a database that has
-- the first migration only (20261217000000_program_workspaces.sql); this file applies the
-- account-approval migration itself, twice, and is rolled back at the end.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/account_backfill_test.sql
\set QUIET on
\o /dev/null
begin;

create function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL - %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'account_status') then
    raise exception 'Run this on a database without the account-approval migration';
  end if;
end $$;

-- Accounts as they might be on the live site before the change.
insert into private.admin_emails values ('admin@example.org');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b0', 'admin@example.org', '{"display_name":"Ada Admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'lead@example.org', null),
  ('00000000-0000-0000-0000-0000000000b2', 'member@example.org', null),
  ('00000000-0000-0000-0000-0000000000b3', 'asked@example.org', null),
  ('00000000-0000-0000-0000-0000000000b4', 'left@example.org', null),
  ('00000000-0000-0000-0000-0000000000b5', 'signed-up-only@example.org', null),
  ('00000000-0000-0000-0000-0000000000b6', 'admin-later@example.org', null);
insert into public.programs (id, name, status) values ('rodale-fst', 'Rodale Institute Farming Systems Trial', 'listed');
insert into public.memberships (program_id, user_id, role, status) values
  ('rodale-fst', '00000000-0000-0000-0000-0000000000b1', 'lead', 'active'),
  ('rodale-fst', '00000000-0000-0000-0000-0000000000b2', 'member', 'active'),
  ('rodale-fst', '00000000-0000-0000-0000-0000000000b3', 'lead', 'requested'),
  ('rodale-fst', '00000000-0000-0000-0000-0000000000b4', 'member', 'left');
-- Made an admin by hand in the SQL editor, without the admin list.
update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000000b6';

\ir ../migrations/20261218000000_account_approval.sql

select pg_temp.ok((select account_status = 'approved' and account_review_note like '%atlas admin%' from public.profiles where id = '00000000-0000-0000-0000-0000000000b0'), 'an admin on the list is approved');
select pg_temp.ok((select account_status = 'approved' from public.profiles where id = '00000000-0000-0000-0000-0000000000b6'), 'an admin made by hand is approved');
select pg_temp.ok((select account_status = 'approved' and account_review_note like '%active program member%' from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'), 'an active lead is approved, with the reason recorded');
select pg_temp.ok((select account_status = 'approved' from public.profiles where id = '00000000-0000-0000-0000-0000000000b2'), 'an active member is approved');
select pg_temp.ok((select account_status = 'pending' from public.profiles where id = '00000000-0000-0000-0000-0000000000b3'), 'someone whose lead request still waits is pending');
select pg_temp.ok((select status = 'requested' and role = 'lead' from public.memberships where user_id = '00000000-0000-0000-0000-0000000000b3'), 'and their request is kept');
select pg_temp.ok((select account_status = 'pending' from public.profiles where id = '00000000-0000-0000-0000-0000000000b4'), 'someone who left their only program is pending');
select pg_temp.ok((select account_status = 'pending' and account_reviewed_at is null from public.profiles where id = '00000000-0000-0000-0000-0000000000b5'), 'someone who only signed up is pending');

-- Running the migration again changes nothing an admin has decided since.
update public.profiles set account_status = 'rejected' where id = '00000000-0000-0000-0000-0000000000b5';
update public.profiles set account_status = 'approved' where id = '00000000-0000-0000-0000-0000000000b3';
\ir ../migrations/20261218000000_account_approval.sql
select pg_temp.ok((select account_status = 'rejected' from public.profiles where id = '00000000-0000-0000-0000-0000000000b5'), 're-running the migration keeps a rejection');
select pg_temp.ok((select account_status = 'approved' from public.profiles where id = '00000000-0000-0000-0000-0000000000b3'), 'and an approval');
select pg_temp.ok((select count(*) = 7 from public.profiles), 'and adds or removes no accounts');

\o
\echo 'All account backfill checks passed.'
rollback;
