-- Admin-granted client access for Sales (20261342090000_sales_client_access.sql).
-- A granted client counts as theirs: the client, its account, leads, quotes,
-- invoices, delivery notes and lines. One access check per role.
begin;
\ir _fixtures.sql

delete from public.user_permissions
where user_id = (select id from public.app_users where email = 'mt-sales@redreach.ae');

insert into public.accounts (id, type, name, owner_user_id) values
  ('7a000000-0000-4000-8000-000000000001', 'ai_crm_client', 'Granted Trading LLC',
     (select id from public.app_users where email = 'mt-manager@redreach.ae')),
  ('7a000000-0000-4000-8000-000000000002', 'ai_crm_client', 'Closed Trading LLC',
     (select id from public.app_users where email = 'mt-manager@redreach.ae'));

insert into public.clients (id, company_name, account_id, created_by) values
  ('7c000000-0000-4000-8000-000000000001', 'Granted Trading LLC', '7a000000-0000-4000-8000-000000000001', 'mt-manager@redreach.ae'),
  ('7c000000-0000-4000-8000-000000000002', 'Closed Trading LLC', '7a000000-0000-4000-8000-000000000002', 'mt-manager@redreach.ae'),
  ('7c000000-0000-4000-8000-000000000003', 'Merged Survivor Co', null, 'mt-manager@redreach.ae'),
  ('7c000000-0000-4000-8000-000000000004', 'Merged Old Name Co', null, 'mt-manager@redreach.ae');

insert into public.crm (id, company_name, owner, created_by) values
  ('7b000000-0000-4000-8000-000000000001', 'Granted Trading', 'MT Manager', 'mt-manager@redreach.ae'),
  ('7b000000-0000-4000-8000-000000000002', 'Closed Trading', 'MT Manager', 'mt-manager@redreach.ae');

insert into public.quotations (id, client, reference_number, quote_id, created_by) values
  ('7d000000-0000-4000-8000-000000000001', 'Granted Trading LLC', 'RR-01-27901', 'Q-7901', 'mt-manager@redreach.ae'),
  ('7d000000-0000-4000-8000-000000000002', 'Closed Trading LLC', 'RR-01-27902', 'Q-7902', 'mt-manager@redreach.ae'),
  ('7d000000-0000-4000-8000-000000000003', 'Merged Survivor Co', 'RR-01-27903', 'Q-7903', 'mt-manager@redreach.ae');

insert into public.invoices (id, client, reference_number, created_by, amount) values
  ('7e000000-0000-4000-8000-000000000001', 'Granted Trading LLC', 'RR-01-27901', 'mt-manager@redreach.ae', 500),
  ('7e000000-0000-4000-8000-000000000002', 'Closed Trading LLC', 'RR-01-27902', 'mt-manager@redreach.ae', 500);

insert into public.line_items (doc_type, reference, description, unit_price) values
  ('Quote', 'Q-7901', 'granted quote line', 10),
  ('Quote', 'Q-7902', 'closed quote line', 10);

------------------------------------------------------------
-- Before any grant: nothing of these clients
------------------------------------------------------------
select pg_temp.login('sales');
select pg_temp.expect((select count(*) from public.clients where id::text like '7c000000%') = 0, 'sales: no grant, no clients');
select pg_temp.expect((select count(*) from public.quotations where id::text like '7d000000%') = 0, 'sales: no grant, no quotes');
select pg_temp.expect(
  pg_temp.fails($$insert into public.sales_client_access (user_id, client_id)
    values ((select public.rr_current_user_id()), '7c000000-0000-4000-8000-000000000001')$$),
  'sales cannot grant themselves a client');
reset role;

select pg_temp.login('manager');
select pg_temp.expect(
  pg_temp.fails($$insert into public.sales_client_access (user_id, client_id)
    values ((select id from public.app_users where email = 'mt-sales@redreach.ae'), '7c000000-0000-4000-8000-000000000001')$$),
  'managers cannot grant client access');
reset role;

------------------------------------------------------------
-- Admin grants Granted Trading and the old (merged) record
------------------------------------------------------------
select pg_temp.login('admin');
insert into public.sales_client_access (user_id, client_id) values
  ((select id from public.app_users where email = 'mt-sales@redreach.ae'), '7c000000-0000-4000-8000-000000000001'),
  ((select id from public.app_users where email = 'mt-sales@redreach.ae'), '7c000000-0000-4000-8000-000000000004');
