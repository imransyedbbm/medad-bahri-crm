-- Adds Supplier PO initiated (yes/no) and Supplier PO no. to every job. Safe to run again.
alter table public.jobs add column if not exists supplier_po boolean, add column if not exists supplier_po_no text;
notify pgrst, 'reload schema';
