-- STEP 2. First create the four logins in Supabase > Authentication > Users > Add user
-- (tick "Auto Confirm User"). Then put the same emails below and click Run.
-- To replace a person: create the new login, change the email here and run it again with the full list.
-- The old login for that code is blocked automatically.
with team(email, code, role) as (values
  ('somnath@example.com',    'SP01', 'sales'),
  ('management@example.com', 'SP02', 'admin'),
  ('ajeet@example.com',      'SP03', 'sales'),
  ('service@example.com',    'SP04', 'sales')
), saved as (
  insert into public.members (user_id, company_id, sales_code, role)
  select u.id, c.id, t.code, t.role
  from team t join auth.users u on lower(u.email) = lower(t.email)
  cross join (select id from public.companies where name = 'Medad Bahri') c
  on conflict (user_id) do update set company_id = excluded.company_id,
    sales_code = excluded.sales_code, role = excluded.role
  returning user_id, company_id, sales_code, active
), replaced as (
  -- When a code gets a new working login, the old login for that code is blocked.
  update public.members m set active = false
  where m.active and m.user_id not in (select user_id from saved)
    and exists (select 1 from saved s where s.active and s.company_id = m.company_id and s.sales_code = m.sales_code)
  returning m.user_id
)
select t.code, t.email, t.role,
  case when s.user_id is null then 'NO LOGIN FOUND: check the email in Authentication > Users'
       when not s.active then 'BLOCKED' else 'Ready' end as status
from team t left join auth.users u on lower(u.email) = lower(t.email) left join saved s on s.user_id = u.id
order by t.code;
