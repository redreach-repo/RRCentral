-- Phase 1B + 1C: security settings, two step (aal2) in the database, field
-- permission scope, and maker-checker on payroll, payment reversals and credit notes.
begin;
\ir _fixtures.sql

-- Start from defaults for the Red Reach company.
delete from public.tenant_security_settings;

------------------------------------------------------------
-- Defaults and who can change them
------------------------------------------------------------
select pg_temp.login('sales');
select pg_temp.expect(
  (select not maker_checker_enabled and credit_note_threshold_aed = 5000 and sensitive_fields_scope = 'manager_admin'
          and require_aal2 and session_aal = 'aal2' from public.rr_security_settings()),
  'defaults: maker-checker off, 5000 threshold, manager and admin, two step required');
select pg_temp.expect(pg_temp.fails($q$select public.rr_security_settings_update(true)$q$), 'sales cannot change security settings');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_security_settings (tenant_id, maker_checker_enabled) values ('a0000000-0000-4000-8000-000000000001', true)$q$),
  'no direct writes to the settings table');
select pg_temp.login_aal1('admin');
select pg_temp.expect(pg_temp.fails($q$select public.rr_security_settings_update(true)$q$), 'admin without two step cannot change settings');

------------------------------------------------------------
-- Two step in the database
------------------------------------------------------------
reset role;
set local request.jwt.claim.sub = '';
insert into public.hr_employees (id, employee_code, full_name) values ('f7000000-0000-4000-8000-000000000e01', 'P1B-1', 'Two Step Person');

select pg_temp.login_aal1('manager');
select pg_temp.expect(not exists (select 1 from public.hr_employees where id = 'f7000000-0000-4000-8000-000000000e01'),
  'manager without two step sees no HR rows');
select pg_temp.expect(pg_temp.fails($q$insert into public.hr_employees (employee_code, full_name) values ('P1B-X', 'x')$q$),
  'manager without two step cannot write HR rows');
select pg_temp.login('manager');
select pg_temp.expect(exists (select 1 from public.hr_employees where id = 'f7000000-0000-4000-8000-000000000e01'),
  'manager with two step sees HR rows');
select pg_temp.login_aal1('staff');
select pg_temp.expect(public.rr_aal2_ok(), 'staff do not need two step (no change for them)');

-- AI connector sessions carry their key instead of aal2.
select pg_temp.login_aal1('manager');
select set_config('request.jwt.claim.hm_mcp_key', 'f7000000-0000-4000-8000-0000000000aa', true);
select pg_temp.expect(public.rr_aal2_ok(), 'AI connector key session is not blocked by two step');
select set_config('request.jwt.claim.hm_mcp_key', '', true);

------------------------------------------------------------
-- Maker-checker can only be switched on with a second approver
------------------------------------------------------------
reset role;
update public.app_users set active = false where email = 'mt-manager@redreach.ae';
update public.app_users set active = false
  where tenant_id = 'a0000000-0000-4000-8000-000000000001' and role in ('admin', 'manager') and email <> 'mt-admin@redreach.ae';
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$select public.rr_security_settings_update(true)$q$),
  'maker-checker refused with only one admin or manager');
reset role;
update public.app_users set active = true where email = 'mt-manager@redreach.ae';
select pg_temp.login('admin');
select pg_temp.expect((select maker_checker_enabled from public.rr_security_settings_update(true, 1000)),
  'maker-checker switched on once a second approver exists');
select pg_temp.expect((select maker_checker_active from public.rr_security_settings()), 'maker-checker active');

------------------------------------------------------------
-- Approval requests: who asked and who decided come from the database
------------------------------------------------------------
reset role;
insert into public.payroll_runs (id, period_yyyy_mm) values ('f7000000-0000-4000-8000-0000000000d1', '2032-01');

select pg_temp.login('manager');
insert into public.approval_requests (object_type, object_id, action, requested_by)
values ('payroll_run', 'f7000000-0000-4000-8000-0000000000d1', 'approve_payroll',
        (select id from public.app_users where email = 'mt-admin@redreach.ae'));
select pg_temp.expect(
  (select requested_by = (select id from public.app_users where email = 'mt-manager@redreach.ae')
   from public.approval_requests where object_id = 'f7000000-0000-4000-8000-0000000000d1'),
  'requested_by is the signed in person, not what the browser sent');
select pg_temp.expect(pg_temp.fails($q$update public.payroll_runs set status = 'approved' where id = 'f7000000-0000-4000-8000-0000000000d1'$q$),
  'payroll cannot be approved without a checker');
select pg_temp.expect(pg_temp.fails($q$update public.approval_requests set status = 'approved' where object_id = 'f7000000-0000-4000-8000-0000000000d1'$q$),
  'maker cannot approve their own request');
select pg_temp.login('admin');
update public.approval_requests set status = 'approved' where object_id = 'f7000000-0000-4000-8000-0000000000d1';
select pg_temp.expect(pg_temp.fails($q$update public.approval_requests set status = 'rejected' where object_id = 'f7000000-0000-4000-8000-0000000000d1'$q$),
  'a decided request cannot be decided again');
update public.payroll_runs set status = 'approved' where id = 'f7000000-0000-4000-8000-0000000000d1';
select pg_temp.expect((select status = 'approved' from public.payroll_runs where id = 'f7000000-0000-4000-8000-0000000000d1'),
  'payroll approved once another person approved the request');

