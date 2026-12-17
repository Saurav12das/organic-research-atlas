-- Organic Research Atlas: site accounts are approved by an atlas admin
-- ------------------------------------------------------------------------------------------
-- Applies on top of 20261217000000_program_workspaces.sql. Safe to run more than once, and
-- safe to run again after that file (setup.sql runs both, in order).
--
-- What changes
--   Every account has an account_status: pending, approved or rejected. New accounts start
--   pending, except addresses on private.admin_emails, which are approved at once. An atlas
--   admin approves or rejects them (public.review_account), separately from program lead and
--   join requests.
--
--   Until an account is approved it has no member rights anywhere: the checks every policy
--   uses (is_member, is_lead, shares_program) are false for it, so it cannot read team items
--   or files, share, upload, invite, review or propose programs. It can still read everything
--   a visitor can, edit its own profile (including a note for the admin), and ask to join or
--   lead a program; the request waits, and an active role cannot be given to it until the
--   account is approved. A pending account that accepts an invite link joins the program, but
--   the membership does nothing until the account is approved. A rejected account cannot ask
--   to join or accept invites. Leaving a program is always possible.
--
--   Public content is untouched: visitors and pending accounts read published public items,
--   files on them, listed programs and public teams exactly as before. Items an account
--   published stay published if the account is later rejected (a program lead reviewed them);
--   a lead or admin can archive them. Rejected and pending people are left out of public team
--   lists and program counts.
--
-- Accounts that existed before this migration (backfilled once, where the status is empty)
--   approved   atlas admins (is_admin, or an address on private.admin_emails), and anyone who
--              was already an active member of a program: an admin or a lead approved them,
--              or they accepted a lead's invite
--   pending    everyone else, including people whose only membership is a request that is
--              still waiting; their requests are kept and appear next to the account request
-- ------------------------------------------------------------------------------------------

do $$ begin
  create type public.account_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

alter table public.profiles
  add column if not exists account_status public.account_status,
  add column if not exists access_note text,
  add column if not exists account_reviewed_by uuid references public.profiles (id) on delete set null,
  add column if not exists account_reviewed_at timestamptz,
  add column if not exists account_review_note text;
do $$ begin
  alter table public.profiles add constraint profiles_access_note_length check (char_length(access_note) <= 600);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_review_note_length check (char_length(account_review_note) <= 600);
exception when duplicate_object then null; end $$;

-- Existing accounts, once (see the header).
update public.profiles p set
  account_status = case
    when p.is_admin
      or exists (select 1 from auth.users u join private.admin_emails a on lower(a.email) = lower(u.email) where u.id = p.id)
      or exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'active')
    then 'approved'::public.account_status else 'pending'::public.account_status end,
  account_reviewed_at = case
    when p.is_admin
      or exists (select 1 from auth.users u join private.admin_emails a on lower(a.email) = lower(u.email) where u.id = p.id)
      or exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'active')
    then now() end,
  account_review_note = case
    when p.is_admin
      or exists (select 1 from auth.users u join private.admin_emails a on lower(a.email) = lower(u.email) where u.id = p.id)
    then 'Approved automatically when account approval was introduced: atlas admin.'
    when exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'active')
    then 'Approved automatically when account approval was introduced: already an active program member.'
    end
where p.account_status is null;
alter table public.profiles alter column account_status set default 'pending';
alter table public.profiles alter column account_status set not null;
create index if not exists profiles_account_status_idx on public.profiles (account_status, created_at);

-- ---------- Helpers ----------
-- The signed-in person's account is approved (admins always are).
create or replace function private.is_approved() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin or p.account_status = 'approved'
                   from public.profiles p where p.id = (select auth.uid())), false);
$$;

-- Someone else's account is approved. Used inside checked functions and triggers only.
create or replace function private.user_approved(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin or p.account_status = 'approved'
                   from public.profiles p where p.id = p_user), false);
$$;

