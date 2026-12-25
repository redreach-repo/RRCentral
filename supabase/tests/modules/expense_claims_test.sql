-- Phase 3B expense claims: own claims only, approver is never the claimant,
-- paid claims post to the ledger and write an expenses row + project cost line.
begin;
\ir _fixtures.sql
select pg_temp.expect(not exists (select 1 from pg_policies where schemaname = 'public'
  and tablename in ('hr_leave_type_defaults','hr_leave_allowances','hr_overtime_requests','hr_document_renewals','company_policies','policy_acknowledgements','expense_claims','timesheets')
  and policyname in ('Staff full access', 'Viewers read')), 'no blanket staff or viewer policy on Phase 3 tables');

insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, employment_status, app_user_id)
select 'e3b00000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'EC-S', 'Claim Staff', 'mt-staff@redreach.ae', 'active', u.id
from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, employment_status, app_user_id)
select 'e3b00000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'EC-M', 'Claim Manager', 'mt-manager@redreach.ae', 'active', u.id
from public.app_users u where u.email = 'mt-manager@redreach.ae';
insert into public.delivery_projects (id, tenant_id, name) values
  ('e3b10000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Claim project');

select pg_temp.login('staff');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_save('{"amount":"100","vat_amount":"5"}'::jsonb, true)$q$),
                      'cannot submit without a receipt');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_save('{"amount":"100","vat_amount":"100"}'::jsonb)$q$),
                      'VAT must be less than the amount');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_save('{"amount":"100","receipt_path":"a0000000-0000-4000-8000-000000000001/e3b00000-0000-4000-8000-000000000002/r.pdf"}'::jsonb, true)$q$),
                      'receipt must be in my own folder');
select pg_temp.expect((public.rr_expense_claim_save(
  '{"amount":"105","vat_amount":"5","category":"travel","merchant":"Taxi","link_type":"project","project_id":"e3b10000-0000-4000-8000-000000000001",
    "receipt_path":"a0000000-0000-4000-8000-000000000001/e3b00000-0000-4000-8000-000000000001/taxi.pdf","receipt_name":"taxi.pdf"}'::jsonb, true)).status = 'submitted',
  'I can submit a claim with a receipt');
select pg_temp.expect((select claim_number from public.expense_claims limit 1) like 'EC-____-0001', 'claim gets a number');
select pg_temp.expect((public.rr_expense_claim_save(
  '{"amount":"50","currency":"USD","fx_rate":"3.6725","receipt_path":"a0000000-0000-4000-8000-000000000001/e3b00000-0000-4000-8000-000000000001/x.png"}'::jsonb)).amount_aed = 183.63,
  'foreign currency converts to AED with exact rounding');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_decide((select id from public.expense_claims where status = 'submitted'), 'approve')$q$),
                      'staff cannot approve claims');
reset role;

select pg_temp.login('manager');
-- The manager's own claim.
select pg_temp.expect((public.rr_expense_claim_save(
  '{"amount":"20","receipt_path":"a0000000-0000-4000-8000-000000000001/e3b00000-0000-4000-8000-000000000002/m.pdf"}'::jsonb, true)).status = 'submitted',
  'a manager can claim too');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_decide((select id from public.expense_claims where employee_id = 'e3b00000-0000-4000-8000-000000000002'), 'approve')$q$),
                      'a manager cannot approve their own claim');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_decide((select id from public.expense_claims where merchant = 'Taxi'), 'reject', '')$q$),
                      'rejecting needs a reason');
select pg_temp.expect((public.rr_expense_claim_decide((select id from public.expense_claims where merchant = 'Taxi'), 'approve')).status = 'approved',
                      'manager approves the staff claim');
select pg_temp.expect((select j.status from public.gl_journals j join public.expense_claims c on c.approval_journal_id = j.id where c.merchant = 'Taxi') = 'posted',
                      'approval posts a journal');
select pg_temp.expect((select sum(l.credit) from public.gl_journal_lines l join public.expense_claims c on c.approval_journal_id = l.journal_id
                       join public.gl_accounts a on a.id = l.account_id where c.merchant = 'Taxi' and a.code = '2200') = 105,
                      'approval credits employee claims payable');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_mark_paid((select id from public.expense_claims where merchant = 'Taxi'), current_date, '')$q$),
                      'paying needs a reference');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_mark_paid((select id from public.expense_claims where merchant = 'Taxi'), current_date, 'TRF1',
  'a0000000-0000-4000-8000-000000000001/e3b00000-0000-4000-8000-000000000001/notproof.pdf')$q$),
                      'proof must be in the claim proof folder');
select pg_temp.expect((public.rr_expense_claim_mark_paid((select id from public.expense_claims where merchant = 'Taxi'), current_date, 'TRF1',
  'a0000000-0000-4000-8000-000000000001/e3b00000-0000-4000-8000-000000000001/proof/p.pdf')).status = 'paid',
  'manager marks the claim paid');
reset role;
select pg_temp.expect((select e.amount from public.expenses e join public.expense_claims c on c.expense_id = e.id where c.merchant = 'Taxi') = 105
                      and (select e.category from public.expenses e join public.expense_claims c on c.expense_id = e.id where c.merchant = 'Taxi') = 'Employee claim',
                      'paid claim writes an expenses row');
select pg_temp.expect((select amount_aed from public.project_cost_lines where project_id = 'e3b10000-0000-4000-8000-000000000001') = 100,
                      'paid claim adds a project cost line (net of VAT)');
select pg_temp.expect((select count(*) from public.gl_journals j join public.expense_claims c on c.payment_journal_id = j.id where c.merchant = 'Taxi' and j.status = 'posted') = 1,
                      'payment posts a journal');

-- Maker-checker on: the approver cannot also pay.
insert into public.tenant_security_settings (tenant_id, maker_checker_enabled) values ('a0000000-0000-4000-8000-000000000001', true)
on conflict (tenant_id) do update set maker_checker_enabled = true;
select pg_temp.login('admin');
select pg_temp.expect((public.rr_expense_claim_decide((select id from public.expense_claims where employee_id = 'e3b00000-0000-4000-8000-000000000002'), 'approve')).status = 'approved',
                      'admin approves the manager''s claim');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_mark_paid((select id from public.expense_claims where employee_id = 'e3b00000-0000-4000-8000-000000000002'), current_date, 'TRF2')$q$),
                      'maker-checker: the approver cannot mark it paid');
reset role;

select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.expense_claims) = 2, 'staff sees only their own claims');
select pg_temp.expect(pg_temp.fails($q$update public.expense_claims set amount = 1 returning 1$q$)
                      or not exists (select 1 from public.expense_claims where amount = 1), 'staff cannot edit claims directly');
select pg_temp.expect(pg_temp.fails($q$select public.rr_expense_claim_save(jsonb_build_object('id', (select id from public.expense_claims where merchant = 'Taxi'), 'amount', '1'))$q$),
                      'a decided claim cannot be changed');
select pg_temp.expect((public.rr_expense_claim_cancel((select id from public.expense_claims where currency = 'USD'))).status = 'canceled', 'I can cancel my draft');
reset role;
select pg_temp.login('sales');
select pg_temp.expect((select count(*) from public.expense_claims) = 0, 'sales sees no one else''s claims');
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.expense_claims) = 0, 'tenant B sees no tenant A claims');
reset role;

rollback;
