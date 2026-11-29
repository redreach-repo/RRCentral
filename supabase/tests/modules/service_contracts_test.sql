-- Service contracts (20261343090000_service_contracts.sql + 20261344090000_service_contract_details.sql). One access check
-- per role, the invoice link, Sales locked to their clients, client merge,
-- another company and the AI connector.
begin;
\ir _fixtures.sql

-- Locked Sales: no "see company money" switch, so they only reach their clients.
delete from public.user_permissions
where user_id = (select id from public.app_users where email = 'mt-sales@redreach.ae');

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('5c000000-0000-4000-8000-000000000001', 'Gulf Advisory LLC', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('5c000000-0000-4000-8000-000000000002', 'Sales Own Client LLC', 'mt-sales@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('5c000000-0000-4000-8000-000000000003', 'Old Name Advisory', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('5c000000-0000-4000-8000-000000000009', 'Tenant B Client', 'mt-admin@demo-b.test', 'b0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

-- Re-running the migration keeps working.
\ir ../../migrations/20261343090000_service_contracts.sql
\ir ../../migrations/20261344090000_service_contract_details.sql
set client_min_messages = notice;

------------------------------------------------------------
-- manager: add a contract; tenant and who come from the database
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.service_contracts (id, client_id, title, contract_type, start_date, fee_amount, tenant_id, created_by,
                                      document_url, invoice_line, contract_number, currency, contract_date, payment_days)
values ('5d000000-0000-4000-8000-000000000001', '5c000000-0000-4000-8000-000000000001', '  Monthly consultancy  ',
        'consultancy', '2026-09-01', 12000, 'b0000000-0000-4000-8000-000000000001', 'forged@example.com',
        'https://drive.google.com/file/d/abc', 'Business consultancy services', ' FZC-CA-2026-0001 ', 'usd',
        '2026-09-01', 30);
select pg_temp.expect(
  (select title = 'Monthly consultancy' and tenant_id = 'a0000000-0000-4000-8000-000000000001'
          and created_by = 'mt-manager@redreach.ae' and status = 'active' and billing_cycle = 'monthly'
          and currency = 'USD' and vat_mode = 'standard' and contract_number = 'FZC-CA-2026-0001'
     from public.service_contracts where id = '5d000000-0000-4000-8000-000000000001'),
  'manager adds a contract; tenant from the client, who from the session');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, end_date)
  values ('5c000000-0000-4000-8000-000000000001', 'Backwards', '2026-10-01', '2026-09-01')$q$),
  'end date cannot be before the start');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date)
  values ('5c000000-0000-4000-8000-000000000001', '   ', '2026-10-01')$q$),
  'a contract needs a title');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, contract_type)
  values ('5c000000-0000-4000-8000-000000000001', 'Odd', '2026-10-01', 'trading')$q$),
  'only the known contract types');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, contract_number)
  values ('5c000000-0000-4000-8000-000000000001', 'Same number', '2026-10-01', 'fzc-ca-2026-0001')$q$),
  'contract numbers are never reused');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, currency)
  values ('5c000000-0000-4000-8000-000000000001', 'Bad currency', '2026-10-01', 'dollars')$q$),
  'currency is a 3 letter code');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, fee_amount)
  values ('5c000000-0000-4000-8000-000000000001', 'Negative', '2026-10-01', -1)$q$),
  'fee cannot be negative');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, document_url)
  values ('5c000000-0000-4000-8000-000000000001', 'Bad link', '2026-10-01', 'javascript:alert(1)')$q$),
  'the agreement link must be a web link');
insert into public.service_contracts (id, client_id, title, contract_type, start_date, fee_amount)
values ('5d000000-0000-4000-8000-000000000003', '5c000000-0000-4000-8000-000000000003', 'Outsourced bookkeeping',
        'outsourced', '2026-10-01', 3000);
reset role;

------------------------------------------------------------
-- admin: change; created_by cannot be rewritten
------------------------------------------------------------
select pg_temp.login('admin');
update public.service_contracts set fee_amount = 12500, created_by = 'someone@else.com'
where id = '5d000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select fee_amount = 12500 and created_by = 'mt-manager@redreach.ae'
     from public.service_contracts where id = '5d000000-0000-4000-8000-000000000001'),
  'admin changes the fee; created_by stays');
reset role;

