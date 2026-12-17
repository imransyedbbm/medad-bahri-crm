-- UPGRADE: several items on one quotation.
-- Paste all of this into Supabase > SQL Editor and click Run. Existing jobs are kept,
-- and their equipment, product and quantity become the first item.
-- Safe to run again. If it shows an error, nothing has been changed.
begin;
alter table public.jobs add column if not exists items jsonb not null default '[]'::jsonb;

create or replace function private.sync_items() returns trigger language plpgsql set search_path = '' as $$
declare it jsonb; priced int := 0; n int; total numeric := 0; q numeric; p numeric; from_old boolean;
begin
  if new.items is null or jsonb_typeof(new.items) <> 'array' then new.items := '[]'::jsonb; end if;

  -- A page or file that only knows one item per job still works: its fields become the item.
  if tg_op = 'INSERT' then
    from_old := jsonb_array_length(new.items) = 0;
  else
    from_old := new.items = old.items and jsonb_array_length(old.items) <= 1
      and (new.equipment, new.product, new.quantity) is distinct from (old.equipment, old.product, old.quantity);
  end if;
  if from_old then
    if coalesce(btrim(new.equipment), '') = '' and coalesce(btrim(new.product), '') = '' and new.quantity is null then
      new.items := '[]'::jsonb;
    else
      new.items := jsonb_build_array(jsonb_build_object(
        'equipment', coalesce(nullif(btrim(new.equipment), ''), 'Others'), 'product', new.product, 'quantity', new.quantity,
        'unit_price', case when tg_op = 'UPDATE' then old.items -> 0 -> 'unit_price' end));
    end if;
  end if;

  n := jsonb_array_length(new.items);
  if n > 50 then raise exception 'A job can have up to 50 items.'; end if;
  for it in select value from jsonb_array_elements(new.items) loop
    if jsonb_typeof(it) <> 'object' or coalesce(btrim(it ->> 'equipment'), '') = '' then
      raise exception 'Choose the equipment for every item.';
    end if;
    q := (it ->> 'quantity')::numeric;
    p := (it ->> 'unit_price')::numeric;
    if q < 0 or p < 0 then raise exception 'Item quantity and price cannot be negative.'; end if;
    if p is not null then
      if q is null then raise exception 'Enter a quantity for every item that has a price.'; end if;
      priced := priced + 1;
      total := total + q * p;
    end if;
  end loop;
  -- With a price on every item, the job value is their total.
  if n > 0 and priced = n then new.value_sar := round(total, 2); end if;

  -- The single-item columns always mirror the first item.
  new.equipment := new.items -> 0 ->> 'equipment';
  new.product := new.items -> 0 ->> 'product';
  new.quantity := (new.items -> 0 ->> 'quantity')::numeric;
  return new;
end $$;

-- Named to run before the existing before_job trigger, so the invoice amount sees the new total.
drop trigger if exists a_sync_items on public.jobs;
create trigger a_sync_items before insert or update on public.jobs for each row execute function private.sync_items();

-- Move existing equipment into items, without filling the change history.
alter table public.jobs disable trigger log_job;
update public.jobs set items = jsonb_build_array(jsonb_build_object(
    'equipment', coalesce(nullif(btrim(equipment), ''), 'Others'), 'product', product, 'quantity', quantity, 'unit_price', null))
  where items = '[]'::jsonb and (coalesce(btrim(equipment), '') <> '' or coalesce(btrim(product), '') <> '' or quantity is not null);
alter table public.jobs enable trigger log_job;
notify pgrst, 'reload schema';
commit;
