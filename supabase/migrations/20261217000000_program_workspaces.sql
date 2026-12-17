-- Organic Research Atlas: program workspaces
-- ------------------------------------------------------------------------------------------
-- Lets the people who run a research program (a long-term trial, a cohort, a review team)
-- sign in, form a team, and share papers, findings, datasets and updates, each linked to
-- nodes of the program's knowledge graph.
--
-- Who can do what
--   anyone            reads programs, public teams, and items that are published publicly
--   signed-in user    edits their own profile, asks to join a program, proposes a new program
--   program member    reads the program's internal items and team; shares items
--                     (internal items publish at once; public items wait for a lead)
--   program lead (PI) approves members and public items, invites people with a link
--   atlas admin       everything; approves the first lead of each program
--
-- Nothing here depends on email being verified: membership comes from an invite link
-- made by a lead, or from a request a lead or admin approves.
--
-- Portability: every row a person writes has a UUID, an `origin`, a licence and an explicit
-- training-consent flag, so the data can later be merged into OpenAgData or used to train
-- a model without guessing what people agreed to.
-- ------------------------------------------------------------------------------------------

create schema if not exists private;
grant usage on schema private to anon, authenticated;

-- ---------- Types ----------
do $$ begin
  create type public.program_role as enum ('lead', 'member');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.membership_status as enum ('requested', 'active', 'declined', 'left');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.item_kind as enum ('paper', 'finding', 'dataset', 'update', 'method', 'event');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.item_visibility as enum ('program', 'public');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.item_status as enum ('draft', 'submitted', 'published', 'declined', 'archived');
exception when duplicate_object then null; end $$;

