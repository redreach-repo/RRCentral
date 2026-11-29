-- Nominated personnel (20261345090000_contract_personnel.sql). Dated terms that
-- are never rewritten, private passports, one access check per role, another
-- company and the AI connector.
begin;
\ir _fixtures.sql

-- Locked Sales: no "see company money" switch.
delete from public.user_permissions
where user_id = (select id from public.app_users where email = 'mt-sales@redreach.ae');

insert into public.clients (id, company_name, created_by, tenant_id) values
  ('6c000000-0000-4000-8000-000000000001', 'CTRM Next Ltd', 'mt-manager@redreach.ae', 'a0000000-0000-4000-8000-000000000001'),
  ('6c000000-0000-4000-8000-000000000002', 'Sales Client LLC', 'mt-sales@redreach.ae', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;
insert into public.service_contracts (id, client_id, title, start_date, contract_number) values
  ('6d000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-000000000001', 'Growth services', '2026-11-02', 'FZC-CA-2026-0101'),
  ('6d000000-0000-4000-8000-000000000002', '6c000000-0000-4000-8000-000000000002', 'Sales client work', '2026-11-01', 'FZC-OW-2026-0102');

\ir ../../migrations/20261345090000_contract_personnel.sql
set client_min_messages = notice;

------------------------------------------------------------
-- manager: nominate a person with terms and a passport
------------------------------------------------------------
select pg_temp.login('manager');
insert into public.contract_personnel (id, contract_id, full_legal_name, nationality, assignment_start, tenant_id)
values ('6e000000-0000-4000-8000-000000000001', '6d000000-0000-4000-8000-000000000001', '  JANE   Q  DOE ', 'Canadian',
        '2026-11-02', 'b0000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select full_legal_name = 'JANE Q DOE' and tenant_id = 'a0000000-0000-4000-8000-000000000001' and created_by = 'mt-manager@redreach.ae'
     from public.contract_personnel where id = '6e000000-0000-4000-8000-000000000001'),
  'manager nominates a person; tenant from the contract; spaces tidied, spelling kept');
insert into public.contract_personnel_terms (id, personnel_id, effective_from, role_title, engagement_basis, monthly_rate, currency, nomination_date)
values ('6f000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-000000000001', '2026-11-02', 'Growth Specialist',
        'full_time', 15000, 'aed', '2026-11-01');
select pg_temp.expect(
  (select effective_to is null and currency = 'AED' from public.contract_personnel_terms where id = '6f000000-0000-4000-8000-000000000001'),
  'first terms are current');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel_terms (personnel_id, effective_from, role_title, monthly_rate)
  values ('6e000000-0000-4000-8000-000000000001', '2026-10-01', 'Too early', 1)$q$),
  'terms cannot start before the assignment');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel_terms (personnel_id, effective_from, role_title, engagement_basis, monthly_rate)
  values ('6e000000-0000-4000-8000-000000000001', '2026-12-01', 'Part timer', 'part_time', 1)$q$),
  'part-time needs hours per week');

-- A raise from 1 January: a new row, the old one closes on 31 December.
insert into public.contract_personnel_terms (id, personnel_id, effective_from, role_title, engagement_basis, hours_per_week, monthly_rate, currency)
values ('6f000000-0000-4000-8000-000000000002', '6e000000-0000-4000-8000-000000000001', '2027-01-01', 'Senior Growth Specialist',
        'part_time', 30, 18000, 'AED');
select pg_temp.expect(
  (select effective_to = '2026-12-31' and role_title = 'Growth Specialist' and monthly_rate = 15000
     from public.contract_personnel_terms where id = '6f000000-0000-4000-8000-000000000001'),
  'a change closes the old terms the day before and keeps its title and rate');
-- No update policy: the change is refused (0 rows) and the trigger blocks
-- even a superuser.
update public.contract_personnel_terms set monthly_rate = 99999 where id = '6f000000-0000-4000-8000-000000000001';
update public.contract_personnel_terms set effective_to = '2026-11-30' where id = '6f000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select monthly_rate = 15000 and effective_to = '2026-12-31' from public.contract_personnel_terms where id = '6f000000-0000-4000-8000-000000000001'),
  'saved terms are never changed, not even the closing date');
reset role;
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_personnel_terms set monthly_rate = 99999 where id = '6f000000-0000-4000-8000-000000000001'$q$),
  'the database refuses a change to saved terms from anyone');
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel_terms (personnel_id, effective_from, role_title, monthly_rate)
  values ('6e000000-0000-4000-8000-000000000001', '2026-12-15', 'Back-dated', 1)$q$),
  'history is added to, never inserted before the current terms');
select pg_temp.expect(pg_temp.fails($q$
  delete from public.contract_personnel_terms where id = '6f000000-0000-4000-8000-000000000001'$q$),
  'only the latest terms can be removed');
