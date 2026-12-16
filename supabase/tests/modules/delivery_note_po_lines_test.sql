-- Delivery note lines point at the client PO line they deliver
-- (20261356090000_delivery_note_po_lines.sql): the column is there and safe to
-- re-run, earlier deliveries add up per PO line the way the app reads them,
-- and access per role stays as line_items has it.
begin;
\ir _fixtures.sql

\ir ../../migrations/20261356090000_delivery_note_po_lines.sql
\ir ../../migrations/20261356090000_delivery_note_po_lines.sql
set client_min_messages = notice;

select pg_temp.expect(
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'line_items' and column_name = 'po_line_id'),
  'line_items.po_line_id exists after running the migration twice');

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('9c000000-0000-4000-8000-000000000001', 'Tee Client LLC', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;
-- The PO: 412 t-shirts (the quote was for 1).
insert into public.client_purchase_orders (id, po_number, amount, client_id, tenant_id, line_items) values
  ('9a000000-0000-4000-8000-000000000001', 'PO-TEE-412', 4120, '9c000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000001',
   '[{"id":"tee","description":"T-shirt, printed","quantity":412,"unit":"pcs","unit_price":10,"amount":4120}]'::jsonb);

------------------------------------------------------------
-- saving from the app, per role
------------------------------------------------------------
select pg_temp.login('sales');
insert into public.delivery_notes (id, client, reference_number, date, quote_ref, status, client_po_id)
values ('9d000000-0000-4000-8000-000000000001', 'Tee Client LLC', 'DN-01-26901', '2026-12-16', 'RR-01-26900', 'Issued',
        '9a000000-0000-4000-8000-000000000001');
insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price, po_line_id)
values ('DeliveryNote', 'DN-01-26901', 1, 'T-shirt, printed', 20, 0, 'tee');
select pg_temp.expect(
  (select count(*) from public.line_items where reference = 'DN-01-26901' and po_line_id = 'tee' and qty = 20) = 1,
  'sales saves a delivery note line of 20 against the PO line');
reset role;

select pg_temp.login('manager');
insert into public.delivery_notes (id, client, reference_number, date, quote_ref, status, client_po_id)
values ('9d000000-0000-4000-8000-000000000002', 'Tee Client LLC', 'DN-01-26902', '2026-12-20', 'RR-01-26900', 'Delivered',
        '9a000000-0000-4000-8000-000000000001'),
       ('9d000000-0000-4000-8000-000000000003', 'Tee Client LLC', 'DN-01-26903', '2026-12-21', 'RR-01-26900', 'Draft',
        '9a000000-0000-4000-8000-000000000001');
insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price, po_line_id)
values ('DeliveryNote', 'DN-01-26902', 1, 'T-shirt, printed', 150, 0, 'tee'),
       ('DeliveryNote', 'DN-01-26903', 1, 'T-shirt, printed', 500, 0, 'tee');
-- What the app reads for "already delivered" when editing DN-01-26903:
-- other notes of the PO, not drafts, lines with a PO line.
select pg_temp.expect(
  (select sum(l.qty) from public.line_items l
     join public.delivery_notes d on d.reference_number = l.reference
    where l.doc_type = 'DeliveryNote' and d.client_po_id = '9a000000-0000-4000-8000-000000000001'
      and d.reference_number <> 'DN-01-26903' and d.status <> 'Draft' and l.po_line_id = 'tee') = 170,
  'manager: 20 + 150 already delivered of 412');
-- Going over the PO is allowed (the app warns, the database does not block).
select pg_temp.expect(
  (select qty from public.line_items where reference = 'DN-01-26903') = 500,
  'a delivery over the PO balance still saves');
reset role;

select pg_temp.login('admin');
update public.line_items set po_line_id = null where reference = 'DN-01-26903';
select pg_temp.expect(
  (select po_line_id is null from public.line_items where reference = 'DN-01-26903'),
  'admin can unlink a line from the PO line');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price, po_line_id)
  values ('DeliveryNote', 'DN-01-26901', 2, 'viewer', 1, 0, 'tee')$q$),
  'viewer cannot add delivery note lines');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.line_items where reference like 'DN-01-269%') = 0,
  'another company sees none of these lines');
reset role;

rollback;