-- ---------- Tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 120),
  affiliation text check (char_length(affiliation) <= 200),
  job_title text check (char_length(job_title) <= 80),
  orcid text check (orcid ~ '^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$'),
  website text check (website ~ '^https://\S+$' and char_length(website) <= 300),
  bio text check (char_length(bio) <= 1000),
  -- Matches an id in content/researchers.json once an admin has checked who the person is.
  atlas_researcher_id text check (atlas_researcher_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- The default for new items; each item keeps its own flag.
  training_consent_default boolean not null default false,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.programs (
  id text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(id) <= 80),
  name text not null check (char_length(name) between 3 and 200),
  short_name text check (char_length(short_name) <= 60),
  design text check (char_length(design) <= 80),
  category text check (category in ('field', 'diet', 'cohort')),
  country text check (char_length(country) <= 80),
  institution text check (char_length(institution) <= 200),
  url text check (url ~ '^https://\S+$'),
  start_year int check (start_year between 1850 and 2100),
  -- The study's id in the atlas (content/projects/<id>.json), when it has one.
  atlas_project_id text unique check (atlas_project_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- 'listed' programs are public; 'proposed' ones wait for an admin.
  status text not null default 'proposed' check (status in ('listed', 'proposed')),
  origin text not null default 'organic-research-atlas',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.memberships (
  program_id text not null references public.programs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.program_role not null default 'member',
  -- How the person describes their part: "Postdoctoral researcher", "Field manager"...
  title text check (char_length(title) <= 80),
  status public.membership_status not null default 'requested',
  -- Whether the person appears on the program's public team list.
  listed boolean not null default true,
  message text check (char_length(message) <= 600),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (program_id, user_id)
);
create index if not exists memberships_user_idx on public.memberships (user_id);

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  program_id text not null references public.programs (id) on delete cascade,
  role public.program_role not null default 'member',
  title text check (char_length(title) <= 80),
  note text check (char_length(note) <= 300),
  token_hash bytea not null unique,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  max_uses int not null default 1 check (max_uses between 1 and 50),
  uses int not null default 0,
  revoked boolean not null default false
);

create table if not exists public.shared_items (
  id uuid primary key default gen_random_uuid(),
  program_id text not null references public.programs (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Copied from the profile when the item is created: the credit line under CC BY.
  author_name text,
  author_affiliation text,
  kind public.item_kind not null,
  title text not null check (char_length(title) between 3 and 300),
  summary text check (char_length(summary) <= 6000),
  doi text check (doi ~ '^10\.\d{4,9}/\S+$'),
  url text check (url ~ '^https://\S+$' and char_length(url) <= 600),
  year int check (year between 1900 and 2100),
  authors text[] check (cardinality(authors) <= 200),
  venue text check (char_length(venue) <= 300),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  outcome_domain text check (char_length(outcome_domain) <= 80),
  -- For kind = 'finding': exposure, comparator, outcome, direction, measure, estimate,
  -- estimate_low, estimate_high, unit, limitation, sampling_depth_cm. Mirrors the atlas
  -- evidence table so a curator can promote it into content/projects/<id>.json.
  finding jsonb check (finding is null or jsonb_typeof(finding) = 'object'),
  event_date date,
  attachments jsonb not null default '[]' check (jsonb_typeof(attachments) = 'array'),
  visibility public.item_visibility not null default 'program',
  status public.item_status not null default 'draft',
  license text not null default 'CC-BY-4.0' check (license in ('CC-BY-4.0', 'CC0-1.0', 'all-rights-reserved')),
  -- Opt-in: may this item be used to train open agricultural AI models (OpenAgData)?
  training_consent boolean not null default false,
  review_note text check (char_length(review_note) <= 1000),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  published_at timestamptz,
  origin text not null default 'organic-research-atlas',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Public items carry an open licence, like the rest of the atlas.
  check (visibility = 'program' or license <> 'all-rights-reserved'),
  check (not training_consent or license <> 'all-rights-reserved')
);
create index if not exists shared_items_program_idx on public.shared_items (program_id, status, visibility);
create index if not exists shared_items_author_idx on public.shared_items (author_id);
create index if not exists shared_items_doi_idx on public.shared_items (lower(doi));

-- An edge from a shared item into the program's knowledge graph. Node ids follow the
-- atlas graph export (data/graph/<program>.json): "<type>:<key>".
create table if not exists public.item_links (
  item_id uuid not null references public.shared_items (id) on delete cascade,
  node_id text not null check (
    node_id ~ '^(study|system|finding|measure|paper|person|topic|crop|practice|domain|item):[A-Za-z0-9._/+-]+$'
    and char_length(node_id) <= 200),
  relation text not null default 'about' check (relation in (
    'about', 'supports', 'contradicts', 'extends', 'uses-data-from', 'method-for', 'measured-in')),
  label text check (char_length(label) <= 200),
  created_at timestamptz not null default now(),
  primary key (item_id, node_id, relation)
);
create index if not exists item_links_node_idx on public.item_links (node_id);

-- Emails that become atlas admins when they sign up. Filled in by hand, never from the API.
create table if not exists private.admin_emails (email text primary key);

-- ---------- Helpers used by the policies (security definer, so policies never recurse) ----------
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = (select auth.uid())), false);
$$;

create or replace function private.is_member(p_program text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.program_id = p_program and m.user_id = (select auth.uid()) and m.status = 'active');
$$;

create or replace function private.is_lead(p_program text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.program_id = p_program and m.user_id = (select auth.uid())
      and m.status = 'active' and m.role = 'lead');
$$;

create or replace function private.can_review(p_program text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_lead(p_program) or private.is_admin();
$$;

create or replace function private.program_listed(p_program text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.programs g where g.id = p_program and g.status = 'listed');
$$;

-- True when the signed-in user shares an active program with `p_user`.
create or replace function private.shares_program(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships a
    join public.memberships b on a.program_id = b.program_id
    where a.user_id = (select auth.uid()) and a.status = 'active'
      and b.user_id = p_user and b.status = 'active');
$$;

revoke all on all functions in schema private from public;
grant execute on function private.is_admin(), private.is_member(text), private.is_lead(text),
  private.can_review(text), private.program_listed(text), private.shares_program(uuid) to anon, authenticated;

-- ---------- Triggers ----------
create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- A profile for every new account; admins come from private.admin_emails.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name, affiliation, is_admin)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), ''), 120),
    left(nullif(trim(new.raw_user_meta_data ->> 'affiliation'), ''), 200),
    exists (select 1 from private.admin_emails a where lower(a.email) = lower(new.email))
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- Only an admin can make someone an admin or tie a profile to an atlas researcher.
create or replace function private.guard_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null and not private.is_admin() then
    if new.is_admin is distinct from old.is_admin or new.atlas_researcher_id is distinct from old.atlas_researcher_id then
      raise exception 'Only an atlas admin can change is_admin or atlas_researcher_id';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Who may move a membership where:
