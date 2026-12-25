-- Phase 3A My Space: self-access only, no pay/IBAN/ID leaks, leave, overtime,
-- renewals, payslips, policies, approvals never by yourself or the AI.
begin;
\ir _fixtures.sql

-- Staff user is an employee (linked by app user), Sales user by email only,
-- and one employee with sensitive data nobody else may read.
insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, employment_status, basic_salary_aed, app_user_id, iban, job_title, department, birthday, birthday_private)
select 'e3a00000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'MS-1', 'Staff Self', 'mt-staff@redreach.ae',
       'active', 12000, u.id, 'AE070331234567890123456', 'Coordinator', 'Ops', date '1990-05-04', false
from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, employment_status, basic_salary_aed, iban, birthday, birthday_private)
values
  ('e3a00000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'MS-2', 'Sales Self', 'mt-sales@redreach.ae', 'active', 9000, 'AE000000000000000000002', date '1991-01-01', true),
  ('e3a00000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'MS-3', 'Other Person', 'other@redreach.ae', 'active', 30000, 'AE000000000000000000003', null, true);
insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, employment_status, app_user_id)
select 'e3a00000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'MS-4', 'Manager Self', 'mt-manager@redreach.ae', 'active', u.id
from public.app_users u where u.email = 'mt-manager@redreach.ae';

insert into public.hr_employee_documents (id, tenant_id, employee_id, doc_type, title, doc_number, expires_on)
values
  ('e3a10000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000001', 'passport', 'Passport', 'P1234567', current_date + 20),
  ('e3a10000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000003', 'emirates_id', 'Emirates ID', '784-1990-1234567-1', current_date + 5);

insert into public.hr_leave_requests (id, tenant_id, employee_id, leave_type, starts_on, ends_on, days, status)
values ('e3a20000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000003',
        'sick', current_date, current_date + 1, 2, 'approved'),
       ('e3a20000-0000-4000-8000-000000000033', 'a0000000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000003',
        'annual', current_date + 30, current_date + 31, 2, 'pending');

insert into public.payroll_runs (id, tenant_id, period_yyyy_mm, status)
values ('e3a30000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '1999-01', 'approved'),
       ('e3a30000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', to_char(current_date, 'YYYY-MM'), 'draft');
insert into public.payroll_lines (tenant_id, run_id, employee_id, basic_aed, allowances_aed, deductions_aed)
values ('a0000000-0000-4000-8000-000000000001', 'e3a30000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000001', 12000, 500, 100),
       ('a0000000-0000-4000-8000-000000000001', 'e3a30000-0000-4000-8000-000000000002', 'e3a00000-0000-4000-8000-000000000001', 12000, 0, 0),
       ('a0000000-0000-4000-8000-000000000001', 'e3a30000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000003', 30000, 0, 0);

------------------------------------------------------------
-- Self access
------------------------------------------------------------
select pg_temp.login('staff');
select pg_temp.expect(public.rr_my_employee_id() = 'e3a00000-0000-4000-8000-000000000001', 'staff is linked to their employee row by app user');
select pg_temp.expect((public.rr_my_profile()->>'full_name') = 'Staff Self', 'my profile returns my name');
select pg_temp.expect(not (public.rr_my_profile() ? 'basic_salary_aed') and not (public.rr_my_profile() ? 'iban')
                      and position('AE07' in public.rr_my_profile()::text) = 0 and position('12000' in public.rr_my_profile()::text) = 0,
                      'my profile has no salary or IBAN');
select pg_temp.expect((select count(*) from public.hr_employees) = 0, 'staff still cannot read hr_employees directly');
select pg_temp.expect((select count(*) from public.hr_employee_documents) = 0, 'staff still cannot read the employee file directly');
select pg_temp.expect((select count(*) from public.rr_my_documents()) = 1, 'my documents: only my own');
select pg_temp.expect((select number_hint from public.rr_my_documents()) = '****4567', 'my documents: number masked to last 4');
select pg_temp.expect(not exists (select 1 from public.rr_company_directory() d where d.full_name = 'Other Person' and d.birthday_day_month <> ''),
                      'directory hides private birthdays');
select pg_temp.expect(exists (select 1 from public.rr_company_directory() d where d.full_name = 'Other Person' and d.away_today),
                      'directory shows who is away today');
select pg_temp.expect(position('784-1990' in (select string_agg(d::text, ',') from public.rr_company_directory() d)) = 0
                      and position('30000' in (select string_agg(d::text, ',') from public.rr_company_directory() d)) = 0,
                      'directory leaks no ID numbers or salaries');
select pg_temp.expect((select leave_type from public.rr_team_away(current_date, current_date + 7) where full_name = 'Other Person') = 'away',
                      'team calendar hides the leave type (sick) from staff');
select pg_temp.expect((select count(*) from public.hr_leave_requests) = 0, 'staff reads no one else''s leave rows');

-- Payslips: finalised runs only, my line only.
select pg_temp.expect((select count(*) from public.rr_my_payslips()) = 1, 'payslips: only the finalised run');
select pg_temp.expect((select net from public.rr_my_payslips()) = 12400, 'payslip net is my own net pay');

-- Profile update.
select pg_temp.expect((public.rr_my_profile_update('IN', null, true)->>'holiday_region') = 'IN', 'I can set my holiday region');
select pg_temp.expect((public.rr_my_profile()->>'birthday_private')::boolean, 'I can hide my birthday');

-- Leave: request, balances, cancel.
select pg_temp.expect((select allocated from public.rr_my_leave_balances() where leave_type = 'annual') = 30, 'annual allowance defaults to 30 days');
select pg_temp.expect((public.rr_my_leave_request('annual', current_date + 10, current_date + 12, 3, 'Trip')).status = 'pending', 'I can request leave');
select pg_temp.expect((select pending from public.rr_my_leave_balances(extract(year from current_date + 10)::int) where leave_type = 'annual') = 3, 'pending days show on the balance');
select pg_temp.expect(pg_temp.fails($q$select public.rr_my_leave_request('annual', current_date + 11, current_date + 11, 1, '')$q$), 'overlapping leave is refused');
select pg_temp.expect(pg_temp.fails($q$select public.rr_my_leave_request('lieu', current_date + 40, current_date + 40, 1, '')$q$), 'lieu leave needs a lieu balance');
select pg_temp.expect((select count(*) from public.hr_leave_requests) = 1, 'staff reads their own leave rows');
select pg_temp.expect(pg_temp.fails($q$select public.rr_hr_leave_decide('e3a20000-0000-4000-8000-000000000033', 'cancel', '')$q$),
                      'staff cannot cancel someone else''s leave');
select pg_temp.expect(pg_temp.fails($q$select public.rr_hr_leave_decide((select id from public.hr_leave_requests limit 1), 'approve', '')$q$),
                      'staff cannot approve leave');

-- Overtime.
select pg_temp.expect((public.rr_my_overtime_request(current_date - 1, 4, 'leave', 'Launch')).status = 'pending', 'I can ask for overtime as leave');
select pg_temp.expect((public.rr_my_overtime_request(date_trunc('month', current_date)::date, 2, 'pay', 'Stock count')).status = 'pending', 'I can ask for overtime as pay');

-- Renewal upload: own folder only.
select pg_temp.expect(pg_temp.fails($q$select public.rr_my_document_renewal('e3a10000-0000-4000-8000-000000000003', '', current_date + 400,
  'a0000000-0000-4000-8000-000000000001/e3a00000-0000-4000-8000-000000000001/x.pdf', 'x.pdf')$q$), 'I cannot renew someone else''s document');
select pg_temp.expect(pg_temp.fails($q$select public.rr_my_document_renewal('e3a10000-0000-4000-8000-000000000001', '', current_date + 400,
  'a0000000-0000-4000-8000-000000000001/e3a00000-0000-4000-8000-000000000003/x.pdf', 'x.pdf')$q$), 'renewal scan must be in my own folder');
select pg_temp.expect((public.rr_my_document_renewal('e3a10000-0000-4000-8000-000000000001', '', current_date + 400,
  'a0000000-0000-4000-8000-000000000001/e3a00000-0000-4000-8000-000000000001/passport.pdf', 'passport.pdf')).status = 'pending',
  'I can send a renewal scan for HR approval');
reset role;

------------------------------------------------------------
-- Manager decisions
------------------------------------------------------------
select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.hr_overtime_requests) = 2, 'manager sees overtime requests');
select pg_temp.expect((public.rr_hr_overtime_decide((select id from public.hr_overtime_requests where compensation = 'leave'), 'approve')).lieu_days = 0.5,
                      'approved overtime as leave adds half a day for 4 hours');
