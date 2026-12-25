-- Agreements (20261359090000_agreements_lifecycle.sql): numbering, lifecycle,
-- locks, versions, comments, one access check per role, another company and
-- the AI connector.
begin;
\ir _fixtures.sql

\ir ../../migrations/20261359090000_agreements_lifecycle.sql
set client_min_messages = notice;

-- A service contract number already typed with the same stem is skipped.
reset role;
update public.agreement_settings set number_prefix = 'HMT' where tenant_id = 'a0000000-0000-4000-8000-000000000001';

------------------------------------------------------------
-- manager: new consultancy agreement gets a number
------------------------------------------------------------
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_documents (company_name, doc_type, title, party_name, tenant_id)
  values ('Forged', 'consultancy', 'Forged', 'X', 'b0000000-0000-4000-8000-000000000001')$q$),
  'an agreement cannot be added for another company');
insert into public.legal_documents (id, company_name, doc_type, title, party_name)
values ('6a000000-0000-4000-8000-000000000001', 'Gulf Advisory LLC', 'consultancy', 'Consultancy agreement',
        'Sara Ahmed');
select pg_temp.expect(
  (select agreement_number = 'HMT-CA-' || to_char(current_date, 'YYYY') || '-0001'
          and tenant_id = 'a0000000-0000-4000-8000-000000000001'
          and version_no = 1 and root_document_id = id and status = 'draft'
     from public.legal_documents where id = '6a000000-0000-4000-8000-000000000001'),
  'manager adds an agreement: number HMT-CA-YYYY-0001, version 1');

insert into public.legal_documents (id, company_name, doc_type, title, party_name, commission_pct, commission_basis)
values ('6a000000-0000-4000-8000-000000000002', 'Intro Partners', 'introducer', 'Introducer agreement', 'Omar',
        10, 'first_year');
select pg_temp.expect(
  (select agreement_number like 'HMT-IA-%-0001' from public.legal_documents where id = '6a000000-0000-4000-8000-000000000002'),
  'introducer agreements count separately (IA)');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_documents (company_name, doc_type, title, party_name, commission_pct, commission_basis)
  values ('X', 'introducer', 'Bad', 'Y', 120, 'first_year')$q$),
  'commission cannot be over 100%');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_documents (company_name, doc_type, title, party_name, commission_pct, commission_basis)
  values ('X', 'introducer', 'Bad', 'Y', 5, 'selected_years')$q$),
  'selected years needs the years');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_documents (company_name, doc_type, title, party_name)
  values ('X', 'lease', 'Bad', 'Y')$q$),
  'only the known agreement types');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set agreement_number = 'HMT-CA-2020-0999'
  where id = '6a000000-0000-4000-8000-000000000001'$q$) = false
  and (select agreement_number like 'HMT-CA-%-0001' from public.legal_documents where id = '6a000000-0000-4000-8000-000000000001'),
  'the number never changes once given');

------------------------------------------------------------
-- lifecycle
------------------------------------------------------------
update public.legal_documents set body_md = '# Consultancy agreement' where id = '6a000000-0000-4000-8000-000000000001';
update public.legal_documents set status = 'comments' where id = '6a000000-0000-4000-8000-000000000001';
update public.legal_documents set status = 'final' where id = '6a000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select finalised_at is not null from public.legal_documents where id = '6a000000-0000-4000-8000-000000000001'),
  'draft -> comments -> final stamps finalised_at');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set body_md = 'changed' where id = '6a000000-0000-4000-8000-000000000001'$q$),
  'final wording cannot change');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set status = 'signed' where id = '6a000000-0000-4000-8000-000000000001'$q$),
  'final cannot jump to signed');
update public.legal_documents set status = 'sent' where id = '6a000000-0000-4000-8000-000000000001';
reset role;
-- legal-sign (service role) marks it signed.
update public.legal_documents set status = 'signed', signed_at = now() where id = '6a000000-0000-4000-8000-000000000001';
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set title = 'Changed' where id = '6a000000-0000-4000-8000-000000000001'$q$),
  'a signed agreement is locked');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_documents set end_date = '2030-01-01' where id = '6a000000-0000-4000-8000-000000000001'$q$)
  or (select coalesce(body_md, '') = '' from public.legal_documents where id = '6a000000-0000-4000-8000-000000000001'),
  'a signed agreement with wording keeps its end date');
reset role;
insert into public.legal_documents (id, title, doc_type, company_name, party_name, status, signed_at, tenant_id)
values ('6a000000-0000-4000-8000-0000000000e1', 'Imported NDA', 'nda', 'Legacy Co', 'Old', 'signed', now(),
        'a0000000-0000-4000-8000-000000000001');
select pg_temp.login('manager');
update public.legal_documents set end_date = '2027-06-30' where id = '6a000000-0000-4000-8000-0000000000e1';
select pg_temp.expect(
  (select end_date = '2027-06-30' from public.legal_documents where id = '6a000000-0000-4000-8000-0000000000e1'),
  'an imported signed NDA with no wording can get an end date for renewals');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.legal_documents where id = '6a000000-0000-4000-8000-000000000001'$q$),
  'a signed agreement cannot be deleted');