delete from public.contract_personnel_terms where id = '6f000000-0000-4000-8000-000000000002';
select pg_temp.expect(
  (select effective_to is null from public.contract_personnel_terms where id = '6f000000-0000-4000-8000-000000000001'),
  'removing the latest terms opens the one before again');
insert into public.contract_personnel_terms (personnel_id, effective_from, role_title, monthly_rate)
values ('6e000000-0000-4000-8000-000000000001', '2027-01-01', 'Senior Growth Specialist', 18000);

insert into public.contract_personnel_passports (personnel_id, passport_no) values ('6e000000-0000-4000-8000-000000000001', ' ab 123 456 ');
select pg_temp.expect(
  (select passport_no = 'AB123456' from public.contract_personnel_passports where personnel_id = '6e000000-0000-4000-8000-000000000001'),
  'manager stores the passport number');
select pg_temp.expect(pg_temp.fails($q$
  update public.contract_personnel set contract_id = '6d000000-0000-4000-8000-000000000002'
  where id = '6e000000-0000-4000-8000-000000000001'$q$),
  'a person cannot move to another contract');
update public.contract_personnel set assignment_end = '2027-06-30' where id = '6e000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select assignment_end = '2027-06-30' from public.contract_personnel where id = '6e000000-0000-4000-8000-000000000001'),
  'the assignment end date can be set');
reset role;

------------------------------------------------------------
-- admin reads the passport
------------------------------------------------------------
select pg_temp.login('admin');
select pg_temp.expect((select count(*) from public.contract_personnel_passports where personnel_id::text like '6e000000%') = 1,
  'admin reads passports');
reset role;

------------------------------------------------------------
-- sales (locked): own client's contract only; never passports
------------------------------------------------------------
select pg_temp.login('sales');
select pg_temp.expect((select count(*) from public.contract_personnel where id::text like '6e000000%') = 0,
  'locked sales sees nobody on other people''s contracts');
select pg_temp.expect((select count(*) from public.contract_personnel_terms where id::text like '6f000000%') = 0,
  'nor their terms');
insert into public.contract_personnel (id, contract_id, full_legal_name, assignment_start)
values ('6e000000-0000-4000-8000-000000000002', '6d000000-0000-4000-8000-000000000002', 'John Smith', '2026-11-01');
insert into public.contract_personnel_terms (personnel_id, effective_from, role_title, monthly_rate)
values ('6e000000-0000-4000-8000-000000000002', '2026-11-01', 'Analyst', 9000);
select pg_temp.expect((select count(*) from public.contract_personnel_terms where personnel_id = '6e000000-0000-4000-8000-000000000002') = 1,
  'sales nominates a person on their own client''s contract');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel (contract_id, full_legal_name, assignment_start)
  values ('6d000000-0000-4000-8000-000000000001', 'Not mine', '2026-11-01')$q$),
  'sales cannot add people to someone else''s contract');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel_passports (personnel_id, passport_no) values ('6e000000-0000-4000-8000-000000000002', 'X1')$q$),
  'sales cannot store passports');
select pg_temp.expect((select count(*) from public.contract_personnel_passports) = 0, 'sales never reads passports');
delete from public.contract_personnel_terms where personnel_id = '6e000000-0000-4000-8000-000000000002';
select pg_temp.expect((select count(*) from public.contract_personnel_terms where personnel_id = '6e000000-0000-4000-8000-000000000002') = 1,
  'sales cannot remove terms');
reset role;

------------------------------------------------------------
-- staff, viewer, another company
------------------------------------------------------------
select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.contract_personnel) = 0, 'staff sees no personnel');
select pg_temp.expect((select count(*) from public.contract_personnel_terms) = 0, 'staff sees no terms');
reset role;

-- Re-running an older migration adds "Viewers read" to every table; passports stay closed.
create policy "Viewers read" on public.contract_personnel_passports for select to authenticated
  using (public.rr_current_role() = 'viewer');

select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.contract_personnel_terms where personnel_id = '6e000000-0000-4000-8000-000000000001') = 2,
  'viewer reads terms history');
select pg_temp.expect((select count(*) from public.contract_personnel_passports) = 0, 'viewer never reads passports');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.contract_personnel (contract_id, full_legal_name, assignment_start)
  values ('6d000000-0000-4000-8000-000000000001', 'Viewer try', '2026-11-01')$q$),
  'viewer cannot nominate');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.contract_personnel where id::text like '6e000000%') = 0,
  'another company sees none of our personnel');
select pg_temp.expect((select count(*) from public.contract_personnel_passports) = 0,
  'another company sees no passports');
reset role;

select pg_temp.expect(
  exists (select 1 from pg_policies where tablename = 'contract_personnel_passports' and policyname = 'AI never sees passports')
  or to_regprocedure('public.rr_mcp_key_id()') is null,
  'AI connector keys never see passports');

rollback;
