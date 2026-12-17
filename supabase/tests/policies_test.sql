-- Checks every access rule in the program-workspaces migration by acting as different
-- people. Runs inside a transaction that is rolled back, so it leaves nothing behind.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/policies_test.sql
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

-- People
insert into private.admin_emails values ('admin@example.org');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.org', '{"display_name":"Ada Admin"}'),
  ('00000000-0000-0000-0000-00000000000b', 'pi@example.org', '{"display_name":"Pat PI","affiliation":"Rodale Institute"}'),
  ('00000000-0000-0000-0000-00000000000c', 'postdoc@example.org', '{"display_name":"Dana Postdoc"}'),
  ('00000000-0000-0000-0000-00000000000d', 'outsider@example.org', null),
  ('00000000-0000-0000-0000-00000000000e', 'other-pi@example.org', '{"display_name":"Quinn PI"}');
insert into public.programs (id, name, status, atlas_project_id) values
  ('rodale-fst', 'Rodale Institute Farming Systems Trial', 'listed', 'rodale-fst'),
  ('dok', 'DOK trial', 'listed', 'dok');

select pg_temp.ok((select count(*) = 5 from public.profiles), 'a profile is made for every new account');
select pg_temp.ok((select is_admin from public.profiles where id = '00000000-0000-0000-0000-00000000000a'), 'an email on the admin list becomes an admin');
select pg_temp.ok((select display_name = 'outsider' from public.profiles where id = '00000000-0000-0000-0000-00000000000d'), 'a missing name falls back to the email''s local part');
-- An atlas admin approves these accounts, as they would on the site
-- (account_approval_test.sql covers accounts that are waiting or were not approved).
update public.profiles set account_status = 'approved' where not is_admin;

-- Anyone
select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.ok((select count(*) = 2 from public.programs), 'anyone reads listed programs');
select pg_temp.fails($$insert into public.programs (id, name) values ('x-trial', 'X trial')$$, 'anyone cannot add a program');
select pg_temp.ok((select count(*) = 0 from public.profiles), 'anyone reads no profiles');
reset role;

-- The PI asks to lead the Rodale trial; only an admin approves the first lead.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
insert into public.memberships (program_id, user_id, role, status, message)
  values ('rodale-fst', '00000000-0000-0000-0000-00000000000b', 'lead', 'active', 'I direct the trial');
