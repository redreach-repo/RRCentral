-- Invoice lines that bill a nominated person carry the person's id
-- (Alfred 2026-11-29: HR shows what was invoiced for each employee's work).
--
-- * line_items.personnel_id  the nominated person (contract_personnel) the line
--                            bills; blank for every other line. The invoice
--                            form fills it when it adds one line per person
--                            from a service contract; credit notes copy it from
--                            the line they credit.
--
-- Until now the service history matched lines to a person by the name at the
-- start of the description, which breaks if the line is reworded. Lines with
-- an id are now matched by id; older lines are given their id below when the
-- name match is unambiguous.
--
-- Access: no new table. line_items keeps its policies and the finalised
-- invoice lock (20261347090000). The backfill runs from the SQL editor, which
-- the lock does not block; it only fills the new blank column.
-- Removing a nominated person clears the id; the line stays.
-- Safe to re-run. Run after 20261345090000_contract_personnel.sql and
-- 20261347090000_invoice_lock_credit_notes.sql.
--
-- To reverse:
--   drop index if exists public.line_items_personnel_idx;
--   alter table public.line_items drop column if exists personnel_id;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.contract_personnel') is null then
    raise exception 'Run contract personnel (20261345090000) first.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'invoices' and column_name = 'credits_invoice_id'
  ) then
    raise exception 'Run invoice lock and credit notes (20261347090000) first.';
  end if;
end $$;

alter table public.line_items
  add column if not exists personnel_id uuid references public.contract_personnel (id) on delete set null;

comment on column public.line_items.personnel_id is
  'The nominated person (contract_personnel) this invoice line bills; null for other lines.';

create index if not exists line_items_personnel_idx
  on public.line_items (personnel_id) where personnel_id is not null;

-- Older lines: "<full legal name>, ..." or "<full legal name>: ..." on an
-- invoice (or a credit note on an invoice) of the person's contract. Only
-- where exactly one person on that contract matches.
with inv as (
  select i.reference_number as ref,
         coalesce(i.service_contract_id, o.service_contract_id) as contract_id
    from public.invoices i
    left join public.invoices o on o.id = i.credits_invoice_id
   where coalesce(i.service_contract_id, o.service_contract_id) is not null
),
candidates as (
  select l.id as line_id, p.id as personnel_id
    from public.line_items l
    join inv on inv.ref = l.reference
    join public.contract_personnel p on p.contract_id = inv.contract_id
   where l.doc_type = 'Invoice'
     and l.personnel_id is null
     and lower(regexp_replace(trim(l.description), '\s+', ' ', 'g'))
         ~ ('^' || regexp_replace(lower(p.full_legal_name), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '\s*[,:]')
),
single as (
  select line_id, min(personnel_id::text)::uuid as personnel_id
    from candidates
   group by line_id
  having count(*) = 1
)
update public.line_items l
   set personnel_id = s.personnel_id
  from single s
 where l.id = s.line_id and l.personnel_id is null;

notify pgrst, 'reload schema';
