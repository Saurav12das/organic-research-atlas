-- Organic Research Atlas, live upgrade, step 1b: what account approval will decide for each
-- existing account, and what changes for them. Read-only. It shows email addresses: keep the
-- output private (do not paste it into chats, issues or the repository).
--   psql "$ATLAS_DB" -f supabase/live-upgrade/1b-accounts-preview.sql > accounts-preview.txt
-- or paste it into the SQL editor.
--
-- The rule (migration 20261218, run once, only where an account has no status yet):
--   approved  an atlas admin (profiles.is_admin, or the address is on private.admin_emails),
--             or an active member of at least one program
--   waiting   everyone else; their requests are kept and wait for the account review
select
  u.email,
  p.display_name,
  p.created_at::date as signed_up,
  p.is_admin,
  exists (select 1 from private.admin_emails a where lower(a.email) = lower(u.email)) as on_admin_list,
  coalesce((select string_agg(m.program_id || ' (' || m.role || ')', ', ' order by m.program_id)
            from public.memberships m where m.user_id = p.id and m.status = 'active'), '') as active_in,
  coalesce((select string_agg(m.program_id || ' (' || m.role || ')', ', ' order by m.program_id)
            from public.memberships m where m.user_id = p.id and m.status = 'requested'), '') as asked_to_join,
  (select count(*) from public.shared_items i where i.author_id = p.id) as items_written,
  (select count(*) from public.programs g where g.created_by = p.id and g.status = 'proposed') as programs_proposed,
  coalesce(to_jsonb(p) ->> 'account_status', '') as status_now,
  case
    when to_jsonb(p) ->> 'account_status' is not null then 'unchanged (already has a status)'
    when p.is_admin or exists (select 1 from private.admin_emails a where lower(a.email) = lower(u.email)) then 'approved: atlas admin'
    when exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'active') then 'approved: active member'
    else 'waiting for an admin'
  end as after_upgrade,
  case
    when to_jsonb(p) ->> 'account_status' is not null then ''
    when p.is_admin or exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'active') then
      case when not p.is_admin and exists (select 1 from private.admin_emails a where lower(a.email) = lower(u.email))
           then 'approved, but not an admin until profiles.is_admin is set (step 3)' else 'nothing changes' end
    when exists (select 1 from private.admin_emails a where lower(a.email) = lower(u.email))
      then 'approved, but not an admin until profiles.is_admin is set (step 3)'
    else concat_ws('; ',
      'keeps reading everything public and can still ask to join',
      case when exists (select 1 from public.memberships m where m.user_id = p.id and m.status = 'requested' and m.role = 'lead')
           then 'a lead request waits until an admin approves the account first' end,
      case when (select count(*) from public.shared_items i where i.author_id = p.id) > 0
           then 'cannot edit or delete the items they wrote until approved (the items stay as they are)' end,
      case when exists (select 1 from public.programs g where g.created_by = p.id and g.status = 'proposed')
           then 'their proposed program stays proposed; they cannot propose more until approved' end)
  end as what_changes
from public.profiles p
join auth.users u on u.id = p.id
order by 12, p.created_at;