select pg_temp.ok((select status = 'requested' from public.memberships where user_id = '00000000-0000-0000-0000-00000000000b'), 'a request to lead is recorded as requested, not active');
select pg_temp.fails($$update public.memberships set status = 'active' where user_id = '00000000-0000-0000-0000-00000000000b'$$, 'a person cannot approve their own request');
select pg_temp.fails($$update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-00000000000b'$$, 'a person cannot make themselves an admin');
select pg_temp.fails($$select public.admin_queue()$$, 'only admins see the admin queue');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.ok((select count(*) = 1 from public.admin_queue() where kind = 'lead-request'), 'the admin sees the lead request');
select pg_temp.affects($$update public.memberships set status = 'active' where user_id = '00000000-0000-0000-0000-00000000000b' and program_id = 'rodale-fst'$$, 1, 'the admin approves the first lead');
select pg_temp.ok((select decided_by = '00000000-0000-0000-0000-00000000000a' from public.memberships where user_id = '00000000-0000-0000-0000-00000000000b'), 'the approval records who decided');

-- A postdoc asks to join; the PI approves.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
insert into public.memberships (program_id, user_id, title) values ('rodale-fst', '00000000-0000-0000-0000-00000000000c', 'Postdoctoral researcher');
select pg_temp.fails($$insert into public.shared_items (program_id, kind, title) values ('rodale-fst', 'update', 'Before approval')$$, 'a person who has only asked cannot share yet');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok((select count(*) = 2 from public.program_roster('rodale-fst')), 'the PI sees the roster');
select pg_temp.ok((select email = 'postdoc@example.org' from public.program_roster('rodale-fst') where user_id = '00000000-0000-0000-0000-00000000000c'), 'the roster shows the email a person signed in with');
select pg_temp.affects($$update public.memberships set status = 'active' where user_id = '00000000-0000-0000-0000-00000000000c'$$, 1, 'the PI approves a member');
select pg_temp.fails($$update public.programs set status = 'proposed' where id = 'rodale-fst'$$, 'a PI cannot unlist a program');
select pg_temp.affects($$update public.programs set url = 'https://rodaleinstitute.org/science/farming-systems-trial/' where id = 'rodale-fst'$$, 1, 'a PI edits the program''s details');
select pg_temp.affects($$update public.programs set url = 'https://example.org/' where id = 'dok'$$, 0, 'a PI cannot edit another program');

-- Sharing
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
insert into public.shared_items (id, program_id, kind, title, visibility, status)
  values ('10000000-0000-0000-0000-000000000001', 'rodale-fst', 'update', 'Soil cores from 2026 are in the freezer', 'program', 'published');
insert into public.shared_items (id, program_id, kind, title, visibility, status, doi, training_consent, author_id)
  values ('10000000-0000-0000-0000-000000000002', 'rodale-fst', 'paper', 'A new paper on the trial', 'public', 'published', '10.1016/j.jafr.2026.102661', true,
          '00000000-0000-0000-0000-00000000000b');
select pg_temp.ok((select status = 'published' from public.shared_items where id = '10000000-0000-0000-0000-000000000001'), 'an internal item from a member publishes at once');
select pg_temp.ok((select status = 'submitted' from public.shared_items where id = '10000000-0000-0000-0000-000000000002'), 'a public item from a member waits for the PI');
select pg_temp.ok((select author_id = '00000000-0000-0000-0000-00000000000c' and author_name = 'Dana Postdoc' from public.shared_items where id = '10000000-0000-0000-0000-000000000002'), 'the author is always the person signed in, with their name as credit');
select pg_temp.fails($$update public.shared_items set status = 'declined' where id = '10000000-0000-0000-0000-000000000002'$$, 'a member cannot decline items');
insert into public.item_links (item_id, node_id, relation, label) values
  ('10000000-0000-0000-0000-000000000002', 'system:rodale-fst/MNR', 'about', 'Organic Manure');
select pg_temp.fails($$insert into public.shared_items (program_id, kind, title, license, visibility) values ('rodale-fst', 'paper', 'Closed', 'all-rights-reserved', 'public')$$, 'a public item must carry an open licence');

select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.ok((select count(*) = 0 from public.shared_items), 'anyone sees nothing before the PI approves');
reset role;
set local role authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-00000000000d');
select pg_temp.ok((select count(*) = 0 from public.shared_items), 'an outsider sees no internal or waiting items');
select pg_temp.ok((select count(*) = 0 from public.memberships where program_id = 'rodale-fst'), 'an outsider sees no memberships');
select pg_temp.fails($$insert into public.shared_items (program_id, kind, title) values ('rodale-fst', 'update', 'Spam')$$, 'an outsider cannot share with a program');
select pg_temp.fails($$insert into public.item_links (item_id, node_id) values ('10000000-0000-0000-0000-000000000002', 'topic:spam')$$, 'an outsider cannot link someone else''s item');
select pg_temp.affects($$delete from public.shared_items where id = '10000000-0000-0000-0000-000000000002'$$, 0, 'an outsider cannot delete items');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok((select count(*) = 2 from public.shared_items), 'the PI sees internal and waiting items');
select pg_temp.affects($$update public.shared_items set status = 'published', review_note = 'Thanks' where id = '10000000-0000-0000-0000-000000000002'$$, 1, 'the PI publishes a public item');
select pg_temp.ok((select reviewed_by = '00000000-0000-0000-0000-00000000000b' and published_at is not null from public.shared_items where id = '10000000-0000-0000-0000-000000000002'), 'publishing records the reviewer and the date');

select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.ok((select count(*) = 1 from public.shared_items), 'anyone sees the approved public item, and only that one');
select pg_temp.ok((select count(*) = 1 from public.item_links), 'anyone sees the approved item''s graph links');
select pg_temp.ok((select count(*) = 1 and bool_and(training_consent) from public.open_items), 'the open export lists it with its consent flag');
select pg_temp.ok((select count(*) = 2 from public.public_team('rodale-fst')), 'the public team lists the PI and the postdoc');
select pg_temp.fails($$select public.create_invite('rodale-fst')$$, 'anyone cannot make invites');
reset role;
set local role authenticated;

-- A member edits a published public item: it goes back to the PI.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
select pg_temp.affects($$update public.shared_items set title = 'A new paper on the trial (corrected)' where id = '10000000-0000-0000-0000-000000000002'$$, 1, 'the author edits their item');
select pg_temp.ok((select status = 'submitted' from public.shared_items where id = '10000000-0000-0000-0000-000000000002'), 'an edited public item goes back for review');
select pg_temp.fails($$select * from public.program_roster('rodale-fst')$$, 'a member cannot see the roster with emails');
select pg_temp.fails($$select public.create_invite('rodale-fst')$$, 'a member cannot make invites');
select pg_temp.ok((select count(*) = 2 from public.profiles), 'a member sees their teammates'' profiles, not everyone''s');

-- Invites
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
create temp table invite_token as select public.create_invite('rodale-fst', 'member', 'Field technician', 'For Sam', 1, 7) as token;
select pg_temp.ok((select length(token) = 64 from invite_token), 'the PI makes a one-use invite link');
select pg_temp.ok((select count(*) = 1 from public.invites where token_hash is not null), 'only the hash of the token is stored');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000d');
select pg_temp.ok((select valid and program_id = 'rodale-fst' from public.peek_invite((select token from invite_token))), 'the invite says what it is for before it is accepted');
select pg_temp.ok((select role = 'member' from public.redeem_invite((select token from invite_token))), 'the outsider accepts the invite');
select pg_temp.ok((select status = 'active' and title = 'Field technician' from public.memberships where user_id = '00000000-0000-0000-0000-00000000000d'), 'accepting makes them an active member with the invite''s title');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000e');
select pg_temp.fails($$select public.redeem_invite((select token from invite_token))$$, 'a one-use invite cannot be used twice');
select pg_temp.fails($$select public.redeem_invite('not-a-token')$$, 'a made-up token is refused');

-- Another PI cannot approve leads of a program they do not lead.
insert into public.memberships (program_id, user_id, role) values ('dok', '00000000-0000-0000-0000-00000000000e', 'lead');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.affects($$update public.memberships set status = 'active' where program_id = 'dok'$$, 0, 'a PI cannot approve people in another program');

-- Proposing a new program
select pg_temp.act_as('00000000-0000-0000-0000-00000000000e');
insert into public.programs (id, name, status, atlas_project_id) values ('new-trial', 'A new long-term trial', 'listed', 'dok');
select pg_temp.ok((select status = 'proposed' and atlas_project_id is null from public.programs where id = 'new-trial'), 'a proposed program waits for an admin and cannot claim an atlas study');
select pg_temp.ok((select count(*) = 1 from public.programs where id = 'new-trial'), 'the proposer sees their proposal');
select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.ok((select count(*) = 0 from public.programs where id = 'new-trial'), 'anyone does not see it yet');
reset role;

-- Storage: files are read by members, and by anyone once attached to a public item.
select set_config('request.jwt.claims', '', true);
insert into storage.objects (bucket_id, name, owner_id) values
  ('program-files', 'rodale-fst/10000000-0000-0000-0000-000000000001/cores.csv', '00000000-0000-0000-0000-00000000000c'),
  ('program-files', 'rodale-fst/10000000-0000-0000-0000-000000000002/paper.pdf', '00000000-0000-0000-0000-00000000000c');
update public.shared_items set attachments = '[{"path":"rodale-fst/10000000-0000-0000-0000-000000000002/paper.pdf","name":"paper.pdf"}]',
  status = 'published' where id = '10000000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.ok((select count(*) = 1 from storage.objects), 'anyone reads only the file attached to a public item');
reset role;
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
select pg_temp.ok((select count(*) = 2 from storage.objects), 'a member reads the program''s files');
select pg_temp.fails($$insert into storage.objects (bucket_id, name) values ('program-files', 'dok/x/file.pdf')$$, 'a member cannot upload to another program');
reset role;

\o
\echo 'All policy checks passed.'
rollback;