-- Member rights now need an approved account; every policy that uses these follows.
create or replace function private.is_member(p_program text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_approved() and exists (
    select 1 from public.memberships m
    where m.program_id = p_program and m.user_id = (select auth.uid()) and m.status = 'active');
$$;

create or replace function private.is_lead(p_program text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_approved() and exists (
    select 1 from public.memberships m
    where m.program_id = p_program and m.user_id = (select auth.uid())
      and m.status = 'active' and m.role = 'lead');
$$;

create or replace function private.shares_program(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_approved() and exists (
    select 1 from public.memberships a
    join public.memberships b on a.program_id = b.program_id
    where a.user_id = (select auth.uid()) and a.status = 'active'
      and b.user_id = p_user and b.status = 'active');
$$;

revoke all on function private.is_approved(), private.user_approved(uuid) from public;
grant execute on function private.is_approved() to anon, authenticated;

-- ---------- Triggers ----------
-- New accounts start pending unless the address is on the admin list. The sign-up form can
-- pass a note for the admin as access_note.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  admin boolean := exists (select 1 from private.admin_emails a where lower(a.email) = lower(new.email));
begin
  insert into public.profiles (id, display_name, affiliation, access_note, is_admin,
                               account_status, account_reviewed_at, account_review_note)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), ''), 120),
    left(nullif(trim(new.raw_user_meta_data ->> 'affiliation'), ''), 200),
    left(nullif(trim(new.raw_user_meta_data ->> 'access_note'), ''), 600),
    admin,
    case when admin then 'approved'::public.account_status else 'pending'::public.account_status end,
    case when admin then now() end,
    case when admin then 'Approved automatically: on the atlas admin list.' end
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- Only an admin (through review_account) changes admin rights, the account's status or its
-- review. An admin is always approved.
create or replace function private.guard_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null and not private.is_admin()
     and current_setting('atlas.trusted', true) is distinct from 'on' then
    if new.is_admin is distinct from old.is_admin
       or new.atlas_researcher_id is distinct from old.atlas_researcher_id
       or new.account_status is distinct from old.account_status
       or new.account_reviewed_by is distinct from old.account_reviewed_by
       or new.account_reviewed_at is distinct from old.account_reviewed_at
       or new.account_review_note is distinct from old.account_review_note then
      raise exception 'Only an atlas admin can change admin rights, account approval or researcher links';
    end if;
  end if;
  if new.is_admin and new.account_status <> 'approved' then
    new.account_status := 'approved';
    new.account_reviewed_at := coalesce(new.account_reviewed_at, now());
  end if;
  new.updated_at := now();
  return new;
end $$;

-- As before (see the first migration), plus: an active role needs an approved account, and a
-- rejected account cannot ask to join.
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
      if exists (select 1 from public.profiles p where p.id = actor and p.account_status = 'rejected') then
        raise exception 'This account was not approved, so it cannot join programs';
      end if;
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
    if new.status = 'active' and not private.user_approved(new.user_id) then
      raise exception 'This person''s site account is waiting for an atlas admin. Approve the account first.';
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
    if new.status = 'active' and old.status is distinct from 'active' and not private.user_approved(new.user_id) then
      raise exception 'This person''s site account is waiting for an atlas admin. Approve the account first.';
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
  if new.status = 'requested' and old.status is distinct from 'requested'
     and exists (select 1 from public.profiles p where p.id = actor and p.account_status = 'rejected') then
    raise exception 'This account was not approved, so it cannot join programs';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------- Policies that act on a person's own rows ----------
-- Authors keep their rights only while their account is approved; leads and admins as before.
drop policy if exists "programs: propose" on public.programs;
create policy "programs: propose" on public.programs for insert to authenticated
  with check ((status = 'proposed' and created_by = (select auth.uid()) and private.is_approved()) or private.is_admin());

drop policy if exists "items: author or lead edits" on public.shared_items;
create policy "items: author or lead edits" on public.shared_items for update to authenticated
  using ((author_id = (select auth.uid()) and private.is_approved()) or private.can_review(program_id))
  with check ((author_id = (select auth.uid()) and private.is_approved()) or private.can_review(program_id));
drop policy if exists "items: author or lead deletes" on public.shared_items;
create policy "items: author or lead deletes" on public.shared_items for delete to authenticated
  using ((author_id = (select auth.uid()) and private.is_approved()) or private.can_review(program_id));

drop policy if exists "links: author or lead writes" on public.item_links;
create policy "links: author or lead writes" on public.item_links for insert to authenticated
  with check (exists (select 1 from public.shared_items i where i.id = item_id
                      and ((i.author_id = (select auth.uid()) and private.is_approved()) or private.can_review(i.program_id))));
drop policy if exists "links: author or lead deletes" on public.item_links;
create policy "links: author or lead deletes" on public.item_links for delete to authenticated
  using (exists (select 1 from public.shared_items i where i.id = item_id
                 and ((i.author_id = (select auth.uid()) and private.is_approved()) or private.can_review(i.program_id))));

drop policy if exists "program files: uploader or lead deletes" on storage.objects;
create policy "program files: uploader or lead deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'program-files' and ((owner_id = (select auth.uid())::text and private.is_approved())
         or private.can_review((storage.foldername(name))[1])));

-- A person may write a note for the admin who reviews their account.
grant update (display_name, affiliation, job_title, orcid, website, bio, training_consent_default, access_note)
  on public.profiles to authenticated;

-- ---------- Functions ----------
-- Invites: a pending account joins (the membership waits on the account); a rejected one cannot.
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
  if exists (select 1 from public.profiles p where p.id = me and p.account_status = 'rejected') then
    raise exception 'This account was not approved, so it cannot accept invites';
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

-- Public team lists and counts include approved accounts only.
create or replace function public.public_team(p_program text default null)
returns table (program_id text, user_id uuid, display_name text, affiliation text, job_title text,
               orcid text, role public.program_role, title text, atlas_researcher_id text)
