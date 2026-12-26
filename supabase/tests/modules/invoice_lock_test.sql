-- Finalised invoice lock and credit notes (20261347090000_invoice_lock_credit_notes.sql).
begin;
\ir _fixtures.sql
\ir ../../migrations/20261347090000_invoice_lock_credit_notes.sql
set client_min_messages = notice;

-- Fixtures (as the owner, so not locked): a tax invoice finalised an hour ago,
-- one finalised just now, and a draft.
insert into public.invoices (id, client, reference_number, date, description, amount, status, payment_status, tenant_id) values
  ('7a000000-0000-4000-8000-000000000001', 'CTRM Next Ltd', 'RR-03-26101', '2026-11-30', 'Services under Consultancy Agreement', 15750, 'Sent', 'Pending', 'a0000000-0000-4000-8000-000000000001'),
  ('7a000000-0000-4000-8000-000000000002', 'CTRM Next Ltd', 'RR-03-26102', '2026-11-30', 'Fresh', 1050, 'Sent', 'Pending', 'a0000000-0000-4000-8000-000000000001'),
  ('7a000000-0000-4000-8000-000000000003', 'CTRM Next Ltd', 'INV-DRAFT-1', '2026-11-30', 'Draft', 500, 'Draft', 'Pending', 'a0000000-0000-4000-8000-000000000001');
update public.invoices set finalised_at = now() - interval '1 hour' where id = '7a000000-0000-4000-8000-000000000001';
insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price, amount, vat_amount, line_total)
values ('Invoice', 'RR-03-26101', 1, 'Jane Q Doe, Growth Specialist', 1, 15000, 15000, 750, 15750);

select pg_temp.expect((select finalised_at is not null from public.invoices where id = '7a000000-0000-4000-8000-000000000002'),
  'an invoice with an RR number is finalised');
select pg_temp.expect((select finalised_at is null from public.invoices where id = '7a000000-0000-4000-8000-000000000003'),
  'a draft reference is not finalised');

------------------------------------------------------------
-- manager: locked content, allowed status and payment
------------------------------------------------------------
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set amount = 1 where id = '7a000000-0000-4000-8000-000000000001'$q$),
  'a finalised invoice amount cannot change');
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set description = 'changed' where id = '7a000000-0000-4000-8000-000000000001'$q$),
  'nor its description');
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set reference_number = 'RR-03-26199' where id = '7a000000-0000-4000-8000-000000000001'$q$),
  'nor its number');
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set status = 'Cancelled' where id = '7a000000-0000-4000-8000-000000000001'$q$),
  'it cannot be cancelled');
delete from public.invoices where id = '7a000000-0000-4000-8000-000000000001';
select pg_temp.expect((select count(*) from public.invoices where id = '7a000000-0000-4000-8000-000000000001') = 1,
  'it is not deleted');
select pg_temp.expect(pg_temp.fails($q$
  update public.line_items set unit_price = 1 where reference = 'RR-03-26101'$q$),
  'its lines cannot change');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.line_items (doc_type, reference, description, qty, unit_price) values ('Invoice', 'RR-03-26101', 'extra', 1, 1)$q$),
  'no lines can be added');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.line_items where reference = 'RR-03-26101'$q$),
  'no lines can be removed');
update public.invoices set payment_status = 'Partial', status = 'Awarded', updated_at = now()
 where id = '7a000000-0000-4000-8000-000000000001';
select pg_temp.expect((select payment_status = 'Partial' and status = 'Awarded' from public.invoices where id = '7a000000-0000-4000-8000-000000000001'),
  'payment status and status still change');
update public.invoices set finalised_at = null where id = '7a000000-0000-4000-8000-000000000001';
select pg_temp.expect((select finalised_at is not null from public.invoices where id = '7a000000-0000-4000-8000-000000000001'),
  'finalised cannot be undone');
-- Within 10 minutes the save that gave the number can still finish.
update public.invoices set description = 'Fresh, lines added' where id = '7a000000-0000-4000-8000-000000000002';
insert into public.line_items (doc_type, reference, description, qty, unit_price) values ('Invoice', 'RR-03-26102', 'Line', 1, 1000);
select pg_temp.expect((select description = 'Fresh, lines added' from public.invoices where id = '7a000000-0000-4000-8000-000000000002'),
  'a just finalised invoice finishes saving');
update public.invoices set amount = 999 where id = '7a000000-0000-4000-8000-000000000003';
select pg_temp.expect((select amount = 999 from public.invoices where id = '7a000000-0000-4000-8000-000000000003'),
  'drafts stay editable');

------------------------------------------------------------
-- credit notes
------------------------------------------------------------
insert into public.invoices (id, client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
values ('7b000000-0000-4000-8000-000000000001', 'CTRM Next Ltd', '2026-12-05', 'Credit for 1 day', -525, 'credit_note',
        '7a000000-0000-4000-8000-000000000001', 'other');
select pg_temp.expect(
  (select reference_number = 'CN-2026-0001' and finalised_at is not null and payment_status = 'Credit'
     from public.invoices where id = '7b000000-0000-4000-8000-000000000001'),
  'a credit note gets the next CN number and is finalised');
insert into public.invoices (id, client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
values ('7b000000-0000-4000-8000-000000000002', 'CTRM Next Ltd', '2026-12-06', 'Second', -225, 'credit_note',
        '7a000000-0000-4000-8000-000000000001', 'other');
select pg_temp.expect((select reference_number = 'CN-2026-0002' from public.invoices where id = '7b000000-0000-4000-8000-000000000002'),
  'credit note numbers run in sequence');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
  values ('CTRM Next Ltd', '2026-12-06', 'Too much', -15001, 'credit_note', '7a000000-0000-4000-8000-000000000001', 'other')$q$),
  'credits can never be more than the invoice');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
  values ('CTRM Next Ltd', '2026-12-06', 'Positive', 10, 'credit_note', '7a000000-0000-4000-8000-000000000001', 'other')$q$),
  'a credit note amount is negative');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
  values ('CTRM Next Ltd', '2026-12-06', 'On a draft', -1, 'credit_note', '7a000000-0000-4000-8000-000000000003', 'other')$q$),
  'a draft cannot take a credit note');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, date, description, amount, credits_invoice_id)
  values ('CTRM Next Ltd', '2026-12-06', 'Sneaky', 1, '7a000000-0000-4000-8000-000000000001')$q$),
  'only credit notes point at another invoice');
reset role;

------------------------------------------------------------
-- other roles and the owner
------------------------------------------------------------
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set amount = 2 where id = '7a000000-0000-4000-8000-000000000001'$q$),
  'admins are locked out too');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.invoices where id = '7a000000-0000-4000-8000-000000000001'$q$),
  'not even an admin can delete a finalised invoice');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
  values ('x', '2026-12-06', 'viewer', -1, 'credit_note', '7a000000-0000-4000-8000-000000000001', 'other')$q$),
  'viewers cannot issue credit notes');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
  values ('x', '2026-12-06', 'other company', -1, 'credit_note', '7a000000-0000-4000-8000-000000000001', 'other')$q$),
  'another company cannot credit our invoice');
reset role;

-- The owner in the SQL editor is not blocked (maintenance).
update public.invoices set notes = 'owner fix' where id = '7a000000-0000-4000-8000-000000000001';
select pg_temp.expect((select notes = 'owner fix' from public.invoices where id = '7a000000-0000-4000-8000-000000000001'),
  'the owner can still fix data in the SQL editor');

rollback;
