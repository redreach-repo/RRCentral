-- Signing audit, reminders and saved signatures (20261360090000_esign_audit_reminders.sql).
begin;
\ir _fixtures.sql

create schema if not exists vault;
create table if not exists vault.decrypted_secrets (name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('hm_fle_key_v1', 'esign-test-key-0123456789abcdef0123456789abcdef')
on conflict (name) do update set decrypted_secret = excluded.decrypted_secret;

\ir ../../migrations/20261360090000_esign_audit_reminders.sql
set client_min_messages = notice;

insert into public.legal_documents (id, company_name, title, party_name, status)
values ('7a000000-0000-4000-8000-000000000001', 'Sign Co', 'NDA', 'Lina', 'sent');
insert into public.legal_sign_links (id, legal_document_id, token_hash, expires_at)
values ('7b000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000001', repeat('b', 64), now() + interval '30 days');

------------------------------------------------------------
-- signature record: hashes, methods, immutable
------------------------------------------------------------
insert into public.legal_signatures (id, link_id, legal_document_id, signed_name, signed_date, signer_email, method,
                                     typed_font, document_sha256, signed_pdf_sha256, ip, user_agent)
values ('7c000000-0000-4000-8000-000000000001', '7b000000-0000-4000-8000-000000000001',
        '7a000000-0000-4000-8000-000000000001', 'Lina Haddad', current_date, 'lina@example.com', 'typed',
        'Dancing Script', repeat('c', 64), repeat('d', 64), '203.0.113.5', 'Mobile Safari');
select pg_temp.expect(
  (select method = 'typed' and document_sha256 = repeat('c', 64) and signer_role = 'counterparty'
     from public.legal_signatures where id = '7c000000-0000-4000-8000-000000000001'),
  'a typed signature keeps its audit trail and document hash');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_signatures (link_id, legal_document_id, signed_name, signed_date, document_sha256)
  values ('7b000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000001', 'X', current_date, 'nothex')$q$),
  'the document hash must be a SHA-256 hex');
insert into public.legal_sign_links (id, legal_document_id, token_hash, purpose)
values ('7b000000-0000-4000-8000-000000000002', '7a000000-0000-4000-8000-000000000001', repeat('e', 64), 'countersign');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_signatures (link_id, legal_document_id, signed_name, signed_date, method)
  values ('7b000000-0000-4000-8000-000000000002', '7a000000-0000-4000-8000-000000000001', 'Lina', current_date, 'saved')$q$),
  'an external signer can never use a saved signature');
select pg_temp.expect(pg_temp.fails($q$
  update public.legal_signatures set signed_name = 'Someone else' where id = '7c000000-0000-4000-8000-000000000001'$q$),
  'a signing record cannot be changed');

select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.legal_signatures where id = '7c000000-0000-4000-8000-000000000001'$q$)
  or (select count(*) = 1 from public.legal_signatures where id = '7c000000-0000-4000-8000-000000000001'),
  'even an admin cannot delete a signing record');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_sign_links (legal_document_id, token_hash, purpose)
  values ('7a000000-0000-4000-8000-000000000001', repeat('f', 64), 'countersign')$q$),
  'staff cannot make countersign links (only the function)');
insert into public.legal_sign_links (legal_document_id, token_hash, purpose)
values ('7a000000-0000-4000-8000-000000000001', repeat('1', 64), 'review');
select pg_temp.expect(true, 'staff make review links');
reset role;

------------------------------------------------------------
-- reminders: once per link, kind and day
------------------------------------------------------------
insert into public.legal_sign_reminders (link_id, legal_document_id, kind, day_mark, sent_to)
values ('7b000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000001', 'after_send', 3, 'lina@example.com');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_sign_reminders (link_id, legal_document_id, kind, day_mark)
  values ('7b000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000001', 'after_send', 3)$q$),
  'the same reminder is never logged twice');
select pg_temp.login('sales');
select pg_temp.expect((select count(*) = 1 from public.legal_sign_reminders), 'sales reads the reminder log');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.legal_sign_reminders (link_id, legal_document_id, kind, day_mark)
  values ('7b000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000001', 'after_send', 7)$q$),
  'the app cannot write reminders');
reset role;

------------------------------------------------------------
-- saved signatures
------------------------------------------------------------
select pg_temp.login('manager');
select public.rr_saved_signature_set('data:image/png;base64,' || repeat('A', 120));
select pg_temp.expect((select saved and allowed from public.rr_saved_signature_status()), 'a manager saves a signature');
select pg_temp.expect(pg_temp.fails($q$select * from public.user_saved_signatures$q$),
  'the app cannot read the saved signature table');
select pg_temp.expect(pg_temp.fails($q$select public.rr_saved_signature_read('a0000000-0000-4000-8000-000000000001', 'mt-manager@redreach.ae')$q$),
  'the app cannot read a saved signature back');
select pg_temp.expect(pg_temp.fails($q$select public.rr_saved_signature_set('not a png')$q$), 'only a drawn PNG');
reset role;
select pg_temp.expect(
  (select signature_enc like 'fle:v1:%' and signature_enc not like '%AAAA%' from public.user_saved_signatures
   where user_email = 'mt-manager@redreach.ae'),
  'stored encrypted');
select pg_temp.expect(
  public.rr_saved_signature_read('a0000000-0000-4000-8000-000000000001', 'mt-manager@redreach.ae')
    = 'data:image/png;base64,' || repeat('A', 120),
  'the function (service role) reads it back');

select pg_temp.login_aal1('manager');
select pg_temp.expect(pg_temp.fails($q$select public.rr_saved_signature_set('data:image/png;base64,' || repeat('B', 120))$q$),
  'saving needs two step sign in');
reset role;

select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails($q$select public.rr_saved_signature_set('data:image/png;base64,' || repeat('A', 120))$q$),
  'sales cannot save a countersign signature');
select pg_temp.expect((select not saved and not allowed from public.rr_saved_signature_status()), 'sales has none and is not allowed');
reset role;

select pg_temp.login('staff');
select pg_temp.expect(pg_temp.fails($q$select public.rr_saved_signature_set('data:image/png;base64,' || repeat('A', 120))$q$),
  'staff role cannot save one');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) = 0 from public.legal_sign_reminders), 'another company sees no reminders');
select public.rr_saved_signature_set('data:image/png;base64,' || repeat('C', 120));
reset role;
select pg_temp.expect(
  (select count(*) = 2 from public.user_saved_signatures) and
  (select tenant_id = 'b0000000-0000-4000-8000-000000000001' from public.user_saved_signatures where user_email = 'mt-admin@demo-b.test'),
  'each company keeps its own saved signatures');

select pg_temp.login('manager');
select public.rr_saved_signature_clear();
select pg_temp.expect((select not saved from public.rr_saved_signature_status()), 'a manager removes their saved signature');
reset role;

rollback;
