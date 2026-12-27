-- Phase 1A: ledger draft checks, HR people masked list + pay export, payroll
-- lines read from the encrypted copy. Supabase Vault is stubbed in the transaction.
begin;
\ir _fixtures.sql

create schema if not exists vault;
create table if not exists vault.decrypted_secrets (name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('hm_fle_key_v1', 'phase1a-test-key-0123456789abcdef0123456789ab')
on conflict (name) do update set decrypted_secret = excluded.decrypted_secret;

------------------------------------------------------------
-- Ledger drafts
------------------------------------------------------------
insert into public.gl_accounts (id, tenant_id, code, name, account_type, is_postable, is_active) values
  ('f6000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001', 'P1A-1100', 'Bank', 'asset', true, true),
  ('f6000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-000000000001', 'P1A-4000', 'Sales', 'revenue', true, true),
  ('f6000000-0000-4000-8000-0000000000a3', 'a0000000-0000-4000-8000-000000000001', 'P1A-9000', 'Heading', 'expense', false, true),
  ('f6000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000001', 'P1A-B1100', 'B Bank', 'asset', true, true);

select pg_temp.login('manager');
select pg_temp.expect(
  (select status = 'draft' and journal_number like 'J-2026-%' from public.rr_gl_create_draft('2026-12-20', 'Test', 'manual', '',
    '[{"account_id":"f6000000-0000-4000-8000-0000000000a1","debit":"100.10"},{"account_id":"f6000000-0000-4000-8000-0000000000a2","credit":"100.10"}]'::jsonb)),
  'manager creates a balanced draft with a database number');
select pg_temp.expect(
  (select count(*) = 2 from public.gl_journal_lines l join public.gl_journals j on j.id = l.journal_id where j.memo = 'Test'),
  'draft lines were written together with the header');
select pg_temp.expect(pg_temp.fails($q$select public.rr_gl_create_draft('2026-12-20', 'x', 'manual', '',
    '[{"account_id":"f6000000-0000-4000-8000-0000000000a1","debit":"100"},{"account_id":"f6000000-0000-4000-8000-0000000000a2","credit":"99.99"}]'::jsonb)$q$),
  'unbalanced draft refused');
select pg_temp.expect(pg_temp.fails($q$select public.rr_gl_create_draft('2026-12-20', 'x', 'manual', '',
    '[{"account_id":"f6000000-0000-4000-8000-0000000000a1","debit":"100"}]'::jsonb)$q$),
  'one line draft refused');
select pg_temp.expect(pg_temp.fails($q$select public.rr_gl_create_draft('2026-12-20', 'x', 'manual', '',
    '[{"account_id":"f6000000-0000-4000-8000-0000000000b1","debit":"5"},{"account_id":"f6000000-0000-4000-8000-0000000000a2","credit":"5"}]'::jsonb)$q$),
  'other company account refused');
select pg_temp.expect(pg_temp.fails($q$select public.rr_gl_create_draft('2026-12-20', 'x', 'manual', '',
    '[{"account_id":"f6000000-0000-4000-8000-0000000000a3","debit":"5"},{"account_id":"f6000000-0000-4000-8000-0000000000a2","credit":"5"}]'::jsonb)$q$),
  'heading (non-postable) account refused');
select pg_temp.expect(pg_temp.fails($q$insert into public.gl_journals (tenant_id, journal_number, memo, status) values ('a0000000-0000-4000-8000-000000000001', 'J-P1A-V', 'x', 'void')$q$),
  'browser cannot insert a void journal');
select pg_temp.expect(
  (select posted_by is null and posted_at is null and created_by is not null from public.gl_journals where memo = 'Test'),
  'draft has no posted_by and a database created_by');

reset role;
set local request.jwt.claim.sub = '';
insert into public.gl_journals (id, tenant_id, journal_number, memo, status) values
  ('f6000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-000000000001', 'J-P1A-P', 'posted one', 'posted');
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$insert into public.gl_journal_lines (tenant_id, journal_id, account_id, line_no, debit, credit)
  values ('a0000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-0000000000c1', 'f6000000-0000-4000-8000-0000000000a1', 9, 1, 0)$q$),
  'cannot add a line to a posted journal');
select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails($q$select public.rr_gl_create_draft('2026-12-20', 'x', 'manual', '',
    '[{"account_id":"f6000000-0000-4000-8000-0000000000a1","debit":"5"},{"account_id":"f6000000-0000-4000-8000-0000000000a2","credit":"5"}]'::jsonb)$q$),
  'sales cannot create journals');