------------------------------------------------------------
-- Payment reversal
------------------------------------------------------------
reset role;
set local request.jwt.claim.sub = '';
insert into public.payment_log (id, invoice_ref, client, amount) values ('f7000000-0000-4000-8000-0000000000f1', 'RR-P1B-1', 'Client', 500);
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$insert into public.payment_log (invoice_ref, client, amount, external_ref) values ('RR-P1B-1', 'Client', -500, 'reversal:f7000000-0000-4000-8000-0000000000f1')$q$),
  'payment reversal refused without a checker');
insert into public.approval_requests (object_type, object_id, action) values ('payment_reversal', 'f7000000-0000-4000-8000-0000000000f1', 'reverse_payment');
select pg_temp.login('manager');
update public.approval_requests set status = 'approved' where object_type = 'payment_reversal';
select pg_temp.login('admin');
insert into public.payment_log (invoice_ref, client, amount, external_ref) values ('RR-P1B-1', 'Client', -500, 'reversal:f7000000-0000-4000-8000-0000000000f1');
select pg_temp.expect(exists (select 1 from public.payment_log where external_ref = 'reversal:f7000000-0000-4000-8000-0000000000f1'),
  'payment reversal allowed after a second person approved');
select pg_temp.expect(
  (select count(*) = 1 from public.payment_log where invoice_ref = 'RR-P1B-1' and amount > 0),
  'ordinary payments are not affected');

------------------------------------------------------------
-- Credit notes at or above the threshold (1000 here)
------------------------------------------------------------
reset role;
set local request.jwt.claim.sub = '';
insert into public.invoices (id, reference_number, client, amount, status, document_kind, finalised_at)
values ('f7000000-0000-4000-8000-0000000000c1', 'RR-P1B-INV', 'Client', 5000, 'Sent', 'invoice', now());
select pg_temp.login('admin');
insert into public.invoices (reference_number, client, amount, document_kind, credits_invoice_id, credit_reason_code)
values ('', 'Client', -999.99, 'credit_note', 'f7000000-0000-4000-8000-0000000000c1', 'other');
select pg_temp.expect(exists (select 1 from public.invoices where credits_invoice_id = 'f7000000-0000-4000-8000-0000000000c1' and amount = -999.99),
  'credit note under the threshold needs no checker');
select pg_temp.expect(pg_temp.fails($q$insert into public.invoices (reference_number, client, amount, document_kind, credits_invoice_id, credit_reason_code)
  values ('', 'Client', -1000, 'credit_note', 'f7000000-0000-4000-8000-0000000000c1', 'other')$q$),
  'credit note at the threshold refused without a checker');
insert into public.approval_requests (object_type, object_id, action, amount_aed) values ('credit_note', 'f7000000-0000-4000-8000-0000000000c1', 'create_credit_note', 1000);
select pg_temp.login('manager');
update public.approval_requests set status = 'approved' where object_type = 'credit_note';
select pg_temp.login('admin');
insert into public.invoices (reference_number, client, amount, document_kind, credits_invoice_id, credit_reason_code)
values ('', 'Client', -1000, 'credit_note', 'f7000000-0000-4000-8000-0000000000c1', 'other');
select pg_temp.expect(exists (select 1 from public.invoices where credits_invoice_id = 'f7000000-0000-4000-8000-0000000000c1' and amount = -1000),
  'large credit note allowed after a second person approved');

------------------------------------------------------------
-- Field permission scope
------------------------------------------------------------
select pg_temp.login('manager');
select pg_temp.expect(public.rr_sensitive_field_allowed('hr.basic_salary'), 'manager may see salaries by default');
select pg_temp.login('admin');
select public.rr_security_settings_update(null, null, 'admin_only');
select pg_temp.login('manager');
select pg_temp.expect(not public.rr_sensitive_field_allowed('hr.basic_salary'), 'admin_only scope: manager may not');
select pg_temp.expect(
  to_regprocedure('public.rr_fle_can_read(text)') is null or not public.rr_fle_can_read('hr.iban'),
  'Reveal follows the scope setting');
select pg_temp.login('admin');
select pg_temp.expect(public.rr_sensitive_field_allowed('hr.basic_salary'), 'admin_only scope: admin may');
select pg_temp.login_aal1('admin');
select pg_temp.expect(not public.rr_sensitive_field_allowed('hr.basic_salary'), 'no sensitive fields without two step');

------------------------------------------------------------
-- Maker-checker pauses itself when the second approver leaves
------------------------------------------------------------
reset role;
update public.app_users set active = false where email = 'mt-manager@redreach.ae';
select pg_temp.login('admin');
select pg_temp.expect(not (select maker_checker_active from public.rr_security_settings()),
  'with one approver left, maker-checker pauses so nobody is locked out');
reset role;
insert into public.payroll_runs (id, period_yyyy_mm) values ('f7000000-0000-4000-8000-0000000000d2', '2032-02');
select pg_temp.login('admin');
update public.payroll_runs set status = 'approved' where id = 'f7000000-0000-4000-8000-0000000000d2';
select pg_temp.expect((select status = 'approved' from public.payroll_runs where id = 'f7000000-0000-4000-8000-0000000000d2'),
  'single admin can finalise payroll while maker-checker is paused');

rollback;