--   the person themselves: ask to join (requested), change title or listing, or leave;
--   a lead of the program, or an admin: approve, decline, change role.
-- The first lead of a program is approved by an admin; later leads by a lead or an admin.
create or replace function private.guard_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  reviewer boolean;
begin
  -- Service role, SQL editor, or a checked function such as redeem_invite().
  if actor is null or current_setting('atlas.trusted', true) = 'on' then
    return new;
  end if;
  reviewer := private.can_review(new.program_id);

  if tg_op = 'INSERT' then
    if new.user_id = actor and not private.is_admin() then
      -- A person asks to join. They cannot approve themselves.
      new.status := 'requested';
      new.decided_by := null;
      new.decided_at := null;
      if not private.program_listed(new.program_id)
         and not exists (select 1 from public.programs g where g.id = new.program_id and g.created_by = actor) then
        raise exception 'This program is not open for requests yet';
      end if;
    elsif not reviewer then
      raise exception 'Only a program lead or an admin can add other people';
    end if;
    if new.status = 'active' and new.role = 'lead' and not private.is_admin()
       and not exists (select 1 from public.memberships m where m.program_id = new.program_id
                       and m.role = 'lead' and m.status = 'active') then
      raise exception 'The first lead of a program is approved by an atlas admin';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.program_id <> old.program_id or new.user_id <> old.user_id then
    raise exception 'A membership cannot move to another program or person';
  end if;
  if reviewer then
    if new.status = 'active' and new.role = 'lead' and not private.is_admin() and new.user_id = actor
       and not (old.status = 'active' and old.role = 'lead') then
      raise exception 'You cannot approve your own lead role';
    end if;
    if new.status is distinct from old.status or new.role is distinct from old.role then
      new.decided_by := actor;
      new.decided_at := now();
    end if;
    new.updated_at := now();
    return new;
  end if;
  if new.user_id <> actor then
    raise exception 'Only a program lead or an admin can change another person''s membership';
  end if;
  -- The person themselves: title, listing, message, or leaving.
  if new.role is distinct from old.role
     or (new.status is distinct from old.status and not (new.status = 'left' or (old.status in ('left', 'declined') and new.status = 'requested')))
     or new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at then
    raise exception 'Ask a program lead to change your role or status';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Rules for shared items:
--   internal items (visibility 'program') publish as soon as a member shares them;
--   public items from a member wait for a lead ('submitted'); a lead's publish at once;
--   when a member edits a public item that is already published, it goes back for review.
create or replace function private.guard_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  reviewer boolean;
  author record;
  content_changed boolean;
begin
  if actor is null then
    return new;
  end if;
  reviewer := private.can_review(new.program_id);

  if tg_op = 'INSERT' then
    if not (private.is_member(new.program_id) or private.is_admin()) then
      raise exception 'Join this program before sharing with it';
    end if;
    new.author_id := actor;
    select p.display_name, p.affiliation into author from public.profiles p where p.id = actor;
    new.author_name := nullif(author.display_name, '');
    new.author_affiliation := author.affiliation;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.review_note := null;
    if new.status not in ('draft', 'submitted', 'published') then
      new.status := 'draft';
    end if;
  else
    if new.program_id <> old.program_id or new.author_id <> old.author_id then
      raise exception 'An item cannot move to another program or author';
    end if;
    if not reviewer and actor <> old.author_id then
      raise exception 'Only the author or a program lead can change this item';
    end if;
    if not reviewer then
      new.reviewed_by := old.reviewed_by;
      new.reviewed_at := old.reviewed_at;
      new.review_note := old.review_note;
      new.author_name := old.author_name;
      new.author_affiliation := old.author_affiliation;
      content_changed := (new.title, new.summary, new.doi, new.url, new.year, new.authors, new.venue,
                          new.tags, new.outcome_domain, new.finding, new.event_date, new.attachments, new.license)
                is distinct from (old.title, old.summary, old.doi, old.url, old.year, old.authors, old.venue,
                          old.tags, old.outcome_domain, old.finding, old.event_date, old.attachments, old.license);
      if old.status = 'published' and old.visibility = 'public' and new.status = 'published' and content_changed then
        new.status := 'submitted';
      end if;
      if new.status = 'declined' and old.status <> 'declined' then
        raise exception 'Only a program lead can decline an item';
      end if;
    elsif new.status is distinct from old.status and new.status in ('published', 'declined') then
      new.reviewed_by := actor;
      new.reviewed_at := now();
    end if;
  end if;

  if new.status = 'published' and new.visibility = 'public' and not reviewer then
    new.status := 'submitted';
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    new.published_at := now();
  end if;
  if tg_op = 'INSERT' and reviewer and new.status = 'published' then
    new.reviewed_by := actor;
    new.reviewed_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Only an admin lists a program, ties it to an atlas study or changes who proposed it.
