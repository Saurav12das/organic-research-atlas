-- Organic Research Atlas: studies sent in through "Add a study"
-- ------------------------------------------------------------------------------------------
-- Applies on top of 20261218000000_account_approval.sql. Safe to run more than once.
--
-- A study submission is one paper, the study it comes from and one finding, in the shape the
-- atlas records findings (content/projects/<id>.json). It belongs to the whole atlas, not to a
-- program, so it has its own table rather than living in shared_items.
--
-- The workflow
--   submitted          sent by a signed-in account; only the sender and atlas admins see it
--   changes_requested  an admin asked for changes, with a note; the sender edits it, which
--                      sends it back as submitted
--   published          an admin checked it against the paper; anyone can read it on the site
--   declined           an admin turned it down, with an optional note; the sender may delete it
--
-- Who may do what (enforced here, not by the page)
--   visitor            reads published studies through public.published_studies()
--   any account        sends studies (at most 10 waiting at once) and edits or withdraws its
--                      own while they wait; a waiting account may send, because every study
--                      is reviewed before anyone else sees it
--   rejected account   cannot send or edit; what was already published stays published
--   atlas admin        reads everything, edits anything, publishes, asks for changes,
--                      declines, unpublishes and deletes. A study is published only once the
--                      sender's site account is approved, as with a program's first lead.
--
-- Nothing here changes the curated dataset (data/atlas.json). A published study is shown on
-- the site as a community submission; a curator may later fold it into content/ by hand.
-- ------------------------------------------------------------------------------------------

do $$ begin
  create type public.submission_status as enum ('submitted', 'changes_requested', 'published', 'declined');
exception when duplicate_object then null; end $$;

create table if not exists public.study_submissions (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Copied from the sender's profile when the study is sent: the credit line under CC BY.
  submitter_name text check (char_length(submitter_name) <= 120),
  submitter_affiliation text check (char_length(submitter_affiliation) <= 200),
  status public.submission_status not null default 'submitted',
  -- The paper
  doi text check (doi ~ '^10\.\d{4,9}/\S+$' and char_length(doi) <= 200),
  citation text check (char_length(citation) between 3 and 500),
  year int check (year between 1900 and 2100),
  -- The study: one already in the atlas (atlas_project_id), or a new one
  study_name text not null check (char_length(study_name) between 2 and 200),
  atlas_project_id text check (atlas_project_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(atlas_project_id) <= 80),
  design text check (char_length(design) <= 80),
  city text check (char_length(city) <= 120),
  country text check (char_length(country) <= 80),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  researchers text[] not null check (cardinality(researchers) between 1 and 30),
  institution text check (char_length(institution) <= 200),
  orcid text check (orcid ~ '^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$'),
  -- The finding, with the fields of the atlas evidence table
  outcome_domain text not null check (char_length(outcome_domain) between 2 and 80),
  outcome text check (char_length(outcome) <= 300),
  exposure text not null check (char_length(exposure) between 2 and 300),
  comparator text not null check (char_length(comparator) between 2 and 300),
  finding text not null check (char_length(finding) between 10 and 1500),
  limitation text check (char_length(limitation) <= 1000),
  measure text check (char_length(measure) <= 80),
  estimate double precision,
  unit text check (char_length(unit) <= 40),
  ci95_low double precision,
  ci95_high double precision,
  sampling_depth text check (char_length(sampling_depth) <= 40),
  esm_standardized boolean,
  transition_status text check (char_length(transition_status) <= 60),
  nutrient_source text check (char_length(nutrient_source) <= 300),
  -- For the admins only: what the sender is open to, if they are one of the researchers.
  collaboration_note text check (char_length(collaboration_note) <= 300),
  -- Published studies carry an open licence, like the rest of the atlas.
  license text not null default 'CC-BY-4.0' check (license in ('CC-BY-4.0', 'CC0-1.0')),
  -- Opt-in: may this study be used to train open agricultural AI models (OpenAgData)?
  training_consent boolean not null default false,
  review_note text check (char_length(review_note) <= 1000),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  published_at timestamptz,
  origin text not null default 'organic-research-atlas',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint study_submissions_source_check check (doi is not null or citation is not null),
  constraint study_submissions_place_check check ((lat is null) = (lng is null)),
  constraint study_submissions_interval_check check ((ci95_low is null) = (ci95_high is null)),
  constraint study_submissions_interval_order_check check (ci95_low is null or ci95_low <= ci95_high)
);
create index if not exists study_submissions_status_idx on public.study_submissions (status, created_at desc);
create index if not exists study_submissions_sender_idx on public.study_submissions (submitted_by);
create index if not exists study_submissions_project_idx on public.study_submissions (atlas_project_id) where status = 'published';