select pg_temp.expect((public.rr_hr_overtime_decide((select id from public.hr_overtime_requests where compensation = 'pay'), 'approve')).amount = 125,
                      'approved overtime as pay: 12000/30/8 x 1.25 x 2 = 125');
select pg_temp.expect((public.rr_hr_leave_decide((select id from public.hr_leave_requests where employee_id = 'e3a00000-0000-4000-8000-000000000001'), 'approve', 'ok')).status = 'approved',
                      'manager approves leave');
select pg_temp.expect((public.rr_hr_renewal_decide((select id from public.hr_document_renewals limit 1), 'approve')).status = 'approved',
                      'manager approves the renewal');
select pg_temp.expect((select expires_on from public.hr_employee_documents where id = 'e3a10000-0000-4000-8000-000000000001') = current_date + 400,
                      'approved renewal moves the document expiry date');
-- Own requests: a manager cannot approve their own leave.
insert into public.hr_leave_requests (id, tenant_id, employee_id, leave_type, starts_on, ends_on, days, status)
values ('e3a20000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'e3a00000-0000-4000-8000-000000000004',
        'annual', current_date + 50, current_date + 50, 1, 'pending');
select pg_temp.expect(pg_temp.fails($q$select public.rr_hr_leave_decide('e3a20000-0000-4000-8000-000000000004', 'approve', '')$q$),
                      'a manager cannot approve their own leave');
