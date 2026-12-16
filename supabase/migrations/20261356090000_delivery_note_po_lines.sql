-- Delivery note lines point at the client PO line they deliver
-- (Alfred 2026-12-16: the quote can be for 1 t-shirt, the client PO for 412
-- pieces, and the first delivery 20 pieces; the delivery note must show what
-- the PO ordered, what was already delivered and what goes on this delivery).
--
-- * line_items.po_line_id  the id of the client PO line (inside
--                          client_purchase_orders.line_items) that a delivery
--                          note line delivers. Blank for every other line.
--
-- "Already delivered" for a PO line = the quantities on the lines of the other
-- delivery notes against that PO (archived notes left out). The app warns, and
-- does not block, when a delivery goes over what the PO has left.
--
-- Access: no new table. line_items keeps its policies (and the finalised
-- invoice lock, which only covers invoice lines). The PO line id is plain
-- text, as in client_po_drawdowns.po_line_id.
-- Changes to existing data: none. Safe to re-run. Run after
-- 20261330100000_delivery_note_po_invoice_link.sql.
--
-- To reverse:
--   drop index if exists public.line_items_po_line_idx;
--   alter table public.line_items drop column if exists po_line_id;

set client_min_messages = warning;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'delivery_notes' and column_name = 'client_po_id'
  ) then
    raise exception 'Run delivery note PO and invoice link (20261330100000) first.';
  end if;
end $$;

alter table public.line_items
  add column if not exists po_line_id text;

comment on column public.line_items.po_line_id is
  'The client PO line (client_purchase_orders.line_items[].id) this delivery note line delivers; null for other lines.';

create index if not exists line_items_po_line_idx
  on public.line_items (po_line_id) where po_line_id is not null;

notify pgrst, 'reload schema';
