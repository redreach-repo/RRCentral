-- Document vault (20261362090000_document_vault.sql): sales collateral by
-- role, locked Sales see only their own clients' contracts, end_date.
begin;
\ir _fixtures.sql

-- Locked Sales (no "see company money" switch).
delete from public.user_permissions
where user_id = (select id from public.app_users where email = 'mt-sales@redreach.ae');

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('8c000000-0000-4000-8000-000000000001', 'Sales Own Vault LLC', 'mt-sales@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('8c000000-0000-4000-8000-000000000002', 'Someone Else Vault LLC', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

insert into public.legal_documents (id, title, doc_type, company_name, party_name, status, created_by, tenant_id) values
  ('8d000000-0000-4000-8000-000000000001', 'Own NDA', 'nda', 'Sales Own Vault LLC', 'Ali', 'signed', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('8d000000-0000-4000-8000-000000000002', 'Other MSA', 'service_agreement', 'Someone Else Vault LLC', 'Huda', 'signed', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001');
insert into public.contract_obligations (id, company_name, legal_document_id, title) values
  ('8e000000-0000-4000-8000-000000000001', 'Someone Else Vault LLC', '8d000000-0000-4000-8000-000000000002', 'Quarterly report');

\ir ../../migrations/20261362090000_document_vault.sql
\ir ../../migrations/20261362090000_document_vault.sql
set client_min_messages = notice;

------------------------------------------------------------
-- Sales collateral
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.sales_collateral (id, title, category, divisions, tags, file_url, tenant_id, created_by)
values ('8f000000-0000-4000-8000-000000000001', '  Company profile 2027  ', 'company_profile', array['05', ' 05 ', '01'], array['Profile', ' profile ', '  '],
        'https://drive.google.com/file/d/abc', 'b0000000-0000-4000-8000-000000000001', 'forged@example.com');
select pg_temp.expect(
  (select title = 'Company profile 2027' and tenant_id = 'a0000000-0000-4000-8000-000000000001'
          and created_by = 'mt-manager@redreach.ae' and tags = '{profile}' and cardinality(divisions) = 2
     from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'manager adds collateral; tenant, who and tags come from the database');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.sales_collateral (title, file_url) values ('Bad link', 'http://example.com/x')$q$),
  'collateral links must be https');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.sales_collateral (title, category) values ('Odd', 'gossip')$q$),
  'only the known categories');

select pg_temp.login('sales');
select pg_temp.expect(
  exists (select 1 from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'sales reads collateral');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.sales_collateral (title) values ('Sales upload')$q$),
  'sales cannot add collateral');
update public.sales_collateral set title = 'Changed by sales' where id = '8f000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select title = 'Company profile 2027' from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'sales cannot change collateral');

select pg_temp.login('staff');
select pg_temp.expect(
  not exists (select 1 from public.sales_collateral),
  'staff accounts do not see collateral');
select pg_temp.login('viewer');
select pg_temp.expect(
  not exists (select 1 from public.sales_collateral),
  'viewers do not see collateral');

select pg_temp.login('manager');
update public.sales_collateral set deleted_at = now() where id = '8f000000-0000-4000-8000-000000000001';
select pg_temp.login('sales');
select pg_temp.expect(
  not exists (select 1 from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'archived collateral is hidden from sales');
select pg_temp.login('manager');
select pg_temp.expect(
  exists (select 1 from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'managers still see archived collateral (to restore it)');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'$q$)
  or exists (select 1 from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'collateral is archived, never deleted');

select pg_temp.login('b_admin');
select pg_temp.expect(
  not exists (select 1 from public.sales_collateral where id = '8f000000-0000-4000-8000-000000000001'),
  'another company cannot see our collateral');

------------------------------------------------------------
-- Locked Sales: own clients' contracts only
------------------------------------------------------------
select pg_temp.login('sales');
select pg_temp.expect(
  exists (select 1 from public.legal_documents where id = '8d000000-0000-4000-8000-000000000001'),
  'locked sales sees the NDA of their own client');
select pg_temp.expect(
  not exists (select 1 from public.legal_documents where id = '8d000000-0000-4000-8000-000000000002'),
  'locked sales does not see another client''s agreement');
select pg_temp.expect(
  not exists (select 1 from public.contract_obligations where id = '8e000000-0000-4000-8000-000000000001'),
  'locked sales does not see that agreement''s obligations');
update public.legal_documents set notes = 'touched' where id = '8d000000-0000-4000-8000-000000000002';
select pg_temp.login('manager');
select pg_temp.expect(
  (select notes = '' from public.legal_documents where id = '8d000000-0000-4000-8000-000000000002'),
  'locked sales cannot change another client''s agreement');
select pg_temp.expect(
  (select count(*) = 2 from public.legal_documents where id::text like '8d000000%'),
  'managers still see every agreement');

-- The "see company money" switch opens them again.
reset role;
insert into public.user_permissions (user_id, permission)
select id, 'finance.company' from public.app_users where email = 'mt-sales@redreach.ae'
on conflict (user_id, permission) do nothing;
select pg_temp.login('sales');
select pg_temp.expect(
  exists (select 1 from public.legal_documents where id = '8d000000-0000-4000-8000-000000000002'),
  'sales with the company switch sees every agreement');

------------------------------------------------------------
-- Renewals: end_date
------------------------------------------------------------
select pg_temp.login('manager');
update public.legal_documents set end_date = '2027-03-31' where id = '8d000000-0000-4000-8000-000000000002';
select pg_temp.expect(
  (select end_date = '2027-03-31' from public.legal_documents where id = '8d000000-0000-4000-8000-000000000002'),
  'agreements carry an end date for renewals');

rollback;