create or replace function private.guard_program() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or private.is_admin() then
    if tg_op = 'UPDATE' then new.updated_at := now(); end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'proposed';
    new.created_by := (select auth.uid());
    new.atlas_project_id := null;
    new.origin := 'organic-research-atlas';
    return new;
  end if;
  if new.status is distinct from old.status or new.atlas_project_id is distinct from old.atlas_project_id
     or new.created_by is distinct from old.created_by or new.origin is distinct from old.origin then
    raise exception 'Only an atlas admin can list a program or link it to the atlas';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- The trigger functions above are created after the revoke near the top, so a first run would
-- leave them with the default execute grant to everyone (harmless: a trigger function cannot be
-- called directly). Revoke again so a first run and a re-run end with the same grants.
revoke all on all functions in schema private from public;

-- auth.users belongs to Supabase's auth service. Creating a trigger on it needs only the trigger
-- privilege, but dropping one needs owner rights, so the trigger is replaced only when it is
-- missing or not this one (after insert, for each row: tgtype 5). A re-run then needs no more
-- rights than the first run did.
do $$ begin
  if not exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'on_auth_user_created'
                 and tgfoid = 'private.handle_new_user()'::regprocedure and tgtype = 5 and tgenabled <> 'D') then
    drop trigger if exists on_auth_user_created on auth.users;
    create trigger on_auth_user_created after insert on auth.users
      for each row execute function private.handle_new_user();
  end if;
end $$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile();

drop trigger if exists programs_guard on public.programs;
create trigger programs_guard before insert or update on public.programs
  for each row execute function private.guard_program();

drop trigger if exists memberships_guard on public.memberships;
create trigger memberships_guard before insert or update on public.memberships
  for each row execute function private.guard_membership();

drop trigger if exists shared_items_guard on public.shared_items;
create trigger shared_items_guard before insert or update on public.shared_items
  for each row execute function private.guard_item();

-- ---------- Row-level security ----------
alter table public.profiles enable row level security;
alter table public.programs enable row level security;
alter table public.memberships enable row level security;
alter table public.invites enable row level security;
alter table public.shared_items enable row level security;
alter table public.item_links enable row level security;

-- Profiles: yourself, people you share a program with, and admins. Public credit lines
-- come from shared_items.author_name and from public_team(), not from this table.
drop policy if exists "profiles: read own, teammates, admin" on public.profiles;
create policy "profiles: read own, teammates, admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_program(id) or private.is_admin());
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles for update to authenticated
  using (id = (select auth.uid()) or private.is_admin())
  with check (id = (select auth.uid()) or private.is_admin());

-- Programs
drop policy if exists "programs: read listed" on public.programs;
create policy "programs: read listed" on public.programs for select to anon, authenticated
  using (status = 'listed' or created_by = (select auth.uid()) or private.is_admin());
drop policy if exists "programs: propose" on public.programs;
create policy "programs: propose" on public.programs for insert to authenticated
  with check ((status = 'proposed' and created_by = (select auth.uid())) or private.is_admin());
drop policy if exists "programs: leads and admins edit" on public.programs;
create policy "programs: leads and admins edit" on public.programs for update to authenticated
  using (private.can_review(id))
  with check ((status = 'listed' and private.is_lead(id)) or private.is_admin());
drop policy if exists "programs: admins delete" on public.programs;
create policy "programs: admins delete" on public.programs for delete to authenticated
  using (private.is_admin());

-- Memberships
drop policy if exists "memberships: read" on public.memberships;
create policy "memberships: read" on public.memberships for select to authenticated
  using (user_id = (select auth.uid())
         or private.can_review(program_id)
         or (status = 'active' and private.is_member(program_id)));