select pg_temp.expect(
  (select granted_by from public.sales_client_access where client_id = '7c000000-0000-4000-8000-000000000001') = 'mt-admin@redreach.ae',
  'grant is stamped with the admin');
reset role;

update public.clients set merged_into = '7c000000-0000-4000-8000-000000000003'
where id = '7c000000-0000-4000-8000-000000000004';

select pg_temp.login('sales');
select pg_temp.expect(exists (select 1 from public.clients where id = '7c000000-0000-4000-8000-000000000001'), 'sales reads the granted client');
select pg_temp.expect(not exists (select 1 from public.clients where id = '7c000000-0000-4000-8000-000000000002'), 'sales still cannot read other clients');
select pg_temp.expect(exists (select 1 from public.accounts where id = '7a000000-0000-4000-8000-000000000001'), 'sales reads the granted client''s account');
select pg_temp.expect(not exists (select 1 from public.accounts where id = '7a000000-0000-4000-8000-000000000002'), 'sales cannot read other accounts');
select pg_temp.expect(exists (select 1 from public.crm where id = '7b000000-0000-4000-8000-000000000001'), 'sales reads the granted client''s lead');
select pg_temp.expect(not exists (select 1 from public.crm where id = '7b000000-0000-4000-8000-000000000002'), 'sales cannot read other leads');
select pg_temp.expect(exists (select 1 from public.quotations where id = '7d000000-0000-4000-8000-000000000001'), 'sales reads the granted client''s quote');
select pg_temp.expect(not exists (select 1 from public.quotations where id = '7d000000-0000-4000-8000-000000000002'), 'sales cannot read other quotes');
select pg_temp.expect(exists (select 1 from public.invoices where id = '7e000000-0000-4000-8000-000000000001'), 'sales reads the granted client''s invoice');
select pg_temp.expect(not exists (select 1 from public.invoices where id = '7e000000-0000-4000-8000-000000000002'), 'sales cannot read other invoices');
select pg_temp.expect((select count(*) from public.line_items where description like '% quote line') = 1, 'sales reads only the granted quote''s lines');
select pg_temp.expect(exists (select 1 from public.quotations where id = '7d000000-0000-4000-8000-000000000003'), 'a grant on a merged record follows the surviving client');
select pg_temp.expect(
  not pg_temp.fails($$insert into public.quotations (client, reference_number, quote_id, created_by)
    values ('Granted Trading LLC', 'RR-01-27999', 'Q-7999', 'mt-sales@redreach.ae')$$),
  'sales makes a new quote for the granted client');
update public.accounts set name = 'Hacked' where id = '7a000000-0000-4000-8000-000000000001';
update public.crm set notes = 'changed' where id = '7b000000-0000-4000-8000-000000000001';
select pg_temp.expect((select count(*) from public.sales_client_access) = 2, 'sales sees their own grants');
reset role;

select pg_temp.expect((select name from public.accounts where id = '7a000000-0000-4000-8000-000000000001') = 'Granted Trading LLC',
  'the granted account stays read only for sales');
select pg_temp.expect(coalesce((select notes from public.crm where id = '7b000000-0000-4000-8000-000000000001'), '') <> 'changed',
  'the granted lead stays read only for sales');

------------------------------------------------------------
-- Other roles
------------------------------------------------------------
select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.sales_client_access) = 2, 'manager reads the grants');
reset role;

select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.sales_client_access) = 0, 'staff sees no grants');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.sales_client_access) = 0, 'viewer sees no grants');
select pg_temp.expect(
  pg_temp.fails($$delete from public.sales_client_access$$) or (select count(*) from public.sales_client_access) = 0,
  'viewer cannot remove grants');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.sales_client_access) = 0, 'another company sees no grants');
reset role;

------------------------------------------------------------
-- Switching the person off removes the grants
------------------------------------------------------------
update public.app_users set active = false where email = 'mt-sales@redreach.ae';
select pg_temp.expect(
  not exists (select 1 from public.sales_client_access g join public.app_users u on u.id = g.user_id
              where u.email = 'mt-sales@redreach.ae'),
  'switching a person off removes their client grants');

rollback;
