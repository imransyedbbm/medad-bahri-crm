-- Use this when someone leaves. Change the email and click Run.
-- You must see one row with active = false. No row means nobody was blocked: check the email.
-- To unblock someone, change false to true.
update public.members m set active = false
from auth.users u
where u.id = m.user_id and lower(u.email) = lower('person@example.com')
returning u.email, m.sales_code, m.active;