drop policy if exists "memberships: ask or add" on public.memberships;
create policy "memberships: ask or add" on public.memberships for insert to authenticated
  with check (user_id = (select auth.uid()) or private.can_review(program_id));
drop policy if exists "memberships: update" on public.memberships;
create policy "memberships: update" on public.memberships for update to authenticated
  using (user_id = (select auth.uid()) or private.can_review(program_id))
  with check (user_id = (select auth.uid()) or private.can_review(program_id));
drop policy if exists "memberships: withdraw or remove" on public.memberships;
create policy "memberships: withdraw or remove" on public.memberships for delete to authenticated
  using ((user_id = (select auth.uid()) and status <> 'active') or private.can_review(program_id));

-- Invites: only leads see them; they are made and redeemed through the functions below.
drop policy if exists "invites: leads read" on public.invites;
create policy "invites: leads read" on public.invites for select to authenticated
  using (private.can_review(program_id));
drop policy if exists "invites: leads revoke" on public.invites;
create policy "invites: leads revoke" on public.invites for update to authenticated
  using (private.can_review(program_id)) with check (private.can_review(program_id));
drop policy if exists "invites: leads delete" on public.invites;
create policy "invites: leads delete" on public.invites for delete to authenticated
  using (private.can_review(program_id));

-- Shared items
drop policy if exists "items: read" on public.shared_items;
create policy "items: read" on public.shared_items for select to anon, authenticated
  using (
    (status = 'published' and visibility = 'public' and private.program_listed(program_id))
    or author_id = (select auth.uid())
    or (status = 'published' and private.is_member(program_id))
    or (status <> 'draft' and private.can_review(program_id))
  );
drop policy if exists "items: members share" on public.shared_items;
create policy "items: members share" on public.shared_items for insert to authenticated
  with check (private.is_member(program_id) or private.is_admin());
drop policy if exists "items: author or lead edits" on public.shared_items;
create policy "items: author or lead edits" on public.shared_items for update to authenticated
  using (author_id = (select auth.uid()) or private.can_review(program_id))
  with check (author_id = (select auth.uid()) or private.can_review(program_id));
drop policy if exists "items: author or lead deletes" on public.shared_items;
create policy "items: author or lead deletes" on public.shared_items for delete to authenticated
  using (author_id = (select auth.uid()) or private.can_review(program_id));

-- Item links follow their item.
drop policy if exists "links: read with item" on public.item_links;
create policy "links: read with item" on public.item_links for select to anon, authenticated
  using (exists (select 1 from public.shared_items i where i.id = item_id));
drop policy if exists "links: author or lead writes" on public.item_links;
create policy "links: author or lead writes" on public.item_links for insert to authenticated
  with check (exists (select 1 from public.shared_items i where i.id = item_id
                      and (i.author_id = (select auth.uid()) or private.can_review(i.program_id))));
drop policy if exists "links: author or lead deletes" on public.item_links;
create policy "links: author or lead deletes" on public.item_links for delete to authenticated
  using (exists (select 1 from public.shared_items i where i.id = item_id
                 and (i.author_id = (select auth.uid()) or private.can_review(i.program_id))));

-- Table access for the API roles, granted here rather than left to the project's default
-- privileges (a project can be set not to expose new tables), then narrowed per column.
-- Row-level security above still decides which rows each person reaches.
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.programs, public.memberships, public.shared_items,
  public.item_links, public.invites to anon, authenticated;
grant insert, update, delete on public.programs, public.memberships, public.shared_items,
  public.item_links, public.invites to authenticated;
revoke insert, delete on public.profiles from anon, authenticated;

-- Column-level limits on top of the policies.
revoke update on public.profiles from anon, authenticated;
grant update (display_name, affiliation, job_title, orcid, website, bio, training_consent_default)
  on public.profiles to authenticated;
revoke insert, update, delete on public.programs from anon;
revoke update on public.programs from authenticated;
grant update (name, short_name, design, category, country, institution, url, start_year, status)
  on public.programs to authenticated;
revoke insert, update, delete on public.memberships from anon;
revoke all on public.invites from anon;
revoke insert, update on public.invites from authenticated;
grant update (revoked) on public.invites to authenticated;
revoke insert, update, delete on public.shared_items from anon;
revoke insert, update, delete on public.item_links from anon;