language sql stable security definer set search_path = '' as $$
  select m.program_id, p.id, p.display_name, p.affiliation, p.job_title, p.orcid, m.role, m.title,
         p.atlas_researcher_id
  from public.memberships m
  join public.profiles p on p.id = m.user_id and (p.account_status = 'approved' or p.is_admin)
  join public.programs g on g.id = m.program_id and g.status = 'listed'
  where m.status = 'active' and m.listed and (p_program is null or m.program_id = p_program)
  order by m.program_id, (m.role = 'lead') desc, p.display_name;
$$;

create or replace function public.program_stats()
returns table (program_id text, leads int, members int, public_items int)
language sql stable security definer set search_path = '' as $$
  select g.id,
         (select count(*)::int from public.memberships m join public.profiles p on p.id = m.user_id
           where m.program_id = g.id and m.status = 'active' and m.role = 'lead' and (p.account_status = 'approved' or p.is_admin)),
         (select count(*)::int from public.memberships m join public.profiles p on p.id = m.user_id
           where m.program_id = g.id and m.status = 'active' and (p.account_status = 'approved' or p.is_admin)),
         (select count(*)::int from public.shared_items i where i.program_id = g.id and i.status = 'published' and i.visibility = 'public')
  from public.programs g where g.status = 'listed';
$$;

-- For admins: accounts by status (all when p_status is null), with what is known about each
-- person and every program they asked to join or joined.
create or replace function public.admin_accounts(p_status public.account_status default 'pending')
returns table (user_id uuid, email text, email_confirmed_at timestamptz, signed_up_at timestamptz,
               last_sign_in_at timestamptz, display_name text, affiliation text, job_title text,
               orcid text, website text, access_note text, account_status public.account_status,
               is_admin boolean, reviewed_by_name text, reviewed_at timestamptz, review_note text,
               programs jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  return query
    select p.id, u.email::text, u.email_confirmed_at, u.created_at, u.last_sign_in_at,
           p.display_name, p.affiliation, p.job_title, p.orcid, p.website, p.access_note,
           p.account_status, p.is_admin, r.display_name, p.account_reviewed_at, p.account_review_note,
           coalesce((select jsonb_agg(jsonb_build_object(
                       'program_id', m.program_id, 'program_name', g.name, 'role', m.role,
                       'status', m.status, 'title', m.title, 'message', m.message,
                       'decided_by', d.display_name, 'created_at', m.created_at)
                       order by m.created_at)
                     from public.memberships m
                     join public.programs g on g.id = m.program_id
                     left join public.profiles d on d.id = m.decided_by
                     where m.user_id = p.id), '[]'::jsonb)
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.profiles r on r.id = p.account_reviewed_by
    where p_status is null or p.account_status = p_status
    order by (p.account_status = 'pending') desc, u.created_at desc;
end $$;

-- For admins: approve, reject, or put an account back to pending. Not your own, not an admin's.
create or replace function public.review_account(p_user uuid, p_status public.account_status, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  if p_user = me then
    raise exception 'You cannot review your own account';
  end if;
  if exists (select 1 from public.profiles p where p.id = p_user and p.is_admin) then
    raise exception 'Atlas admins are always approved; remove admin rights in the SQL editor first';
  end if;
  update public.profiles
     set account_status = p_status,
         account_reviewed_by = case when p_status = 'pending' then null else me end,
         account_reviewed_at = case when p_status = 'pending' then null else now() end,
         account_review_note = left(nullif(trim(p_note), ''), 600)
   where id = p_user;
  if not found then
    raise exception 'No such account';
  end if;
end $$;

-- For the admin link on the Programs page: how much is waiting.
create or replace function public.admin_counts()
returns table (pending_accounts int, lead_requests int, proposed_programs int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  return query select
    (select count(*)::int from public.profiles p where p.account_status = 'pending'),
    (select count(*)::int from public.memberships m where m.status = 'requested' and m.role = 'lead'),
    (select count(*)::int from public.programs g where g.status = 'proposed');
end $$;

-- Account status of people the caller may review: anyone for an admin; for a lead, the people
-- with a membership in a program they lead; and always oneself.
create or replace function public.account_states(p_users uuid[])
returns table (user_id uuid, account_status public.account_status)
language sql stable security definer set search_path = '' as $$
  select p.id, case when p.is_admin then 'approved'::public.account_status else p.account_status end
  from public.profiles p
  where p.id = any (p_users)
    and (p.id = (select auth.uid())
         or private.is_admin()
         or exists (select 1 from public.memberships m
                    where m.user_id = p.id and private.can_review(m.program_id)));
$$;

revoke all on function public.admin_accounts(public.account_status), public.review_account(uuid, public.account_status, text),
  public.admin_counts(), public.account_states(uuid[]) from public, anon;
grant execute on function public.admin_accounts(public.account_status), public.review_account(uuid, public.account_status, text),
  public.admin_counts(), public.account_states(uuid[]) to authenticated;