------------------------------------------------------------
-- HR people: masked list and pay export
------------------------------------------------------------
reset role;
set local request.jwt.claim.sub = '';
insert into public.hr_employees (id, employee_code, full_name, basic_salary_aed, iban)
values ('f6000000-0000-4000-8000-000000000e01', 'P1A-1', 'Pay Person', 12345.67, 'AE070331234567890129999');
insert into public.app_settings (key, value) values ('fle.enforce.hr', 'true') on conflict (tenant_id, key) do update set value = 'true';
select public.rr_fle_backfill('hr', false);
select pg_temp.expect((select basic_salary_aed is null and iban = '' from public.hr_employees where id = 'f6000000-0000-4000-8000-000000000e01'),
  'enforcement blanked the plain salary and IBAN');

select pg_temp.login('manager');
select pg_temp.expect(
  (select basic_salary = '•••' and iban = 'AE•• •••• 9999' and has_salary and has_iban and encrypted
   from public.rr_hr_people_masked() where employee_id = 'f6000000-0000-4000-8000-000000000e01'),
  'manager list shows masks from the encrypted copy');
select pg_temp.expect(
  (select basic_salary_aed = 12345.67 and iban = 'AE070331234567890129999' and outcome = 'revealed'
   from public.rr_hr_people_pay('csv export') where employee_id = 'f6000000-0000-4000-8000-000000000e01'),
  'manager pay export reads the encrypted copy');
reset role;
select pg_temp.expect(
  (select count(*) = 1 from public.fle_access_log where field_key = 'hr.people_pay' and outcome = 'revealed' and reason = 'csv export'),
  'pay export is logged once with its reason');

select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails('select * from public.rr_hr_people_masked()'), 'sales cannot list HR masks');
select pg_temp.expect(
  (select count(*) = 1 and bool_and(outcome = 'denied' and employee_id is null) from public.rr_hr_people_pay('')),
  'sales pay export is denied and returns no rows');
select pg_temp.login('b_admin');
select pg_temp.expect(
  not exists (select 1 from public.rr_hr_people_pay('') where employee_id = 'f6000000-0000-4000-8000-000000000e01'),
  'other company admin never sees this employee');

reset role;
insert into public.app_settings (key, value) values ('fle.reveal_limit_per_10min', '1') on conflict (tenant_id, key) do update set value = '1';
delete from public.rate_limit_buckets;
select pg_temp.login('admin');
select pg_temp.expect((select bool_and(outcome = 'revealed') from public.rr_hr_people_pay('first')), 'first export inside the limit');
select pg_temp.expect((select bool_and(outcome = 'rate_limited' and employee_id is null) from public.rr_hr_people_pay('second')), 'second export rate limited');
reset role;
delete from public.app_settings where key = 'fle.reveal_limit_per_10min';

------------------------------------------------------------
-- Payroll lines read from pay_enc
------------------------------------------------------------
insert into public.payroll_runs (id, period_yyyy_mm, currency) values ('f6000000-0000-4000-8000-0000000000d1', '2031-01', 'AED');
insert into public.payroll_lines (id, run_id, employee_id, basic_aed, allowances_aed, deductions_aed)
values ('f6000000-0000-4000-8000-0000000000d2', 'f6000000-0000-4000-8000-0000000000d1', 'f6000000-0000-4000-8000-000000000e01', 1000, 250.5, 50);
-- Simulate future blanking of the plain amounts (the encrypted copy stays).
alter table public.payroll_lines disable trigger user;
update public.payroll_lines set basic_aed = 0, allowances_aed = 0, deductions_aed = 0, net_aed = 0 where id = 'f6000000-0000-4000-8000-0000000000d2';
alter table public.payroll_lines enable trigger user;

select pg_temp.login('manager');
select pg_temp.expect(
  (select basic_aed = 1000 and allowances_aed = 250.5 and deductions_aed = 50 and net_aed = 1200.5 and iban = 'AE070331234567890129999' and full_name = 'Pay Person'
   from public.rr_payroll_lines_read('f6000000-0000-4000-8000-0000000000d1')),
  'payroll read returns amounts from the encrypted copy after blanking');
select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_payroll_lines_read('f6000000-0000-4000-8000-0000000000d1')$q$), 'sales cannot read payroll lines');
select pg_temp.login('b_admin');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_payroll_lines_read('f6000000-0000-4000-8000-0000000000d1')$q$), 'other company cannot read the run');
reset role;
select pg_temp.expect(
  (select count(*) = 1 from public.fle_access_log where field_key = 'payroll.run' and row_id = 'f6000000-0000-4000-8000-0000000000d1'),
  'payroll read is logged');

rollback;
