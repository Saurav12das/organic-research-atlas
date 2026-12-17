-- Checks the study-submission rules (20261219000000_study_submissions.sql) by acting as a
-- visitor, an admin, and accounts that are waiting, approved and not approved. Runs inside a
-- transaction that is rolled back, so it leaves nothing behind.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/study_submissions_test.sql
-- Each passing check prints "ok - ..."; the first failure stops the run.
\set QUIET on
\o /dev/null
begin;

create function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL - %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Refused, and for the stated reason (so an unrelated error cannot pass as a refusal).
create function pg_temp.refused(stmt text, reason text, msg text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm !~* reason then
      raise exception 'FAIL - % (refused for another reason: %)', msg, sqlerrm;
    end if;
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

-- A minimal valid study, with the given name and finding, as SQL text for pg_temp.refused.
create function pg_temp.study(name text, extra text default '') returns text language sql as $$
  select format($q$insert into public.study_submissions (study_name, doi, citation, year, researchers, outcome_domain,
    outcome, exposure, comparator, finding %s) values (%L, '10.1234/example.%s', 'Doe et al. · A test paper (Test Journal)', 2024,
    array['Jane Doe', 'John Smith'], 'Soil carbon & quality', 'Soil organic carbon, 0 to 30 cm', 'Organic rotation with manure',
    'Conventional rotation', 'Soil organic carbon was higher under the organic rotation in this test record.' %s)$q$,
    case when extra = '' then '' else ', ' || split_part(extra, '=', 1) end,
    name, md5(name),
    case when extra = '' then '' else ', ' || split_part(extra, '=', 2) end);
$$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- People: an admin, an approved account, a waiting account, and one that will be rejected.
insert into private.admin_emails values ('admin@example.org');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.org', '{"display_name":"Ada Admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'approved@example.org', '{"display_name":"Abe Approved","affiliation":"Test University"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'waiting@example.org', '{"display_name":"Wren Waiting","affiliation":"Field Lab"}'),
  ('00000000-0000-0000-0000-0000000000b3', 'rejected@example.org', '{"display_name":"Rory Rejected"}');
update public.profiles set account_status = 'approved' where id = '00000000-0000-0000-0000-0000000000b1';
update public.profiles set account_status = 'rejected' where id = '00000000-0000-0000-0000-0000000000b3';

-- ---------- Visitors ----------
set local role anon;
select pg_temp.refused($$select * from public.study_submissions$$, 'permission denied for table', 'a visitor cannot read the submissions table');
select pg_temp.refused(pg_temp.study('Visitor study'), 'permission denied for table', 'a visitor cannot send a study');
select pg_temp.ok((select count(*) = 0 from public.published_studies()), 'a visitor reads published studies (none yet)');
select pg_temp.refused($$select * from public.admin_submissions(null)$$, 'permission denied for function', 'a visitor cannot list submissions for review');
reset role;

-- ---------- A waiting account sends a study ----------
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
insert into public.study_submissions (id, submitted_by, status, reviewed_by, review_note, published_at, study_name,
  atlas_project_id, doi, citation, year, researchers, outcome_domain, outcome, exposure, comparator, finding,
  limitation, measure, estimate, unit, city, country, lat, lng, collaboration_note)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b1', 'published',
  '00000000-0000-0000-0000-00000000000a', 'Looks fine', now(), '  DOK trial  ', 'dok',
  ' 10.1126/SCIENCE.1071148 ', 'Mäder et al. · Soil Fertility and Biodiversity in Organic Farming (Science)', 2002,
  array[' Paul Mäder ', '', 'Andreas Fließbach'], 'Crop yield', 'Mean arable crop yield across rotation',
  'Organic (biodynamic and bio-organic)', 'Conventional with mineral fertiliser',
  'Over 21 years, organic crop yields averaged 20% lower than conventional.', '   ', 'Percent difference',
  -20, '%', 'Therwil', 'Switzerland', 47.50, 7.54, 'Open to data sharing');
reset role;
select pg_temp.ok((select submitted_by = '00000000-0000-0000-0000-0000000000b2' from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'a study is credited to whoever sends it, whatever sender it names');
select pg_temp.ok((select status = 'submitted' and reviewed_by is null and review_note is null and published_at is null
                   from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'a new study always waits for review, whatever status it asks for');
select pg_temp.ok((select submitter_name = 'Wren Waiting' and submitter_affiliation = 'Field Lab' from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'the credit line comes from the sender''s profile');
select pg_temp.ok((select study_name = 'DOK trial' and doi = '10.1126/science.1071148' and limitation is null
                          and researchers = array['Paul Mäder', 'Andreas Fließbach']
                   from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'text is trimmed, the DOI lower-cased, and blanks dropped');

-- What a study must hold.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.refused(replace(pg_temp.study('No source'), $q$'10.1234/example.$q$ || md5('No source') || $q$', 'Doe et al. · A test paper (Test Journal)'$q$, 'null, null'),
  'source_check', 'a study needs a DOI or a citation');
select pg_temp.refused(pg_temp.study('Bad ORCID', 'orcid=''0000-0000-0000-000'''), 'orcid_check', 'an ORCID iD must look like one');
select pg_temp.refused(replace(pg_temp.study('Bad DOI 2'), '10.1234/example.', 'doi:'), 'doi_check', 'a DOI must look like one');
select pg_temp.refused(pg_temp.study('Half a place', 'lat=47.5'), 'place_check', 'latitude needs a longitude');
select pg_temp.refused(pg_temp.study('Off the globe', 'lat, lng=95, 7'), 'lat_check', 'latitude stays on the globe');
select pg_temp.refused(pg_temp.study('Backwards interval', 'ci95_low, ci95_high=2, 1'), 'interval_order_check', 'an interval runs from low to high');
select pg_temp.refused(pg_temp.study('Half an interval', 'ci95_low=1'), 'interval_check', 'an interval needs both ends');
select pg_temp.refused(pg_temp.study('Closed licence', 'license=''all-rights-reserved'''), 'license_check', 'a study carries an open licence');
select pg_temp.refused(replace(pg_temp.study('Too old'), ', 2024,', ', 1800,'), 'year_check', 'the year is plausible');
select pg_temp.refused(replace(pg_temp.study('Short finding'), 'Soil organic carbon was higher under the organic rotation in this test record.', 'Higher.'),
  'finding_check', 'the finding is a sentence, not a word');
select pg_temp.refused(replace(pg_temp.study('Nobody'), $q$array['Jane Doe', 'John Smith']$q$, $q$array[' ', '']$q$),
  'at least one researcher', 'a study names at least one researcher');
select pg_temp.refused(replace(pg_temp.study('Long name'), $q$'Jane Doe'$q$, quote_literal(repeat('x', 121))),
  '120 characters', 'researcher names are kept short');
reset role;

-- ---------- Who sees what while it waits ----------
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.ok((select count(*) = 1 from public.study_submissions), 'the sender sees their own study');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.ok((select count(*) = 0 from public.study_submissions), 'another account does not see it');
select pg_temp.affects($$update public.study_submissions set finding = 'Changed by someone else entirely.'$$, 0, 'nor edit it');
select pg_temp.affects($$delete from public.study_submissions$$, 0, 'nor delete it');
select pg_temp.refused($$select * from public.admin_submissions(null)$$, 'admins only', 'only admins list submissions for review');
select pg_temp.refused($$select public.review_submission('30000000-0000-0000-0000-000000000001', 'published')$$, 'admins only', 'only admins review studies');
select pg_temp.refused($$select * from public.submission_counts()$$, 'admins only', 'only admins count them');
reset role;
set local role anon;
select pg_temp.ok((select count(*) = 0 from public.published_studies()), 'a waiting study is not public');
reset role;

-- The sender edits while it waits, but cannot review it.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.affects($$update public.study_submissions set limitation = 'Yield gaps differed by crop.' where id = '30000000-0000-0000-0000-000000000001'$$, 1, 'the sender edits a waiting study');
update public.study_submissions set status = 'published', review_note = 'Self-approved', reviewed_by = '00000000-0000-0000-0000-0000000000b2' where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'submitted' and review_note is null and reviewed_by is null from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'the sender cannot publish or review their own study');
select pg_temp.refused($$update public.study_submissions set submitted_by = '00000000-0000-0000-0000-0000000000b1' where id = '30000000-0000-0000-0000-000000000001'$$,
  'another sender', 'nor hand it to someone else');
-- At most ten waiting at once.
insert into public.study_submissions (study_name, citation, researchers, outcome_domain, exposure, comparator, finding)
select 'Batch study ' || n, 'Batch paper ' || n, array['Jane Doe'], 'Crop yield', 'Organic', 'Conventional', 'A finding stated in a full sentence.'
from generate_series(1, 9) as n;
select pg_temp.refused(pg_temp.study('The eleventh'), '10 studies waiting', 'an account has at most ten studies waiting');
select pg_temp.affects($$delete from public.study_submissions where study_name like 'Batch study %'$$, 9, 'the sender withdraws studies that wait');
reset role;

-- ---------- Review ----------
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.ok((select count(*) = 1 from public.admin_submissions('submitted')), 'an admin lists studies waiting for review');
select pg_temp.ok((select (s ->> 'email') = 'waiting@example.org' and (s ->> 'account_status') = 'pending' and (s ->> 'collaboration_note') = 'Open to data sharing'
                   from public.admin_submissions(null) as s),
  'with the sender''s email, account status and note for the admins');
select pg_temp.refused($$select public.review_submission('30000000-0000-0000-0000-000000000001', 'published')$$, 'approve the sender',
  'a study is not published while the sender''s account waits');
select pg_temp.refused($$select public.review_submission('30000000-0000-0000-0000-000000000001', 'changes_requested', '  ')$$, 'say what should change',
  'asking for changes needs a note');
select public.review_submission('30000000-0000-0000-0000-000000000001', 'changes_requested', 'Please add the sampling period.');
select pg_temp.ok((select status = 'changes_requested' and reviewed_by = '00000000-0000-0000-0000-00000000000a' and reviewed_at is not null
                   from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'an admin asks for changes, and is recorded as the reviewer');
select pg_temp.refused($$select public.review_submission('30000000-0000-0000-0000-0000000000ff', 'declined')$$, 'no such study', 'reviewing a missing study says so');
select pg_temp.refused($$update public.study_submissions set submitted_by = '00000000-0000-0000-0000-00000000000a' where id = '30000000-0000-0000-0000-000000000001'$$,
  'another sender', 'not even an admin moves a study to another sender');
reset role;

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.ok((select review_note = 'Please add the sampling period.' from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'the sender reads the admin''s note');
update public.study_submissions set outcome = 'Mean arable crop yield, 1978 to 1998' where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'submitted' and review_note = 'Please add the sampling period.' from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'an edit sends it back for review, keeping the note');
reset role;

-- The account is approved; the study is published.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_account('00000000-0000-0000-0000-0000000000b2', 'approved', null);
select public.review_submission('30000000-0000-0000-0000-000000000001', 'published', null);
select pg_temp.ok((select status = 'published' and published_at is not null and review_note is null from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'),
  'once the account is approved, an admin publishes the study');
reset role;

set local role anon;
select pg_temp.ok((select count(*) = 1 from public.published_studies()), 'a published study is public');
select pg_temp.ok((select submitter_name = 'Wren Waiting' and atlas_project_id = 'dok' and estimate = -20 from public.published_studies()), 'with its credit line and finding');
select pg_temp.ok((select not (to_jsonb(s) ?| array['submitted_by', 'review_note', 'collaboration_note', 'email', 'reviewed_by']) from public.published_studies() as s),
  'but not the sender''s account id, the review note or the admins'' fields');
select pg_temp.ok((select count(*) = 1 from public.published_studies('dok')) and (select count(*) = 0 from public.published_studies('rodale-fst')),
  'published studies can be read for one atlas study');
reset role;

-- Published means settled for the sender; an admin can still correct or unpublish it.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.refused($$update public.study_submissions set finding = 'A quiet change after publication.' where id = '30000000-0000-0000-0000-000000000001'$$,
  'has been reviewed', 'the sender cannot change a published study');
select pg_temp.affects($$delete from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'$$, 0, 'nor delete it');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.affects($$update public.study_submissions set country = 'Switzerland (Therwil)' where id = '30000000-0000-0000-0000-000000000001'$$, 1, 'an admin corrects a published study');
select pg_temp.ok((select status = 'published' and published_at is not null from public.study_submissions where id = '30000000-0000-0000-0000-000000000001'), 'and it stays published');
select public.review_submission('30000000-0000-0000-0000-000000000001', 'submitted', null);
reset role;
set local role anon;
select pg_temp.ok((select count(*) = 0 from public.published_studies()), 'moving it back to waiting unpublishes it');
reset role;
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_submission('30000000-0000-0000-0000-000000000001', 'published', 'Checked against Table 2.');
reset role;

-- A declined study can be deleted by its sender.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
insert into public.study_submissions (id, study_name, citation, researchers, outcome_domain, exposure, comparator, finding)
values ('30000000-0000-0000-0000-000000000002', 'Approved study', 'Roe et al. 2020', array['Ann Roe'], 'Crop yield', 'Organic', 'Conventional', 'A second finding stated in a full sentence.');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_submission('30000000-0000-0000-0000-000000000002', 'declined', 'Already in the atlas.');
select pg_temp.ok((select (submitted, changes_requested, published, declined) = (0, 0, 1, 1) from public.submission_counts()), 'an admin counts studies by state');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.refused($$update public.study_submissions set finding = 'Trying again with the same record.' where id = '30000000-0000-0000-0000-000000000002'$$,
  'has been reviewed', 'a declined study cannot be edited back into review');
select pg_temp.affects($$delete from public.study_submissions where id = '30000000-0000-0000-0000-000000000002'$$, 1, 'its sender deletes it');
reset role;

-- ---------- A rejected account ----------
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b3');
select pg_temp.refused(pg_temp.study('From a rejected account'), 'cannot send studies', 'a rejected account cannot send studies');
reset role;
-- An approved sender with a published study and one waiting is later rejected.
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
insert into public.study_submissions (id, study_name, citation, researchers, outcome_domain, exposure, comparator, finding)
values ('30000000-0000-0000-0000-000000000003', 'Published then rejected', 'Roe et al. 2021', array['Ann Roe'], 'Crop yield', 'Organic', 'Conventional', 'A third finding stated in a full sentence.'),
       ('30000000-0000-0000-0000-000000000004', 'Waiting then rejected', 'Roe et al. 2022', array['Ann Roe'], 'Crop yield', 'Organic', 'Conventional', 'A fourth finding stated in a full sentence.');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.review_submission('30000000-0000-0000-0000-000000000003', 'published', null);
select public.review_account('00000000-0000-0000-0000-0000000000b1', 'rejected', 'Test');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.refused($$update public.study_submissions set finding = 'An edit from a rejected account.' where id = '30000000-0000-0000-0000-000000000004'$$,
  'cannot change studies', 'a rejected account cannot edit what still waits');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.refused($$select public.review_submission('30000000-0000-0000-0000-000000000004', 'published')$$, 'approve the sender',
  'nor can it be published while the account is rejected');
reset role;
set local role anon;
select pg_temp.ok((select count(*) = 2 from public.published_studies()), 'what a rejected account published stays public');
reset role;

-- The SQL editor (no signed-in user) is trusted, for curators fixing records by hand.
select set_config('request.jwt.claims', '', true);
update public.study_submissions set status = 'published' where id = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select status = 'published' from public.study_submissions where id = '30000000-0000-0000-0000-000000000004'), 'the SQL editor can set any status');
-- Deleting an account deletes what it sent.
delete from auth.users where id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.ok((select count(*) = 0 from public.study_submissions where submitted_by = '00000000-0000-0000-0000-0000000000b1'), 'deleting an account deletes its studies');

\o
\echo 'All study submission checks passed.'
rollback;
