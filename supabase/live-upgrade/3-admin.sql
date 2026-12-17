-- Organic Research Atlas, live upgrade, step 3: make your existing account an atlas admin.
-- Run it in the SQL editor (or psql) before step 4. Put your own sign-in address in place of
-- you@your-institute.org on the line marked below. Never commit a real address to the
-- repository: it lives only in the database.
--
-- What it does: adds the address to private.admin_emails (so it stays an admin, and is approved,
-- whatever happens to the profile) and sets profiles.is_admin on that account. The account must
-- already exist (create it on the site first). Running it twice changes nothing.
do $$
declare
  addr text := lower(trim('you@your-institute.org'));  -- <- your sign-in address
  who uuid;
begin
  if addr = 'you@your-institute.org' then
    raise exception 'Put your own sign-in address in place of you@your-institute.org';
  end if;
  select id into who from auth.users where lower(email) = addr;
  if who is null then
    raise exception 'No account signs in with %. Create it on the site first, then run this again.', addr;
  end if;
  insert into private.admin_emails (email) values (addr) on conflict do nothing;
  update public.profiles set is_admin = true where id = who;
  if not found then
    raise exception 'The account % has no profile row; see the README (accounts without a profile)', addr;
  end if;
end $$;

-- The atlas admins now (expect your address).
select u.email, p.display_name, p.is_admin
from public.profiles p join auth.users u on u.id = p.id
where p.is_admin
order by u.email;
