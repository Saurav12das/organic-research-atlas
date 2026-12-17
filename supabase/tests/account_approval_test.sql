-- Checks the account-approval rules (20261218000000_account_approval.sql) by acting as an
-- admin, a lead, and accounts that are waiting, approved and not approved. Runs inside a
-- transaction that is rolled back, so it leaves nothing behind.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/account_approval_test.sql
-- Each passing check prints "ok - ..."; the first failure stops the run.
\set QUIET on
\o /dev/null
begin;

create function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL - %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

create function pg_temp.fails(stmt text, msg text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok - % (refused: %)', msg, sqlerrm;
    return;
  end;
  raise exception 'FAIL - % (it was allowed)', msg;
end $$;

create function pg_temp.affects(stmt text, expected int, msg text) returns void language plpgsql as $$
declare n int;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n <> expected then raise exception 'FAIL - % (% rows, expected %)', msg, n, expected; end if;
  raise notice 'ok - %', msg;
end $$;

create function pg_temp.act_as(who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- People: an admin, a second admin, a lead, and three new accounts.
insert into private.admin_emails values ('admin@example.org'), ('admin2@example.org');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.org', '{"display_name":"Ada Admin"}'),
  ('00000000-0000-0000-0000-0000000000a0', 'admin2@example.org', '{"display_name":"Second Admin"}'),
  ('00000000-0000-0000-0000-0000000000a1', 'lead@example.org', '{"display_name":"Lee Lead"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'pending@example.org', '{"display_name":"Pat Pending","access_note":"I run the soil lab for the trial"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'requester@example.org', '{"display_name":"Quinn Requester"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'rejected@example.org', '{"display_name":"Rory Rejected"}');
insert into public.programs (id, name, status) values
  ('rodale-fst', 'Rodale Institute Farming Systems Trial', 'listed'),
  ('dok', 'DOK trial', 'listed');

select pg_temp.ok((select account_status = 'approved' from public.profiles where id = '00000000-0000-0000-0000-00000000000a'), 'an address on the admin list is approved at sign-up');
select pg_temp.ok((select count(*) = 4 from public.profiles where account_status = 'pending'), 'every other new account starts pending');
select pg_temp.ok((select access_note = 'I run the soil lab for the trial' from public.profiles where id = '00000000-0000-0000-0000-0000000000a2'), 'the sign-up note for the admin is kept');

-- The lead was approved earlier and leads the trial; the trial has a public and a team item.
update public.profiles set account_status = 'approved' where id = '00000000-0000-0000-0000-0000000000a1';
insert into public.memberships (program_id, user_id, role, status) values ('rodale-fst', '00000000-0000-0000-0000-0000000000a1', 'lead', 'active');
insert into public.shared_items (id, program_id, kind, title, visibility, status, author_id, author_name) values
  ('20000000-0000-0000-0000-000000000001', 'rodale-fst', 'paper', 'Public paper', 'public', 'published', '00000000-0000-0000-0000-0000000000a1', 'Lee Lead'),
  ('20000000-0000-0000-0000-000000000002', 'rodale-fst', 'update', 'Team note', 'program', 'published', '00000000-0000-0000-0000-0000000000a1', 'Lee Lead');
insert into storage.objects (bucket_id, name, owner_id) values
  ('program-files', 'rodale-fst/20000000-0000-0000-0000-000000000002/notes.csv', '00000000-0000-0000-0000-0000000000a1');

-- A pending account reads what a visitor reads, and no more.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select pg_temp.ok((select count(*) = 2 from public.programs), 'a pending account reads listed programs');
select pg_temp.ok((select count(*) = 1 and bool_and(visibility = 'public') from public.shared_items), 'a pending account reads public items, not team items');
select pg_temp.ok((select count(*) = 1 from public.public_team('rodale-fst')), 'a pending account reads the public team');
select pg_temp.affects($$update public.profiles set access_note = 'Soil lab manager; I work with Lee' where id = '00000000-0000-0000-0000-0000000000a2'$$, 1, 'a pending account edits its note for the admin');
select pg_temp.fails($$update public.profiles set account_status = 'approved' where id = '00000000-0000-0000-0000-0000000000a2'$$, 'a pending account cannot approve itself');
select pg_temp.fails($$update public.profiles set account_review_note = 'fine' where id = '00000000-0000-0000-0000-0000000000a2'$$, 'a pending account cannot write its own review');
select pg_temp.fails($$insert into public.shared_items (program_id, kind, title) values ('rodale-fst', 'update', 'Hello')$$, 'a pending account cannot share');
select pg_temp.fails($$insert into public.programs (id, name) values ('p-trial', 'P trial')$$, 'a pending account cannot propose a program');
select pg_temp.fails($$select * from public.admin_accounts()$$, 'only admins list accounts');
select pg_temp.fails($$select public.review_account('00000000-0000-0000-0000-0000000000a2', 'approved')$$, 'only admins review accounts');
select pg_temp.fails($$select * from public.admin_counts()$$, 'only admins see the counts');
insert into public.memberships (program_id, user_id, message) values ('dok', '00000000-0000-0000-0000-0000000000a2', 'Visiting scientist');
select pg_temp.ok((select status = 'requested' from public.memberships where program_id = 'dok' and user_id = '00000000-0000-0000-0000-0000000000a2'), 'a pending account may ask to join; the request waits');

-- An invite joins a pending account, but the membership does nothing until the account is approved.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
create temp table invite_token as select public.create_invite('rodale-fst', 'member', 'Lab manager', null, 2, 7) as token;
grant select on invite_token to authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select pg_temp.ok((select role = 'member' from public.redeem_invite((select token from invite_token))), 'a pending account accepts an invite');
select pg_temp.ok((select count(*) = 1 from public.shared_items), 'its membership does not open team items yet');
select pg_temp.ok((select count(*) = 0 from storage.objects), 'nor team files');
select pg_temp.fails($$insert into public.shared_items (program_id, kind, title) values ('rodale-fst', 'update', 'Hello')$$, 'nor sharing');
select pg_temp.fails($$insert into storage.objects (bucket_id, name, owner_id) values ('program-files', 'rodale-fst/x/a.pdf', '00000000-0000-0000-0000-0000000000a2')$$, 'nor uploads');
select pg_temp.ok((select count(*) = 1 from public.profiles), 'nor teammates'' profiles');

-- A lead cannot let a pending account in, and sees the status of people in their program only.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
insert into public.memberships (program_id, user_id, message) values ('rodale-fst', '00000000-0000-0000-0000-0000000000a3', 'Graduate student');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.fails($$update public.memberships set status = 'active' where user_id = '00000000-0000-0000-0000-0000000000a3'$$, 'a lead cannot approve the request of a pending account');
select pg_temp.fails($$insert into public.memberships (program_id, user_id, status) values ('rodale-fst', '00000000-0000-0000-0000-0000000000a4', 'active')$$, 'nor add a pending account');
select pg_temp.ok((select count(*) = 2 and bool_and(account_status = 'pending') from public.account_states(array['00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a4']::uuid[])), 'a lead sees the account status of people in their program only');

-- The admin reviews accounts, apart from program requests.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.ok((select pending_accounts = 3 and lead_requests = 0 from public.admin_counts()), 'the admin sees how many accounts wait');
select pg_temp.ok((select count(*) = 3 from public.admin_accounts('pending')), 'the admin lists waiting accounts');
select pg_temp.ok((select email = 'pending@example.org' and access_note like 'Soil lab manager%' and jsonb_array_length(programs) = 2
                   from public.admin_accounts('pending') where user_id = '00000000-0000-0000-0000-0000000000a2'),
                  'each with its email, note and every program it asked to join or joined');
select pg_temp.ok((select count(*) = 6 from public.admin_accounts(null)), 'and all accounts');
select pg_temp.fails($$select public.review_account('00000000-0000-0000-0000-00000000000a', 'rejected')$$, 'an admin cannot review their own account');
select pg_temp.fails($$select public.review_account('00000000-0000-0000-0000-0000000000a0', 'rejected')$$, 'nor another admin');
select public.review_account('00000000-0000-0000-0000-0000000000a3', 'approved', 'Known to the FST team');
select pg_temp.ok((select account_status = 'approved' and account_reviewed_by = '00000000-0000-0000-0000-00000000000a' and account_review_note = 'Known to the FST team'
                   from public.profiles where id = '00000000-0000-0000-0000-0000000000a3'), 'approving records who, when and why');

-- Once approved, the lead decides the program request as before.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.affects($$update public.memberships set status = 'active' where user_id = '00000000-0000-0000-0000-0000000000a3'$$, 1, 'the lead approves the request of an approved account');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
select pg_temp.ok((select count(*) = 2 from public.shared_items), 'the new member reads team items');

-- Approving the account that accepted an invite turns its membership on.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_account('00000000-0000-0000-0000-0000000000a2', 'approved', null);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select pg_temp.ok((select count(*) = 2 from public.shared_items), 'after approval the invited member reads team items');
insert into public.shared_items (id, program_id, kind, title, visibility, status) values
  ('20000000-0000-0000-0000-000000000003', 'rodale-fst', 'finding', 'Pat''s public finding', 'public', 'published');
select pg_temp.ok((select status = 'submitted' from public.shared_items where id = '20000000-0000-0000-0000-000000000003'), 'the approved member shares a public finding; it waits for the lead');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.affects($$update public.shared_items set status = 'published' where id = '20000000-0000-0000-0000-000000000003'$$, 1, 'the lead publishes it');

-- Rejecting an account takes away its rights, not the public record.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_account('00000000-0000-0000-0000-0000000000a2', 'rejected', 'Not part of a program');
select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.ok((select count(*) = 2 from public.shared_items), 'items a rejected account published stay public');
select pg_temp.ok((select count(*) = 0 from public.public_team('rodale-fst') where user_id = '00000000-0000-0000-0000-0000000000a2'), 'a rejected account leaves the public team list');
select pg_temp.ok((select members = 2 and leads = 1 and public_items = 2 from public.program_stats() where program_id = 'rodale-fst'), 'and the program''s counts');
reset role;
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select pg_temp.ok((select count(*) = 0 from public.shared_items where id = '20000000-0000-0000-0000-000000000002'), 'a rejected account reads no team items');
select pg_temp.affects($$update public.shared_items set title = 'Changed' where id = '20000000-0000-0000-0000-000000000003'$$, 0, 'nor edits what it wrote');
select pg_temp.affects($$delete from public.shared_items where id = '20000000-0000-0000-0000-000000000003'$$, 0, 'nor deletes it');
select pg_temp.affects($$update public.memberships set status = 'left' where program_id = 'dok'$$, 1, 'it can always leave a program');
select pg_temp.fails($$update public.memberships set status = 'requested' where program_id = 'dok'$$, 'it cannot ask again');
select pg_temp.fails($$select public.redeem_invite((select token from invite_token))$$, 'nor accept an invite');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_account('00000000-0000-0000-0000-0000000000a4', 'rejected', null);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a4');
select pg_temp.fails($$insert into public.memberships (program_id, user_id) values ('dok', '00000000-0000-0000-0000-0000000000a4')$$, 'a rejected account cannot ask to join');

-- An admin can put an account back to waiting; admin rights always come with approval.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_account('00000000-0000-0000-0000-0000000000a4', 'pending', null);
select pg_temp.ok((select account_status = 'pending' and account_reviewed_by is null from public.profiles where id = '00000000-0000-0000-0000-0000000000a4'), 'an account can go back to waiting');
reset role;
select set_config('request.jwt.claims', '', true);
update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000000a4';
select pg_temp.ok((select account_status = 'approved' from public.profiles where id = '00000000-0000-0000-0000-0000000000a4'), 'making someone an admin in the SQL editor approves them');

\o
\echo 'All account approval checks passed.'
rollback;
