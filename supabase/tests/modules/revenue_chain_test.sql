-- Revenue chain links (20261361090000_revenue_chain.sql): quote -> agreement
-- -> contract -> obligation -> invoice, all inside one company.
begin;
\ir _fixtures.sql

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('7c000000-0000-4000-8000-000000000001', 'Chain Holdings LLC', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('7c000000-0000-4000-8000-000000000002', 'Twin Name LLC', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('7c000000-0000-4000-8000-000000000003', 'Twin Name LLC', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('7c000000-0000-4000-8000-000000000009', 'Tenant B Chain', 'mt-admin@demo-b.test', 'b0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

insert into public.quotations (id, client, reference_number, quote_id, status, created_by, client_id, tenant_id) values
  ('7a000000-0000-4000-8000-000000000001', 'Chain Holdings LLC', 'RR-05-26901', 'Q-CH1', 'Awarded', 'mt-manager@redreach.ae',
   '7c000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001'),
  ('7a000000-0000-4000-8000-000000000009', 'Tenant B Chain', 'B-26901', 'Q-CHB', 'Sent', 'mt-admin@demo-b.test',
   '7c000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000001');

insert into public.invoices (id, client, reference_number, amount, created_by, tenant_id) values
  ('7e000000-0000-4000-8000-000000000001', 'Chain Holdings LLC', 'RR-05-26901', 5000, 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('7e000000-0000-4000-8000-000000000009', 'Tenant B Chain', 'B-26901', 100, 'mt-admin@demo-b.test', 'b0000000-0000-4000-8000-000000000001');

-- Agreements made before this migration: one name match links, two do not.
insert into public.legal_documents (id, title, doc_type, company_name, party_company, party_name, status, tenant_id) values
  ('7d000000-0000-4000-8000-000000000001', 'Old NDA', 'nda', 'Chain Holdings LLC', '', 'Sara', 'draft', 'a0000000-0000-4000-8000-000000000001'),
  ('7d000000-0000-4000-8000-000000000002', 'Twin NDA', 'nda', 'Twin Name LLC', '', 'Omar', 'draft', 'a0000000-0000-4000-8000-000000000001'),
  ('7d000000-0000-4000-8000-000000000009', 'B NDA', 'nda', 'Tenant B Chain', '', 'Bea', 'draft', 'b0000000-0000-4000-8000-000000000001');

\ir ../../migrations/20261361090000_revenue_chain.sql
\ir ../../migrations/20261361090000_revenue_chain.sql
set client_min_messages = notice;

select pg_temp.expect(
  (select client_id = '7c000000-0000-4000-8000-000000000001' from public.legal_documents where id = '7d000000-0000-4000-8000-000000000001'),
  'existing agreement linked to the one client with that name');
select pg_temp.expect(
  (select client_id is null from public.legal_documents where id = '7d000000-0000-4000-8000-000000000002'),
  'two clients with the same name: no link (never guessed)');

------------------------------------------------------------
-- manager links a quote; the client comes from the quote
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.legal_documents (id, title, doc_type, company_name, party_name, status, quotation_id)
values ('7d000000-0000-4000-8000-000000000003', 'Consultancy agreement', 'service_agreement', 'Chain Holdings LLC', 'Sara', 'draft',
        '7a000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select client_id = '7c000000-0000-4000-8000-000000000001' and quotation_id = '7a000000-0000-4000-8000-000000000001'
     from public.legal_documents where id = '7d000000-0000-4000-8000-000000000003'),
  'agreement from a quote gets the quote''s client');

select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set quotation_id = '7a000000-0000-4000-8000-000000000009'
   where id = '7d000000-0000-4000-8000-000000000003'$q$),
  'cannot link a quote of another company');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set client_id = '7c000000-0000-4000-8000-000000000009'
   where id = '7d000000-0000-4000-8000-000000000001'$q$),
  'cannot link a client of another company');

------------------------------------------------------------
-- contract behind the agreement, obligation settled by an invoice
------------------------------------------------------------
insert into public.service_contracts (id, client_id, title, start_date, fee_amount, legal_document_id, quotation_id)
values ('7f000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'Monthly consultancy', '2026-12-01', 5000,
        '7d000000-0000-4000-8000-000000000003', '7a000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select legal_document_id = '7d000000-0000-4000-8000-000000000003' from public.service_contracts
    where id = '7f000000-0000-4000-8000-000000000001'),
  'contract linked to its agreement and quote');

insert into public.contract_obligations (id, company_name, legal_document_id, title, invoice_id)
values ('70000000-0000-4000-8000-000000000001', 'Chain Holdings LLC', '7d000000-0000-4000-8000-000000000003', 'First milestone',
        '7e000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select invoice_id = '7e000000-0000-4000-8000-000000000001' from public.contract_obligations
    where id = '70000000-0000-4000-8000-000000000001'),
  'obligation linked to its milestone invoice');
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_obligations set invoice_id = '7e000000-0000-4000-8000-000000000009'
   where id = '70000000-0000-4000-8000-000000000001'$q$),
  'cannot link an invoice of another company');
select pg_temp.expect(pg_temp.fails($q$
  update public.service_contracts set legal_document_id = '7d000000-0000-4000-8000-000000000009'
   where id = '7f000000-0000-4000-8000-000000000001'$q$),
  'cannot link an agreement of another company');

------------------------------------------------------------
-- other roles and the other company
------------------------------------------------------------
select pg_temp.login('viewer');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set quotation_id = null where id = '7d000000-0000-4000-8000-000000000003'$q$)
  or (select quotation_id is not null from public.legal_documents where id = '7d000000-0000-4000-8000-000000000003'),
  'viewer cannot change the links');

select pg_temp.login('b_admin');
select pg_temp.expect(
  not exists (select 1 from public.legal_documents where id = '7d000000-0000-4000-8000-000000000003'),
  'another company cannot see the agreement');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.service_contracts (client_id, title, start_date, legal_document_id)
  values ('7c000000-0000-4000-8000-000000000009', 'Forged', '2026-12-01', '7d000000-0000-4000-8000-000000000003')$q$),
  'another company cannot point a contract at our agreement');

select pg_temp.expect(
  (select prosecdef from pg_proc where proname = 'rr_chain_links')
  and not has_function_privilege('authenticated', 'public.rr_chain_links()', 'execute'),
  'link check runs as definer and is not callable directly');

rollback;
