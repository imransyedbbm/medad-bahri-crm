-- UPGRADE: reports, stock analysis, targets, unpaid invoices and renewals.
-- Paste all of this into Supabase > SQL Editor and click Run. Existing jobs are kept.
-- Safe to run again. If it shows an error, nothing has been changed.
begin;
alter table public.jobs
  add column if not exists invoice_amount numeric(14,2) check (invoice_amount >= 0),
  add column if not exists invoice_due_date date,
  add column if not exists lost_date date,
  add column if not exists amc_due_date date,
  add column if not exists gmdss_due_date date,
  add column if not exists vdr_due_date date,
  add column if not exists ais_due_date date;

create or replace function private.before_job() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.company_id := old.company_id;
    new.created_at := old.created_at;
    -- A revised quote or invoice date keeps the same number of days unless a new end date was entered.
    if new.quote_date is distinct from old.quote_date and new.quote_valid_until is not distinct from old.quote_valid_until then
      new.quote_valid_until := new.quote_date + coalesce(old.quote_valid_until - old.quote_date, 30);
    end if;
    if new.invoice_date is distinct from old.invoice_date and new.invoice_due_date is not distinct from old.invoice_due_date then
      new.invoice_due_date := new.invoice_date + coalesce(old.invoice_due_date - old.invoice_date, 30);
    end if;
  end if;
  if greatest(new.inquiry_date, new.quote_date, new.po_date, new.delivery_date, new.installation_date,
              new.completed_date, new.invoice_date, new.payment_date) > current_date + 1 then
    raise exception 'Step dates cannot be in the future. Enter a date once the step has happened.';
  end if;
  if new.quote_date is not null and new.quote_valid_until is null then
    new.quote_valid_until := new.quote_date + 30;
  end if;
  if new.invoice_date is not null then
    new.invoice_due_date := coalesce(new.invoice_due_date, new.invoice_date + 30);
    new.invoice_amount := coalesce(new.invoice_amount, new.value_sar);
  end if;
  if new.lost then
    new.lost_date := coalesce(new.lost_date, (now() at time zone 'Asia/Riyadh')::date);
  else
    new.lost_date := null;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

-- Fill in the new fields for jobs that were already invoiced or lost.
update public.jobs set lost_date = (updated_at at time zone 'Asia/Riyadh')::date where lost and lost_date is null;
update public.jobs set invoice_due_date = invoice_date + 30
  where invoice_date is not null and (invoice_due_date is null or invoice_amount is null);

create table if not exists public.targets (
  company_id uuid not null default private.my_company(),
  sales_code text not null,
  monthly_sar numeric(14,2) not null check (monthly_sar >= 0),
  primary key (company_id, sales_code),
  foreign key (company_id, sales_code) references public.sales_codes(company_id, code)
);
alter table public.targets enable row level security;
revoke all on public.targets from anon, authenticated;
grant select, insert, update on public.targets to authenticated;

-- Management sets targets. Each salesperson sees only their own.
drop policy if exists read_targets on public.targets;
drop policy if exists add_targets on public.targets;
drop policy if exists edit_targets on public.targets;
create policy read_targets on public.targets for select to authenticated
  using (company_id = (select private.my_company()) and ((select private.is_admin()) or sales_code = (select private.my_code())));
create policy add_targets on public.targets for insert to authenticated
  with check (company_id = (select private.my_company()) and (select private.is_admin()));
create policy edit_targets on public.targets for update to authenticated
  using (company_id = (select private.my_company()) and (select private.is_admin()))
  with check (company_id = (select private.my_company()) and (select private.is_admin()));
notify pgrst, 'reload schema';
commit;