------------------------------------------------------------
-- invoices: link to a contract and a month
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.invoices (id, client, reference_number, created_by, amount, date, service_contract_id)
values ('5e000000-0000-4000-8000-000000000001', 'Gulf Advisory LLC', 'INV-DRAFT-5001', 'mt-manager@redreach.ae',
        13125, '2026-11-30', '5d000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select service_period_start = '2026-11-01' and service_period_end = '2026-11-30'
          and client_id = '5c000000-0000-4000-8000-000000000001'
     from public.invoices where id = '5e000000-0000-4000-8000-000000000001'),
  'period defaults to the invoice date''s calendar month; client follows the contract');
update public.invoices set service_period_start = '2026-10-15', service_period_end = '2026-11-14'
where id = '5e000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select service_period_start = '2026-10-15' and service_period_end = '2026-11-14'
     from public.invoices where id = '5e000000-0000-4000-8000-000000000001'),
  'a picked period is kept as given');
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set service_period_start = '2026-11-30', service_period_end = '2026-11-01'
  where id = '5e000000-0000-4000-8000-000000000001'$q$),
  'a period cannot end before it starts');
update public.invoices set service_contract_id = null where id = '5e000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select service_period_start is null and service_period_end is null
     from public.invoices where id = '5e000000-0000-4000-8000-000000000001'),
  'unlinking clears the period');
update public.invoices set service_contract_id = '5d000000-0000-4000-8000-000000000001',
       service_period_start = '2026-11-01', service_period_end = '2026-11-30'
where id = '5e000000-0000-4000-8000-000000000001';
select pg_temp.expect(pg_temp.fails($q$
  update public.invoices set service_contract_id = '5d000000-0000-4000-8000-0000000000ff'
  where id = '5e000000-0000-4000-8000-000000000001'$q$),
  'an unknown contract cannot be linked');
-- An invoice with no contract is untouched.
insert into public.invoices (id, client, reference_number, created_by, amount, date)
values ('5e000000-0000-4000-8000-000000000002', 'Gulf Advisory LLC', 'INV-DRAFT-5002', 'mt-manager@redreach.ae', 100, '2026-11-30');
select pg_temp.expect(
  (select service_contract_id is null and service_period_start is null from public.invoices where id = '5e000000-0000-4000-8000-000000000002'),
  'ordinary invoices have no contract');
-- Managers can delete for good; the invoice keeps, unlinked.
insert into public.service_contracts (id, client_id, title, start_date)
values ('5d000000-0000-4000-8000-000000000004', '5c000000-0000-4000-8000-000000000001', 'Short trial', '2026-11-01');
update public.invoices set service_contract_id = '5d000000-0000-4000-8000-000000000004'
where id = '5e000000-0000-4000-8000-000000000002';
delete from public.service_contracts where id = '5d000000-0000-4000-8000-000000000004';
select pg_temp.expect(
  (select service_contract_id is null from public.invoices where id = '5e000000-0000-4000-8000-000000000002'),
  'manager deletes a contract; its invoice stays, unlinked');
reset role;

------------------------------------------------------------
-- sales (locked to their own clients)
------------------------------------------------------------
select pg_temp.login('sales');
select pg_temp.expect(
  (select count(*) from public.service_contracts where id::text like '5d000000%') = 0,
  'locked sales sees no contracts of other people''s clients');
insert into public.service_contracts (id, client_id, title, contract_type, start_date, fee_amount)
values ('5d000000-0000-4000-8000-000000000002', '5c000000-0000-4000-8000-000000000002', 'Marketing retainer',
        'marketing', '2026-11-01', 8000);
select pg_temp.expect(
  (select count(*) from public.service_contracts where id = '5d000000-0000-4000-8000-000000000002') = 1,
  'sales adds a contract for their own client');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date)
  values ('5c000000-0000-4000-8000-000000000001', 'Not mine', '2026-11-01')$q$),
  'sales cannot add a contract for someone else''s client');
insert into public.invoices (id, client, reference_number, created_by, amount, date, service_contract_id)
values ('5e000000-0000-4000-8000-000000000003', 'Sales Own Client LLC', 'INV-DRAFT-5003', 'mt-sales@redreach.ae',
        8400, '2026-11-30', '5d000000-0000-4000-8000-000000000002');
select pg_temp.expect(
  (select service_period_start = '2026-11-01' from public.invoices where id = '5e000000-0000-4000-8000-000000000003'),
  'sales raises an invoice against their client''s contract');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.invoices (client, reference_number, created_by, amount, service_contract_id)
  values ('Sales Own Client LLC', 'INV-DRAFT-5004', 'mt-sales@redreach.ae', 1, '5d000000-0000-4000-8000-000000000001')$q$),
  'sales cannot link an invoice to a contract they cannot see');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.service_contracts where id = '5d000000-0000-4000-8000-000000000002'$q$)
  or (select count(*) from public.service_contracts where id = '5d000000-0000-4000-8000-000000000002') = 1,
  'sales cannot delete a contract for good');