-- ---------- Rules ----------
-- Tidies the text, then: a new study is always 'submitted' and credited to the sender; the
-- sender edits only while it waits (which sends it back for review); only an admin changes
-- its status, and publishing needs the sender's account to be approved. The SQL editor and
-- the service role (no signed-in user) are trusted.
create or replace function private.guard_submission() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  admin boolean;
  sender record;
  waiting int;
begin
  new.doi := nullif(lower(trim(new.doi)), '');
  new.citation := nullif(trim(new.citation), '');
  new.study_name := trim(new.study_name);
  new.atlas_project_id := nullif(trim(new.atlas_project_id), '');
  new.design := nullif(trim(new.design), '');
  new.city := nullif(trim(new.city), '');
  new.country := nullif(trim(new.country), '');
  new.researchers := array(select trim(r) from unnest(new.researchers) as r where trim(r) <> '');
  new.institution := nullif(trim(new.institution), '');
  new.orcid := nullif(trim(new.orcid), '');
  new.outcome_domain := trim(new.outcome_domain);
  new.outcome := nullif(trim(new.outcome), '');
  new.exposure := trim(new.exposure);
  new.comparator := trim(new.comparator);
  new.finding := trim(new.finding);
  new.limitation := nullif(trim(new.limitation), '');
  new.measure := nullif(trim(new.measure), '');
  new.unit := nullif(trim(new.unit), '');
  new.sampling_depth := nullif(trim(new.sampling_depth), '');
  new.transition_status := nullif(trim(new.transition_status), '');
  new.nutrient_source := nullif(trim(new.nutrient_source), '');
  new.collaboration_note := nullif(trim(new.collaboration_note), '');
  if cardinality(new.researchers) = 0 then
    raise exception 'Name at least one researcher';
  end if;
  if exists (select 1 from unnest(new.researchers) as r where char_length(r) > 120) then
    raise exception 'Each researcher name can be at most 120 characters';
  end if;

  if actor is null or current_setting('atlas.trusted', true) = 'on' then
    new.updated_at := now();
    return new;
  end if;
  admin := private.is_admin();

  if tg_op = 'INSERT' then
    select p.display_name, p.affiliation, p.account_status into sender
    from public.profiles p where p.id = actor;
    if not found then
      raise exception 'Your account has no profile yet; sign out and in again';
    end if;
    if sender.account_status = 'rejected' and not admin then
      raise exception 'This account cannot send studies. Ask the atlas admins (see About) if you think that is a mistake';
    end if;
    select count(*) into waiting from public.study_submissions s
    where s.submitted_by = actor and s.status in ('submitted', 'changes_requested');
    if waiting >= 10 and not admin then
      raise exception 'You have 10 studies waiting for review. Please wait until an admin has looked at them';
    end if;
    new.submitted_by := actor;
    new.submitter_name := nullif(sender.display_name, '');
    new.submitter_affiliation := sender.affiliation;
    new.status := 'submitted';
    new.review_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.published_at := null;
    new.origin := 'organic-research-atlas';
    new.created_at := now();
  else
    if new.submitted_by is distinct from old.submitted_by then
      raise exception 'A study cannot be moved to another sender';
    end if;
    new.created_at := old.created_at;
    new.origin := old.origin;
    new.submitter_name := old.submitter_name;
    new.submitter_affiliation := old.submitter_affiliation;
    if admin then
      if new.status is distinct from old.status then
        if new.status = 'published' and not private.user_approved(old.submitted_by) then
          raise exception 'Approve the sender''s site account before publishing their study';
        end if;
        new.reviewed_by := case when new.status = 'submitted' then null else actor end;
        new.reviewed_at := case when new.status = 'submitted' then null else now() end;
        new.published_at := case when new.status = 'published' then now() else null end;
      else
        new.reviewed_by := old.reviewed_by;
        new.reviewed_at := old.reviewed_at;
        new.published_at := old.published_at;
      end if;
    else
      if actor <> old.submitted_by then
        raise exception 'Only the person who sent a study can change it';
      end if;
      if old.status not in ('submitted', 'changes_requested') then
        raise exception 'This study has been reviewed. Ask an atlas admin to reopen it';
      end if;
      if exists (select 1 from public.profiles p where p.id = actor and p.account_status = 'rejected') then
        raise exception 'This account cannot change studies';
      end if;
      -- An edit goes back for review; the admin's note stays so both sides can see it.
      new.status := 'submitted';
      new.review_note := old.review_note;
      new.reviewed_by := old.reviewed_by;
      new.reviewed_at := old.reviewed_at;
      new.published_at := old.published_at;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.guard_submission() from public;

drop trigger if exists study_submissions_guard on public.study_submissions;
create trigger study_submissions_guard before insert or update on public.study_submissions
  for each row execute function private.guard_submission();

-- ---------- Row-level security ----------
alter table public.study_submissions enable row level security;

