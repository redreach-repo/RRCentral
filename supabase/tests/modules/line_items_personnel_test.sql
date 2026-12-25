-- Invoice lines carry the nominated person (20261349090000_line_items_personnel.sql):
-- backfill by unambiguous name, credit notes too, saving from the app, removing
-- a person keeps the line, and access per role stays as line_items has it.
begin;
\ir _fixtures.sql

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('8c000000-0000-4000-8000-000000000001', 'Backfill Client Ltd', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;
insert into public.service_contracts (id, client_id, title, start_date, contract_number) values
  ('8d000000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000001', 'Outsourced work', '2026-11-01', 'FZC-OW-2026-0301');
insert into public.contract_personnel (id, contract_id, full_legal_name, assignment_start) values
  ('8e000000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', 'Jane Q Doe', '2026-11-01'),
  ('8e000000-0000-4000-8000-000000000002', '8d000000-0000-4000-8000-000000000001', 'Sam (Ali) Roe', '2026-11-01'),
  -- Two people with one name: their lines stay unlinked.
  ('8e000000-0000-4000-8000-000000000003', '8d000000-0000-4000-8000-000000000001', 'Twin Name', '2026-11-01'),
  ('8e000000-0000-4000-8000-000000000004', '8d000000-0000-4000-8000-000000000001', 'Twin Name', '2026-11-02');

insert into public.invoices (id, client, reference_number, date, description, amount, status, payment_status, tenant_id,
                             service_contract_id, service_period_start, service_period_end) values
  ('8a000000-0000-4000-8000-000000000001', 'Backfill Client Ltd', 'RR-03-26301', '2026-11-30', 'Services', 40000, 'Sent', 'Pending',
   'a0000000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30');
update public.invoices set finalised_at = now() - interval '1 hour' where id = '8a000000-0000-4000-8000-000000000001';
-- Remove the column first, so the lines are "older" lines without it.
alter table public.line_items drop column if exists personnel_id;
insert into public.line_items (id, doc_type, reference, line_no, description, qty, unit_price, amount, vat_amount, line_total) values
  ('8f000000-0000-4000-8000-000000000001', 'Invoice', 'RR-03-26301', 1, 'Jane Q Doe, Growth Specialist: Services, Nov 2026', 1, 15000, 15000, 750, 15750),
  ('8f000000-0000-4000-8000-000000000002', 'Invoice', 'RR-03-26301', 2, 'SAM  (ALI) ROE: Analyst', 1, 9000, 9000, 450, 9450),
  ('8f000000-0000-4000-8000-000000000003', 'Invoice', 'RR-03-26301', 3, 'Twin Name, Driver', 1, 1000, 1000, 50, 1050),
  ('8f000000-0000-4000-8000-000000000004', 'Invoice', 'RR-03-26301', 4, 'Jane Q Doerr, Other person', 1, 100, 100, 5, 105),
  ('8f000000-0000-4000-8000-000000000005', 'Invoice', 'RR-03-26301', 5, 'Monthly fixed fee', 1, 14900, 14900, 745, 15645);
insert into public.invoices (id, client, date, description, amount, document_kind, credits_invoice_id, credit_reason_code)
values ('8b000000-0000-4000-8000-000000000001', 'Backfill Client Ltd', '2026-12-05', 'Credit for 2 days', -1050, 'credit_note',
        '8a000000-0000-4000-8000-000000000001', 'other');
insert into public.line_items (id, doc_type, reference, line_no, description, qty, unit_price, amount, vat_amount, line_total)
select '8f000000-0000-4000-8000-000000000006', 'Invoice', reference_number, 1, 'Jane Q Doe, Growth Specialist: 2 days', 1, -1000, -1000, -50, -1050
  from public.invoices where id = '8b000000-0000-4000-8000-000000000001';

\ir ../../migrations/20261349090000_line_items_personnel.sql
\ir ../../migrations/20261349090000_line_items_personnel.sql
set client_min_messages = notice;

select pg_temp.expect(
  (select personnel_id = '8e000000-0000-4000-8000-000000000001' from public.line_items where id = '8f000000-0000-4000-8000-000000000001'),
  'an older line is linked to the person whose name starts it');
select pg_temp.expect(
  (select personnel_id = '8e000000-0000-4000-8000-000000000002' from public.line_items where id = '8f000000-0000-4000-8000-000000000002'),
  'names with brackets, other case and spacing, and a colon still match');
select pg_temp.expect(
  (select personnel_id is null from public.line_items where id = '8f000000-0000-4000-8000-000000000003'),
  'two people with the same name: the line stays unlinked');
select pg_temp.expect(
  (select personnel_id is null from public.line_items where id = '8f000000-0000-4000-8000-000000000004'),
  'a longer name is not a match');
select pg_temp.expect(
  (select personnel_id is null from public.line_items where id = '8f000000-0000-4000-8000-000000000005'),
  'other lines stay blank');
select pg_temp.expect(
  (select personnel_id = '8e000000-0000-4000-8000-000000000001' from public.line_items where id = '8f000000-0000-4000-8000-000000000006'),
  'a credit note line is linked through the invoice it credits');

------------------------------------------------------------
-- saving from the app
------------------------------------------------------------
insert into public.invoices (id, client, reference_number, date, description, amount, status, payment_status, tenant_id, service_contract_id)
values ('8a000000-0000-4000-8000-000000000002', 'Backfill Client Ltd', 'INV-DRAFT-301', '2026-12-31', 'Draft', 15750, 'Draft', 'Pending',
        'a0000000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000001');

select pg_temp.login('manager');
insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price, personnel_id)
values ('Invoice', 'INV-DRAFT-301', 1, 'Reworded line for December', 1, 15000, '8e000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select count(*) from public.line_items where reference = 'INV-DRAFT-301' and personnel_id = '8e000000-0000-4000-8000-000000000001') = 1,
  'manager saves a line linked to a person');
select pg_temp.expect(pg_temp.fails($q$
  update public.line_items set personnel_id = '8e000000-0000-4000-8000-000000000002'
  where id = '8f000000-0000-4000-8000-000000000001'$q$),
  'a finalised invoice''s line link cannot be changed from the app');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price, personnel_id)
  values ('Invoice', 'INV-DRAFT-301', 2, 'viewer', 1, 1, '8e000000-0000-4000-8000-000000000001')$q$),
  'viewer cannot add linked lines');
reset role;

select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.line_items where personnel_id is not null) = 0, 'staff sees no linked lines');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.line_items where reference like 'RR-03-263%') = 0,
  'another company sees none of these lines');
reset role;

------------------------------------------------------------
-- removing a nominated person keeps the lines
------------------------------------------------------------
delete from public.contract_personnel_terms where personnel_id = '8e000000-0000-4000-8000-000000000002';
delete from public.contract_personnel where id = '8e000000-0000-4000-8000-000000000002';
select pg_temp.expect(
  (select personnel_id is null and amount = 9000 from public.line_items where id = '8f000000-0000-4000-8000-000000000002'),
  'removing the person clears the link and keeps the line');

rollback;