update public.service_contracts set deleted_at = now() where id = '5d000000-0000-4000-8000-000000000002';
select pg_temp.expect(
  (select deleted_at is not null from public.service_contracts where id = '5d000000-0000-4000-8000-000000000002'),
  'sales archives their own contract');
reset role;

------------------------------------------------------------
-- staff, viewer, stranger, another company
------------------------------------------------------------
select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.service_contracts) = 0, 'staff sees no contracts (no money)');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date)
  values ('5c000000-0000-4000-8000-000000000001', 'Staff try', '2026-11-01')$q$),
  'staff cannot add a contract');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.service_contracts where id::text like '5d000000%') = 3, 'viewer reads contracts');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date)
  values ('5c000000-0000-4000-8000-000000000001', 'Viewer try', '2026-11-01')$q$),
  'viewer cannot add a contract');
update public.service_contracts set fee_amount = 1 where id = '5d000000-0000-4000-8000-000000000001';
reset role;
select pg_temp.expect(
  (select fee_amount = 12500 from public.service_contracts where id = '5d000000-0000-4000-8000-000000000001'),
  'viewer cannot change a contract');

select pg_temp.login('stranger');
select pg_temp.expect((select count(*) from public.service_contracts) = 0, 'a stranger sees nothing');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.service_contracts where id::text like '5d000000%') = 0,
  'another company sees none of our contracts');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date)
  values ('5c000000-0000-4000-8000-000000000001', 'Cross tenant', '2026-11-01')$q$),
  'another company cannot add a contract on our client');
reset role;

------------------------------------------------------------
-- client merge: contracts follow the client kept, and go back on undo
------------------------------------------------------------
update public.clients set merged_into = '5c000000-0000-4000-8000-000000000001', deleted_at = now()
where id = '5c000000-0000-4000-8000-000000000003';
select pg_temp.expect(
  (select client_id = '5c000000-0000-4000-8000-000000000001' and merged_from_client_id = '5c000000-0000-4000-8000-000000000003'
     from public.service_contracts where id = '5d000000-0000-4000-8000-000000000003'),
  'merging moves the contract to the client kept');
update public.clients set merged_into = null, deleted_at = null where id = '5c000000-0000-4000-8000-000000000003';
select pg_temp.expect(
  (select client_id = '5c000000-0000-4000-8000-000000000003' and merged_from_client_id is null
     from public.service_contracts where id = '5d000000-0000-4000-8000-000000000003'),
  'undoing the merge moves it back');

------------------------------------------------------------
-- Upgrade from the first version: reference and month are carried over
------------------------------------------------------------
insert into public.service_contracts (id, client_id, title, start_date, reference)
values ('5d000000-0000-4000-8000-000000000009', '5c000000-0000-4000-8000-000000000001', 'Old style', '2026-08-01', 'OLD-0009');
insert into public.invoices (id, client, reference_number, created_by, amount, date, service_contract_id)
values ('5e000000-0000-4000-8000-000000000009', 'Gulf Advisory LLC', 'INV-DRAFT-5009', 'mt-manager@redreach.ae', 1,
        '2026-08-31', '5d000000-0000-4000-8000-000000000009');
update public.invoices set service_period = '2026-08-01', service_period_start = null, service_period_end = null
where id = '5e000000-0000-4000-8000-000000000009';
alter table public.invoices disable trigger rr_service_contract_invoice_check;
update public.invoices set service_period_start = null, service_period_end = null
where id = '5e000000-0000-4000-8000-000000000009';
alter table public.invoices enable trigger rr_service_contract_invoice_check;
set client_min_messages = warning;
\ir ../../migrations/20261344090000_service_contract_details.sql
set client_min_messages = notice;
select pg_temp.expect(
  (select contract_number = 'OLD-0009' from public.service_contracts where id = '5d000000-0000-4000-8000-000000000009'),
  'upgrade copies the old reference into the contract number');
select pg_temp.expect(
  (select service_period_start = '2026-08-01' and service_period_end = '2026-08-31'
     from public.invoices where id = '5e000000-0000-4000-8000-000000000009'),
  'upgrade turns the old month into a billing period');

------------------------------------------------------------
-- AI connector: never writes
------------------------------------------------------------
select pg_temp.expect(
  exists (select 1 from pg_policies where tablename = 'service_contracts' and policyname = 'AI never writes service contracts')
  or to_regprocedure('public.rr_mcp_key_id()') is null,
  'AI connector keys cannot write contracts');

rollback;