-- ---------- Functions the site calls ----------

-- Make an invite link. Returns the token once; only its hash is stored.
create or replace function public.create_invite(
  p_program text, p_role public.program_role default 'member', p_title text default null,
  p_note text default null, p_max_uses int default 1, p_days int default 14)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not private.can_review(p_program) then
    raise exception 'Only a program lead can invite people';
  end if;
  if p_days not between 1 and 60 then
    raise exception 'An invite lasts between 1 and 60 days';
  end if;
  insert into public.invites (program_id, role, title, note, token_hash, created_by, expires_at, max_uses)
  values (p_program, p_role, left(p_title, 80), left(p_note, 300), sha256(convert_to(token, 'UTF8')),
          (select auth.uid()), now() + make_interval(days => p_days), greatest(1, least(p_max_uses, 50)));
  return token;
end $$;

-- What an invite is for, so the page can say so before the person accepts.
create or replace function public.peek_invite(p_token text)
returns table (program_id text, program_name text, role public.program_role, title text, valid boolean)
language sql stable security definer set search_path = '' as $$
  select i.program_id, g.name, i.role, i.title,
         (not i.revoked and i.expires_at > now() and i.uses < i.max_uses)
  from public.invites i join public.programs g on g.id = i.program_id
  where i.token_hash = sha256(convert_to(p_token, 'UTF8'));
$$;

-- Accept an invite: the signed-in person joins the program with the invite's role.
create or replace function public.redeem_invite(p_token text)
returns table (program_id text, role public.program_role)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  inv public.invites;
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'Sign in first';
  end if;
  select * into inv from public.invites i
  where i.token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found or inv.revoked or inv.expires_at <= now() or inv.uses >= inv.max_uses then
    raise exception 'This invite link is no longer valid. Ask the program lead for a new one.';
  end if;
  perform set_config('atlas.trusted', 'on', true);
  insert into public.memberships as m (program_id, user_id, role, title, status, decided_by, decided_at)
  values (inv.program_id, me, inv.role, inv.title, 'active', inv.created_by, now())
  on conflict (program_id, user_id) do update
    set status = 'active',
        -- An invite never lowers a lead to a member.
        role = case when m.role = 'lead' and m.status = 'active' then m.role else excluded.role end,
        title = coalesce(excluded.title, m.title),
        decided_by = excluded.decided_by, decided_at = now(), updated_at = now();
  perform set_config('atlas.trusted', 'off', true);
  update public.invites set uses = uses + 1 where id = inv.id;
  return query select inv.program_id, (select m.role from public.memberships m
                                       where m.program_id = inv.program_id and m.user_id = me);
end $$;

-- The people a program shows publicly: active members who chose to be listed.
create or replace function public.public_team(p_program text default null)
returns table (program_id text, user_id uuid, display_name text, affiliation text, job_title text,
               orcid text, role public.program_role, title text, atlas_researcher_id text)
language sql stable security definer set search_path = '' as $$
  select m.program_id, p.id, p.display_name, p.affiliation, p.job_title, p.orcid, m.role, m.title,
         p.atlas_researcher_id
  from public.memberships m
  join public.profiles p on p.id = m.user_id
  join public.programs g on g.id = m.program_id and g.status = 'listed'
  where m.status = 'active' and m.listed and (p_program is null or m.program_id = p_program)
  order by m.program_id, (m.role = 'lead') desc, p.display_name;
$$;

-- Counts for the program list. No personal data.
create or replace function public.program_stats()
returns table (program_id text, leads int, members int, public_items int)
language sql stable security definer set search_path = '' as $$
  select g.id,
         (select count(*)::int from public.memberships m where m.program_id = g.id and m.status = 'active' and m.role = 'lead'),
         (select count(*)::int from public.memberships m where m.program_id = g.id and m.status = 'active'),
         (select count(*)::int from public.shared_items i where i.program_id = g.id and i.status = 'published' and i.visibility = 'public')
  from public.programs g where g.status = 'listed';
$$;

