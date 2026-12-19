-- UPGRADE: Supplier PO becomes its own stage, between PO received and Delivery.
-- Paste all of this into Supabase > SQL Editor and click Run. Jobs are kept. Safe to run again.
begin;
alter table public.jobs add column if not exists supplier_po boolean, add column if not exists supplier_po_no text,
  add column if not exists supplier_po_date date;

-- No means not raised. Otherwise a supplier PO number or date means it has been raised. Once raised it gets a date, today if none is entered.
create or replace function private.supplier_po() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.supplier_po is false then
    new.supplier_po_date := null;   -- No always wins
  elsif new.supplier_po or new.supplier_po_date is not null or coalesce(btrim(new.supplier_po_no), '') <> '' then
    new.supplier_po := true;
    new.supplier_po_date := coalesce(new.supplier_po_date, (now() at time zone 'Asia/Riyadh')::date);
  else
    new.supplier_po_date := null;
  end if;
  return new;
end $$;
drop trigger if exists a0_supplier_po on public.jobs;
create trigger a0_supplier_po before insert or update on public.jobs for each row execute function private.supplier_po();

alter table public.jobs disable trigger log_job;
update public.jobs set supplier_po_date = coalesce(po_date, (now() at time zone 'Asia/Riyadh')::date)
  where supplier_po and supplier_po_date is null;

alter table public.jobs drop column if exists stage;
alter table public.jobs add column stage int generated always as (case
    when payment_date is not null then 8 when invoice_date is not null then 7
    when completed_date is not null then 6 when installation_date is not null then 5
    when delivery_date is not null then 4 when supplier_po_date is not null then 3
    when po_date is not null then 2 when quote_date is not null then 1 else 0 end) stored;
alter table public.jobs enable trigger log_job;
notify pgrst, 'reload schema';
commit;
select stage, count(*) from public.jobs group by stage order by stage;
