-- Append-only, tamper-evident audit_log (20261372090000_audit_log_append_only.sql).
begin;
\ir _fixtures.sql
\ir ../../migrations/20261372090000_audit_log_append_only.sql
set client_min_messages = notice;

-- Two changes on an audited table in tenant A make two chained rows.
insert into public.quotations (id, client, reference_number, tenant_id)
values ('9a000000-0000-4000-8000-000000000001', 'Chain Co', 'CHAIN-1', 'a0000000-0000-4000-8000-000000000001');
update public.quotations set client = 'Chain Co LLC' where id = '9a000000-0000-4000-8000-000000000001';

select pg_temp.expect(
  (select count(*) = 2 from public.audit_log
    where row_id = '9a000000-0000-4000-8000-000000000001' and chain_seq is not null and row_hash ~ '^[0-9a-f]{64}$'),
  'each audited change gets a chain number and a SHA-256 row hash');

select pg_temp.expect(
  (select b.prev_hash = a.row_hash and b.chain_seq = a.chain_seq + 1
     from public.audit_log a, public.audit_log b
    where a.row_id = b.row_id and a.row_id = '9a000000-0000-4000-8000-000000000001'
      and a.operation = 'INSERT' and b.operation = 'UPDATE'),
  'the second row points at the hash of the first');

select pg_temp.expect(
  (select bool_and(tenant_id = 'a0000000-0000-4000-8000-000000000001') from public.audit_log
    where row_id = '9a000000-0000-4000-8000-000000000001'),
  'rows take the tenant of the record they describe');

-- A tenant B record is logged under tenant B, not the Red Reach default.
insert into public.tenants (id, name, slug, status)
values ('b9000000-0000-4000-8000-000000000001', 'Chain B', 'chain-b', 'active')
on conflict (id) do nothing;
insert into public.quotations (id, client, reference_number, tenant_id)
values ('9a000000-0000-4000-8000-000000000002', 'B Co', 'CHAIN-B1', 'b9000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select tenant_id = 'b9000000-0000-4000-8000-000000000001' from public.audit_log
    where row_id = '9a000000-0000-4000-8000-000000000002'),
  'a second tenant''s change is logged under that tenant');

select pg_temp.expect(
  (select ok from public.rr_audit_log_verify('a0000000-0000-4000-8000-000000000001')),
  'the tenant A chain verifies');

-- Nobody can change, delete or truncate, not even the table owner.
select pg_temp.expect(pg_temp.fails($q$
  update public.audit_log set actor_email = 'tampered' where row_id = '9a000000-0000-4000-8000-000000000001'$q$),
  'the table owner cannot update a row');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.audit_log where row_id = '9a000000-0000-4000-8000-000000000001'$q$),
  'the table owner cannot delete a row');
select pg_temp.expect(pg_temp.fails($q$truncate public.audit_log$q$),
  'nobody can truncate the audit log');

-- Tampering with triggers off is caught by the verifier.
alter table public.audit_log disable trigger rr_audit_log_no_change;
update public.audit_log set actor_email = 'tampered'
 where row_id = '9a000000-0000-4000-8000-000000000001' and operation = 'INSERT';
alter table public.audit_log enable trigger rr_audit_log_no_change;
select pg_temp.expect(
  (select not ok and problem = 'row changed after it was written'
     from public.rr_audit_log_verify('a0000000-0000-4000-8000-000000000001')),
  'an edited row is reported by rr_audit_log_verify');

-- Retention prune still works on old rows only, and refuses under a year.
select pg_temp.expect(pg_temp.fails($q$select public.rr_audit_prune(interval '30 days')$q$),
  'prune refuses to keep less than a year');
select pg_temp.expect(public.rr_audit_prune(interval '2 years') >= 0, 'prune of old rows still runs');

-- Signing and financial tables are audited now.
select pg_temp.expect(
  (select count(*) = 0 from unnest(array['purchase_orders', 'approval_requests', 'client_purchase_orders',
          'payroll_runs', 'legal_documents', 'legal_sign_links', 'legal_signatures', 'gl_journals', 'gl_journal_lines',
          'purchase_order_lines']) t
    where to_regclass('public.' || t) is not null
      and not exists (select 1 from pg_trigger g where g.tgrelid = to_regclass('public.' || t)
                        and g.tgfoid = 'public.rr_audit_trigger'::regproc)),
  'POs, approvals, GL vouchers, payroll runs and e-signature tables have audit triggers');

select pg_temp.expect(
  public.rr_audit_redact('legal_signatures', '{"signature_png_base64":"x","signed_pdf_base64":"y","document_sha256":"z"}'::jsonb)
    = '{"document_sha256":"z"}'::jsonb,
  'signature images and signed PDFs stay out of the log, the hash stays');

rollback;