-- Visitors read published studies through published_studies(), which leaves out the sender's
-- account id, the review note and the admin-only fields. The table itself is for the sender
-- and the admins.
drop policy if exists "submissions: sender or admin reads" on public.study_submissions;
create policy "submissions: sender or admin reads" on public.study_submissions for select to authenticated
  using (submitted_by = (select auth.uid()) or private.is_admin());
drop policy if exists "submissions: send" on public.study_submissions;
create policy "submissions: send" on public.study_submissions for insert to authenticated
  with check (submitted_by = (select auth.uid()));
drop policy if exists "submissions: sender or admin edits" on public.study_submissions;
create policy "submissions: sender or admin edits" on public.study_submissions for update to authenticated
  using (submitted_by = (select auth.uid()) or private.is_admin())
  with check (submitted_by = (select auth.uid()) or private.is_admin());
drop policy if exists "submissions: sender withdraws, admin deletes" on public.study_submissions;
create policy "submissions: sender withdraws, admin deletes" on public.study_submissions for delete to authenticated
  using ((submitted_by = (select auth.uid()) and status <> 'published') or private.is_admin());

revoke all on public.study_submissions from anon;
grant select, insert, update, delete on public.study_submissions to authenticated;

-- ---------- Functions ----------
-- Published studies, for everyone: what the site shows, credited to the sender by name.
-- p_project narrows to the submissions about one atlas study.
create or replace function public.published_studies(p_project text default null)
returns table (id uuid, study_name text, atlas_project_id text, design text, city text, country text,
               lat double precision, lng double precision, doi text, citation text, year int,
               researchers text[], institution text, orcid text, outcome_domain text, outcome text,
               exposure text, comparator text, finding text, limitation text, measure text,
               estimate double precision, unit text, ci95_low double precision, ci95_high double precision,
               sampling_depth text, esm_standardized boolean, transition_status text, nutrient_source text,
               license text, training_consent boolean, submitter_name text, submitter_affiliation text,
               published_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.study_name, s.atlas_project_id, s.design, s.city, s.country, s.lat, s.lng, s.doi,
         s.citation, s.year, s.researchers, s.institution, s.orcid, s.outcome_domain, s.outcome,
         s.exposure, s.comparator, s.finding, s.limitation, s.measure, s.estimate, s.unit, s.ci95_low,
         s.ci95_high, s.sampling_depth, s.esm_standardized, s.transition_status, s.nutrient_source,
         s.license, s.training_consent, s.submitter_name, s.submitter_affiliation, s.published_at
  from public.study_submissions s
  where s.status = 'published' and (p_project is null or s.atlas_project_id = p_project)
  order by s.published_at desc
  limit 500;
$$;

-- For admins: studies by status (all when p_status is null), each with the sender's email and
-- whether their site account is approved. One JSON object per study, so new columns need no
-- change here.
create or replace function public.admin_submissions(p_status public.submission_status default 'submitted')
returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  return query
    select to_jsonb(s) || jsonb_build_object(
             'email', u.email,
             'account_status', case when p.is_admin then 'approved' else p.account_status::text end,
             'submitter_is_admin', p.is_admin,
             'access_note', p.access_note,
             'reviewed_by_name', r.display_name)
    from public.study_submissions s
    join public.profiles p on p.id = s.submitted_by
    left join auth.users u on u.id = s.submitted_by
    left join public.profiles r on r.id = s.reviewed_by
    where p_status is null or s.status = p_status
    order by (s.status = 'submitted') desc, s.created_at desc;
end $$;

-- For admins: publish, ask for changes (a note is required: the sender reads it), decline,
-- or put a study back to waiting (which also unpublishes it).
create or replace function public.review_submission(p_id uuid, p_status public.submission_status, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  if p_status = 'changes_requested' and nullif(trim(p_note), '') is null then
    raise exception 'Say what should change: the note goes back to the person who sent the study';
  end if;
  update public.study_submissions
     set status = p_status, review_note = left(nullif(trim(p_note), ''), 1000)
   where id = p_id;
  if not found then
    raise exception 'No such study';
  end if;
end $$;

-- For the admin link and dashboard: how many studies are in each state.
create or replace function public.submission_counts()
returns table (submitted int, changes_requested int, published int, declined int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  return query select
    (select count(*)::int from public.study_submissions s where s.status = 'submitted'),
    (select count(*)::int from public.study_submissions s where s.status = 'changes_requested'),
    (select count(*)::int from public.study_submissions s where s.status = 'published'),
    (select count(*)::int from public.study_submissions s where s.status = 'declined');
end $$;

revoke all on function public.published_studies(text), public.admin_submissions(public.submission_status),
  public.review_submission(uuid, public.submission_status, text), public.submission_counts() from public, anon;
grant execute on function public.published_studies(text) to anon, authenticated;
grant execute on function public.admin_submissions(public.submission_status),
  public.review_submission(uuid, public.submission_status, text), public.submission_counts() to authenticated;
