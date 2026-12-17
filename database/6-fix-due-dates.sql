-- FIX: a due date or validity date that you typed is kept when the invoice or quotation date is added later.
-- Paste all of this into Supabase > SQL Editor and click Run. It changes no existing jobs. Safe to run again.
create or replace function private.before_job() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.company_id := old.company_id;
    new.created_at := old.created_at;
    -- A revised quote or invoice date keeps the same number of days unless a new end date was entered.
    if old.quote_date is not null and new.quote_date is distinct from old.quote_date and new.quote_valid_until is not distinct from old.quote_valid_until then
      new.quote_valid_until := new.quote_date + coalesce(old.quote_valid_until - old.quote_date, 30);
    end if;
    if old.invoice_date is not null and new.invoice_date is distinct from old.invoice_date and new.invoice_due_date is not distinct from old.invoice_due_date then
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
