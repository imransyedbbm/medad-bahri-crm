-- STEP 1. Paste all of this into Supabase > SQL Editor and click Run. Run it once only.
begin;
create schema if not exists private;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null
);
create table public.sales_codes (
  company_id uuid not null references public.companies(id),
  code text not null,
  name text not null,
  primary key (company_id, code)
);
-- One row per login. role: 'admin' sees everything, 'sales' sees only their own code.
create table public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  company_id uuid not null,
  sales_code text not null,
  role text not null check (role in ('admin','sales')),
  active boolean not null default true,
  foreign key (company_id, sales_code) references public.sales_codes(company_id, code)
);

create function private.my_company() returns uuid language sql stable security definer set search_path = '' as
$$ select company_id from public.members where user_id = auth.uid() and active $$;
create function private.my_code() returns text language sql stable security definer set search_path = '' as
$$ select sales_code from public.members where user_id = auth.uid() and active $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where user_id = auth.uid() and active and role = 'admin') $$;

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default private.my_company(),
  sales_code text not null default private.my_code(),
  job_no text,
  client text not null check (btrim(client) <> ''),
  vessel text, port text, contact_name text, contact_phone text,
  equipment text, product text,
  quantity numeric check (quantity >= 0),
  value_sar numeric(14,2) not null default 0 check (value_sar >= 0),
  inquiry_date date not null default current_date,
  quote_no text, quote_date date, quote_valid_until date,
  po_no text, po_date date,
  delivery_date date, installation_date date, completed_date date,
  invoice_no text, invoice_date date, payment_date date,
  lost boolean not null default false,
  lost_reason text,
  follow_up_date date,
  notes text,
  -- The stage always follows the latest step that has a date, so the two can never disagree.
  stage int generated always as (case
    when payment_date is not null then 7 when invoice_date is not null then 6
    when completed_date is not null then 5 when installation_date is not null then 4
    when delivery_date is not null then 3 when po_date is not null then 2
    when quote_date is not null then 1 else 0 end) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, sales_code) references public.sales_codes(company_id, code),
  constraint quote_needs_number check (quote_date is null or btrim(coalesce(quote_no,'')) <> ''),
  constraint po_needs_number check (po_date is null or btrim(coalesce(po_no,'')) <> ''),
  constraint invoice_needs_number check (invoice_date is null or btrim(coalesce(invoice_no,'')) <> ''),
  constraint lost_needs_reason check (not lost or btrim(coalesce(lost_reason,'')) <> '')
);
create index on public.jobs (company_id, sales_code);

create table public.job_history (
  id bigint generated always as identity primary key,
  job_id uuid not null,
  company_id uuid not null,
  changed_at timestamptz not null default now(),
  changed_by text not null,
  changed_by_user uuid,
  action text not null,
  changes jsonb
);
create index on public.job_history (job_id);

create function private.before_job() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.company_id := old.company_id;
    new.created_at := old.created_at;
    -- A revised quote keeps the same validity length unless a new end date was entered.
    if new.quote_date is distinct from old.quote_date and new.quote_valid_until is not distinct from old.quote_valid_until then
      new.quote_valid_until := new.quote_date + coalesce(old.quote_valid_until - old.quote_date, 30);
    end if;
  end if;
  if greatest(new.inquiry_date, new.quote_date, new.po_date, new.delivery_date, new.installation_date,
              new.completed_date, new.invoice_date, new.payment_date) > current_date + 1 then
    raise exception 'Step dates cannot be in the future. Enter a date once the step has happened.';
  end if;
  if new.quote_date is not null and new.quote_valid_until is null then
    new.quote_valid_until := new.quote_date + 30;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger before_job before insert or update on public.jobs for each row execute function private.before_job();

create function private.log_job() returns trigger language plpgsql security definer set search_path = '' as $$
declare who text; diff jsonb; r public.jobs;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select s.name into who from public.members m
    join public.sales_codes s on s.company_id = m.company_id and s.code = m.sales_code
    where m.user_id = auth.uid();
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_array(to_jsonb(old) -> n.key, n.value)) into diff
      from jsonb_each(to_jsonb(new)) n
      where n.key <> 'updated_at' and n.value is distinct from to_jsonb(old) -> n.key;
    if diff is null then return null; end if;
  elsif tg_op = 'DELETE' then diff := to_jsonb(old);
  end if;
  insert into public.job_history (job_id, company_id, changed_by, changed_by_user, action, changes)
    values (r.id, r.company_id, coalesce(who, 'Database owner'), auth.uid(), lower(tg_op), diff);
  return null;
end $$;
create trigger log_job after insert or update or delete on public.jobs for each row execute function private.log_job();

-- Privacy rules, enforced by the database whatever the web page does.
alter table public.companies enable row level security;
alter table public.sales_codes enable row level security;
alter table public.members enable row level security;
alter table public.jobs enable row level security;
alter table public.job_history enable row level security;

revoke all on public.companies, public.sales_codes, public.members, public.jobs, public.job_history from anon, authenticated;
grant select on public.companies, public.sales_codes, public.members, public.job_history to authenticated;
grant select, insert, update, delete on public.jobs to authenticated;
revoke all on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function private.my_company(), private.my_code(), private.is_admin() to authenticated;

create policy own_company on public.companies for select to authenticated using (id = (select private.my_company()));
create policy own_company on public.sales_codes for select to authenticated using (company_id = (select private.my_company()));
create policy own_login on public.members for select to authenticated using (user_id = (select auth.uid()));

create policy read_jobs on public.jobs for select to authenticated
  using (company_id = (select private.my_company()) and ((select private.is_admin()) or sales_code = (select private.my_code())));
create policy add_jobs on public.jobs for insert to authenticated
  with check (company_id = (select private.my_company()) and ((select private.is_admin()) or sales_code = (select private.my_code())));
create policy edit_jobs on public.jobs for update to authenticated
  using (company_id = (select private.my_company()) and ((select private.is_admin()) or sales_code = (select private.my_code())))
  with check (company_id = (select private.my_company()) and ((select private.is_admin()) or sales_code = (select private.my_code())));
create policy delete_jobs on public.jobs for delete to authenticated
  using (company_id = (select private.my_company()) and (select private.is_admin()));
create policy read_history on public.job_history for select to authenticated
  using (company_id = (select private.my_company()) and ((select private.is_admin()) or exists (select 1 from public.jobs j where j.id = job_id)));

with c as (insert into public.companies (name) values ('Medad Bahri') returning id)
insert into public.sales_codes (company_id, code, name)
select c.id, v.code, v.name from c, (values
  ('SP01','Somnath W'), ('SP02','Management'), ('SP03','Ajeet S'), ('SP04','Service')) v(code, name);
commit;