select pg_temp.expect((public.rr_hr_leave_decide('e3a20000-0000-4000-8000-000000000004', 'cancel', '')).status = 'canceled',
                      'a manager can cancel their own leave');
select pg_temp.expect((select leave_type from public.rr_team_away(current_date, current_date + 7) where full_name = 'Other Person') = 'sick',
                      'managers see the leave type on the team calendar');
select pg_temp.expect(public.rr_payroll_generate_lines('e3a30000-0000-4000-8000-000000000002') >= 1, 'payroll calculate runs');
reset role;
select pg_temp.expect((select allowances_aed from public.payroll_lines where run_id = 'e3a30000-0000-4000-8000-000000000002'
                       and employee_id = 'e3a00000-0000-4000-8000-000000000001') = 125,
                      'approved overtime as pay lands in that month''s payroll allowances');

select pg_temp.login('staff');
select pg_temp.expect((select allocated from public.rr_my_leave_balances(extract(year from current_date - 1)::int) where leave_type = 'lieu') = 0.5, 'lieu balance shows approved overtime');
select pg_temp.expect((select taken from public.rr_my_leave_balances(extract(year from current_date + 10)::int) where leave_type = 'annual') = 3, 'approved leave counts as taken');
select pg_temp.expect((public.rr_hr_leave_decide((select id from public.hr_leave_requests where employee_id = 'e3a00000-0000-4000-8000-000000000001'), 'cancel', '')).status = 'canceled',
                      'I can cancel my approved leave before it starts');
reset role;

------------------------------------------------------------
-- Policies
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.company_policies (id, tenant_id, code, title, body) values
  ('e3a40000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'hr-001', 'Leave policy', 'Version one');
reset role;
select pg_temp.login('staff');
select pg_temp.expect((select code from public.company_policies where id = 'e3a40000-0000-4000-8000-000000000001') = 'HR-001', 'staff reads policies (code upper case)');
select pg_temp.expect(pg_temp.fails($q$update public.company_policies set title = 'x' where id = 'e3a40000-0000-4000-8000-000000000001' returning 1$q$)
                      or not exists (select 1 from public.company_policies where title = 'x'), 'staff cannot change policies');
select pg_temp.expect((public.rr_policy_acknowledge('e3a40000-0000-4000-8000-000000000001')).policy_version = 1, 'I acknowledge version 1');
reset role;
update public.company_policies set body = 'Version two' where id = 'e3a40000-0000-4000-8000-000000000001';
select pg_temp.expect((select version from public.company_policies where id = 'e3a40000-0000-4000-8000-000000000001') = 2, 'new wording bumps the version');
select pg_temp.login('sales');
select pg_temp.expect((select count(*) from public.policy_acknowledgements) = 0, 'other people do not see my acknowledgements');
select pg_temp.expect(public.rr_my_employee_id() = 'e3a00000-0000-4000-8000-000000000002', 'sales is linked by email');
select pg_temp.expect((select count(*) from public.hr_overtime_requests) = 0, 'sales sees no one else''s overtime');
reset role;

------------------------------------------------------------
-- AI connector, viewers, other tenants
------------------------------------------------------------
select pg_temp.login('staff');
select set_config('request.jwt.claims', '{"hm_mcp_key":"00000000-0000-0000-0000-000000000000"}', true);
select pg_temp.expect(pg_temp.fails($q$select public.rr_my_overtime_request(current_date, 1, 'pay', '')$q$)
, 'the AI connector cannot ask for overtime');
select set_config('request.jwt.claims', '', true);
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.rr_company_directory()) = 0, 'tenant B sees nobody from tenant A');
select pg_temp.expect((select count(*) from public.hr_overtime_requests) = 0, 'tenant B reads no tenant A overtime');
reset role;
select pg_temp.login('stranger');
select pg_temp.expect(pg_temp.fails($q$select public.rr_my_profile()$q$), 'strangers cannot use My Space');
reset role;

rollback;
