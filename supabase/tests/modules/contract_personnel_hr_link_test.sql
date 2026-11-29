-- Nominated personnel linked to HR employees (20261348090000_contract_personnel_hr_link.sql).
-- Managers and admins link; sales, viewers and staff cannot; same company only;
-- one employee once per contract; removing the employee keeps the nomination.
begin;
\ir _fixtures.sql

-- Locked Sales: no "see company money" switch.
delete from public.user_permissions
where user_id = (select id from public.app_users where email = 'mt-sales@redreach.ae');

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('7c000000-0000-4000-8000-000000000001', 'Link Client Ltd', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('7c000000-0000-4000-8000-000000000002', 'Sales Link LLC', 'mt-sales@redreach.ae', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;
insert into public.service_contracts (id, client_id, title, start_date, contract_number) values
  ('7d000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'Deployment', '2026-11-01', 'FZC-CA-2026-0201'),
  ('7d000000-0000-4000-8000-000000000002', '7c000000-0000-4000-8000-000000000002', 'Sales deployment', '2026-11-01', 'FZC-CA-2026-0202');
insert into public.hr_employees (id, tenant_id, employee_code, full_name, employment_status) values
  ('7e100000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'HL-1', 'Jane Doe', 'active'),
  ('7e100000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'HL-2', 'Sam Roe', 'active'),
  ('7e100000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000001', 'HL-B', 'Other Co Person', 'active');

\ir ../../migrations/20261348090000_contract_personnel_hr_link.sql
\ir ../../migrations/20261348090000_contract_personnel_hr_link.sql
set client_min_messages = notice;

------------------------------------------------------------
-- manager links and unlinks
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.contract_personnel (id, contract_id, full_legal_name, assignment_start, employee_id)
values ('7e000000-0000-4000-8000-000000000001', '7d000000-0000-4000-8000-000000000001', 'JANE Q DOE', '2026-11-01',
        '7e100000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select employee_id = '7e100000-0000-4000-8000-000000000001' from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000001'),
  'manager nominates a person linked to their HR employee');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel (contract_id, full_legal_name, assignment_start, employee_id)
  values ('7d000000-0000-4000-8000-000000000001', 'Jane again', '2026-11-01', '7e100000-0000-4000-8000-000000000001')$q$),
  'the same employee cannot be nominated twice on one contract');
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_personnel set employee_id = '7e100000-0000-4000-8000-000000000009'
  where id = '7e000000-0000-4000-8000-000000000001'$q$),
  'an employee of another company cannot be linked');
update public.contract_personnel set employee_id = null where id = '7e000000-0000-4000-8000-000000000001';
update public.contract_personnel set employee_id = '7e100000-0000-4000-8000-000000000001' where id = '7e000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select employee_id is not null from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000001'),
  'manager unlinks and links again');
reset role;

select pg_temp.login('admin');
update public.contract_personnel set employee_id = '7e100000-0000-4000-8000-000000000002' where id = '7e000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select employee_id = '7e100000-0000-4000-8000-000000000002' from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000001'),
  'admin changes the link');
update public.contract_personnel set employee_id = '7e100000-0000-4000-8000-000000000001' where id = '7e000000-0000-4000-8000-000000000001';
reset role;

------------------------------------------------------------
-- sales: can still nominate and edit, cannot touch the link
------------------------------------------------------------
select pg_temp.login('sales');
insert into public.contract_personnel (id, contract_id, full_legal_name, assignment_start)
values ('7e000000-0000-4000-8000-000000000002', '7d000000-0000-4000-8000-000000000002', 'Sales Person', '2026-11-01');
select pg_temp.expect(
  (select count(*) from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000002') = 1,
  'sales still nominates people without a link');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel (contract_id, full_legal_name, assignment_start, employee_id)
  values ('7d000000-0000-4000-8000-000000000002', 'Linked by sales', '2026-11-01', '7e100000-0000-4000-8000-000000000002')$q$),
  'sales cannot link a person to an HR employee');
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_personnel set employee_id = '7e100000-0000-4000-8000-000000000002'
  where id = '7e000000-0000-4000-8000-000000000002'$q$),
  'sales cannot set the link later');
update public.contract_personnel set notes = 'edited by sales' where id = '7e000000-0000-4000-8000-000000000002';
select pg_temp.expect(
  (select notes = 'edited by sales' from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000002'),
  'sales edits other fields as before');
select pg_temp.expect((select count(*) from public.hr_employees) = 0, 'sales still sees no HR people');
reset role;

-- A linked person on the sales client's contract: sales cannot unlink it.
update public.contract_personnel set employee_id = '7e100000-0000-4000-8000-000000000002'
where id = '7e000000-0000-4000-8000-000000000002';
select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_personnel set employee_id = null where id = '7e000000-0000-4000-8000-000000000002'$q$),
  'sales cannot remove the link');
update public.contract_personnel set notes = 'still editable' where id = '7e000000-0000-4000-8000-000000000002';
select pg_temp.expect(
  (select notes = 'still editable' and employee_id is not null from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000002'),
  'sales edits a linked person and the link stays');
reset role;

------------------------------------------------------------
-- staff, viewer, another company
------------------------------------------------------------
select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.contract_personnel where employee_id is not null) = 0, 'staff sees no links');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_personnel set employee_id = null where id = '7e000000-0000-4000-8000-000000000001'$q$)
  or (select employee_id is not null from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000001'),
  'viewer cannot change the link');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.contract_personnel where id::text like '7e000000%') = 0,
  'another company sees none of our links');
reset role;

------------------------------------------------------------
-- removing the HR employee keeps the nomination
------------------------------------------------------------
delete from public.hr_employees where id = '7e100000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select employee_id is null from public.contract_personnel where id = '7e000000-0000-4000-8000-000000000001'),
  'removing the HR employee clears the link and keeps the person');

rollback;