-- For leads: everyone who asked to join or is on the team, with the email they signed in with.
create or replace function public.program_roster(p_program text)
returns table (user_id uuid, display_name text, affiliation text, job_title text, orcid text, email text,
               role public.program_role, title text, status public.membership_status, listed boolean,
               message text, created_at timestamptz, decided_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_review(p_program) then
    raise exception 'Only a program lead can see the roster';
  end if;
  return query
    select p.id, p.display_name, p.affiliation, p.job_title, p.orcid, u.email::text,
           m.role, m.title, m.status, m.listed, m.message, m.created_at, m.decided_at
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    join auth.users u on u.id = m.user_id
    where m.program_id = p_program
    order by (m.status = 'requested') desc, (m.role = 'lead') desc, p.display_name;
end $$;

-- For admins: programs whose first lead is waiting for approval, and proposed programs.
create or replace function public.admin_queue()
returns table (kind text, program_id text, program_name text, user_id uuid, display_name text,
               affiliation text, email text, message text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  return query
    select 'lead-request', m.program_id, g.name, p.id, p.display_name, p.affiliation, u.email::text, m.message, m.created_at
    from public.memberships m
    join public.programs g on g.id = m.program_id
    join public.profiles p on p.id = m.user_id
    join auth.users u on u.id = m.user_id
    where m.status = 'requested' and m.role = 'lead'
    union all
    select 'proposed-program', g.id, g.name, p.id, p.display_name, p.affiliation, u.email::text, null, g.created_at
    from public.programs g
    left join public.profiles p on p.id = g.created_by
    left join auth.users u on u.id = g.created_by
    where g.status = 'proposed'
    order by 9;
end $$;

-- Grants for the functions: invites and rosters need a signed-in person.
revoke all on function public.create_invite(text, public.program_role, text, text, int, int) from public, anon;
revoke all on function public.redeem_invite(text) from public, anon;
revoke all on function public.program_roster(text) from public, anon;
revoke all on function public.admin_queue() from public, anon;
grant execute on function public.create_invite(text, public.program_role, text, text, int, int) to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;
grant execute on function public.program_roster(text) to authenticated;
grant execute on function public.admin_queue() to authenticated;
grant execute on function public.peek_invite(text), public.public_team(text), public.program_stats() to anon, authenticated;

-- ---------- Open export ----------
-- Everything published publicly, with its licence, consent flag and graph links. The site's
-- export script reads this view; filter on training_consent before training a model.
create or replace view public.open_items with (security_invoker = true) as
  select i.id, i.program_id, g.name as program_name, g.atlas_project_id, i.kind, i.title, i.summary,
         i.doi, i.url, i.year, i.authors, i.venue, i.tags, i.outcome_domain, i.finding, i.event_date,
         i.author_name, i.author_affiliation, i.license, i.training_consent, i.origin,
         i.published_at, i.updated_at,
         coalesce((select jsonb_agg(jsonb_build_object('node', l.node_id, 'relation', l.relation, 'label', l.label)
                                    order by l.node_id)
                   from public.item_links l where l.item_id = i.id), '[]'::jsonb) as links
  from public.shared_items i
  join public.programs g on g.id = i.program_id
  where i.status = 'published' and i.visibility = 'public' and g.status = 'listed';
grant select on public.open_items to anon, authenticated;

-- ---------- File attachments ----------
-- Private bucket; files live under <program_id>/<item_id>/<file name>. Members read and
-- upload; anyone can read a file attached to a publicly published item.
insert into storage.buckets (id, name, public, file_size_limit)
values ('program-files', 'program-files', false, 26214400)
on conflict (id) do update set file_size_limit = excluded.file_size_limit;

drop policy if exists "program files: members read" on storage.objects;
create policy "program files: members read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'program-files' and (
    private.is_member((storage.foldername(name))[1])
    or private.is_admin()
    or exists (select 1 from public.shared_items i
               where i.status = 'published' and i.visibility = 'public'
                 and i.attachments @> jsonb_build_array(jsonb_build_object('path', name)))));
drop policy if exists "program files: members upload" on storage.objects;
create policy "program files: members upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'program-files' and private.is_member((storage.foldername(name))[1]));
drop policy if exists "program files: uploader or lead deletes" on storage.objects;
create policy "program files: uploader or lead deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'program-files' and (owner_id = (select auth.uid())::text
         or private.can_review((storage.foldername(name))[1])));