------------------------------------------------------------
-- versions: new version keeps the number, voids older unsigned ones
------------------------------------------------------------
update public.legal_documents set status = 'sent' where id = '6a000000-0000-4000-8000-000000000002';
insert into public.legal_sign_links (id, legal_document_id, token_hash, expires_at)
values ('6b000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-000000000002', repeat('a', 64), now() + interval '30 days');
select public.rr_legal_new_version('6a000000-0000-4000-8000-000000000002') as v2 \gset
select pg_temp.expect(
  (select version_no = 2 and status = 'draft' and agreement_number like 'HMT-IA-%-0001'
          and root_document_id = '6a000000-0000-4000-8000-000000000002'
     from public.legal_documents where id = :'v2'),
  'new version: v2, draft, same number and root');
select pg_temp.expect(
  (select status = 'void' and voided_at is not null from public.legal_documents where id = '6a000000-0000-4000-8000-000000000002'),
  'the older unsigned version is voided');
select pg_temp.expect(
  (select revoked_at is not null from public.legal_sign_links where id = '6b000000-0000-4000-8000-000000000001'),
  'its open sign link is turned off');
select public.rr_legal_new_version('6a000000-0000-4000-8000-000000000001') as v2s \gset
select pg_temp.expect(
  (select status = 'signed' from public.legal_documents where id = '6a000000-0000-4000-8000-000000000001'),
  'a signed version stays signed when a new version starts');

------------------------------------------------------------
-- comments
------------------------------------------------------------
insert into public.legal_document_comments (id, legal_document_id, body, author_kind, author_email)
values ('6c000000-0000-4000-8000-000000000001', :'v2', '  Please change the notice period.  ', 'counterparty', 'forged@example.com');
select pg_temp.expect(
  (select author_kind = 'internal' and author_email = 'mt-manager@redreach.ae' and version_no = 2
          and body = 'Please change the notice period.'
     from public.legal_document_comments where id = '6c000000-0000-4000-8000-000000000001'),
  'staff comments are always internal and signed as themselves');
insert into public.legal_document_comments (legal_document_id, parent_id, body)
values (:'v2', '6c000000-0000-4000-8000-000000000001', 'Done in v3.');
update public.legal_document_comments set status = 'resolved', body = 'rewritten'
where id = '6c000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select status = 'resolved' and resolved_by = 'mt-manager@redreach.ae' and body = 'Please change the notice period.'
     from public.legal_document_comments where id = '6c000000-0000-4000-8000-000000000001'),
  'resolve records who; the comment text cannot be rewritten');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_document_comments (legal_document_id, parent_id, body)
  values ('6a000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-000000000001', 'wrong thread')$q$),
  'a reply must belong to the same agreement');
reset role;

------------------------------------------------------------
-- one access check per role
------------------------------------------------------------
select pg_temp.login('sales');
select pg_temp.expect((select count(*) >= 3 from public.legal_documents), 'sales reads agreements (staff, as today)');
select pg_temp.expect((select count(*) = 1 from public.agreement_settings), 'sales reads the number settings');
select pg_temp.expect(pg_temp.fails($q$
  update public.agreement_settings set number_prefix = 'ZZ'$q$) or
  (select number_prefix = 'HMT' from public.agreement_settings),
  'sales cannot change the number prefix');
reset role;

select pg_temp.login('admin');
update public.agreement_settings set number_prefix = 'HM';
select pg_temp.expect((select number_prefix = 'HM' from public.agreement_settings), 'admin changes the number prefix');
select pg_temp.expect(pg_temp.fails($q$update public.agreement_settings set number_prefix = 'h m'$q$),
  'the prefix is capital letters and digits only');
reset role;

select pg_temp.login('staff');
select pg_temp.expect((select count(*) = 0 from public.legal_documents), 'staff role (not admin/manager/sales) sees no agreements');
select pg_temp.expect((select count(*) = 0 from public.legal_document_comments), 'staff role sees no comments');
select pg_temp.expect(pg_temp.fails($q$select public.rr_legal_new_version('6a000000-0000-4000-8000-000000000001')$q$),
  'staff role cannot start a version');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_document_comments (legal_document_id, body)
  values ('6a000000-0000-4000-8000-000000000001', 'hi')$q$),
  'viewer cannot comment');
reset role;

select pg_temp.login('stranger');
select pg_temp.expect((select count(*) = 0 from public.legal_documents), 'a stranger sees nothing');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) = 0 from public.legal_documents where company_name in ('Gulf Advisory LLC', 'Intro Partners')),
  'another company cannot see these agreements');
select pg_temp.expect((select count(*) = 0 from public.legal_document_comments), 'another company cannot see the comments');
select pg_temp.expect(pg_temp.fails($q$select public.rr_legal_new_version('6a000000-0000-4000-8000-000000000001')$q$),
  'another company cannot start a version');
reset role;

select pg_temp.expect(
  (select count(*) = 0 from information_schema.role_table_grants
   where table_name = 'legal_number_sequences' and grantee in ('anon', 'authenticated')),
  'number counters have no client access');

rollback;
