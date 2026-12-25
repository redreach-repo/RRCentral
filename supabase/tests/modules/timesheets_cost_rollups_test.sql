-- Phase 3C: weekly timesheets lock hours, cost rates are manager-only,
-- prospecting cost per deal and client delivery margin add up.
begin;
\ir _fixtures.sql

insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, employment_status, app_user_id)
select 'e3c00000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'TS-S', 'Time Staff', 'mt-staff@redreach.ae', 'active', u.id
from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.accounts (id, tenant_id, type, name, owner_user_id)
select 'e3c10000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'ai_crm_client', 'Margin Client Account', u.id
from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.clients (id, tenant_id, company_name, account_id)
values ('e3c20000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Margin Client LLC', 'e3c10000-0000-4000-8000-000000000001');
insert into public.sales_deals (id, tenant_id, account_id, stage, next_action, next_action_date)
values ('e3c30000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e3c10000-0000-4000-8000-000000000001', 'lead', 'Call', current_date);
insert into public.invoices (tenant_id, client, client_id, reference_number, date, amount, status)
values ('a0000000-0000-4000-8000-000000000001', 'Margin Client LLC', 'e3c20000-0000-4000-8000-000000000001', 'RR-TS-1', current_date, 1050, 'Sent');
insert into public.line_items (tenant_id, doc_type, reference, amount, vat_amount, line_total)
values ('a0000000-0000-4000-8000-000000000001', 'Invoice', 'RR-TS-1', 1000, 50, 1050);

select pg_temp.login('staff');
insert into public.time_entries (account_id, user_id, user_email, date, hours, category, tenant_id)
select 'e3c10000-0000-4000-8000-000000000001', u.id, u.email, date_trunc('week', current_date)::date, 3, 'build', 'a0000000-0000-4000-8000-000000000001'
from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.time_entries (account_id, user_id, user_email, date, hours, category, deal_kind, deal_id, tenant_id)
select 'e3c10000-0000-4000-8000-000000000001', u.id, u.email, date_trunc('week', current_date)::date, 2, 'leads', 'ai_crm', 'e3c30000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001'
from public.app_users u where u.email = 'mt-staff@redreach.ae';
select pg_temp.expect(pg_temp.fails($q$insert into public.time_entries (account_id, user_id, date, hours, deal_kind, deal_id)
  select 'e3c10000-0000-4000-8000-000000000001', public.rr_current_user_id(), current_date, 1, 'ai_crm', gen_random_uuid()$q$),
  'a deal link must point at a real deal');
select pg_temp.expect((public.rr_timesheet_submit(current_date)).total_hours = 5, 'I submit my week (5 hours)');
select pg_temp.expect(pg_temp.fails($q$insert into public.time_entries (account_id, user_id, date, hours)
  select 'e3c10000-0000-4000-8000-000000000001', public.rr_current_user_id(), date_trunc('week', current_date)::date, 1$q$),
  'a submitted week is locked');
select pg_temp.expect(pg_temp.fails($q$select public.rr_timesheet_decide((select id from public.timesheets limit 1), 'approve')$q$),
                      'I cannot approve my own timesheet');
select pg_temp.expect((public.rr_timesheet_withdraw(current_date)).status = 'draft', 'I can take a submitted week back');
select pg_temp.expect((public.rr_timesheet_submit(current_date)).status = 'submitted', 'and submit it again');
select pg_temp.expect(pg_temp.fails($q$select public.rr_hr_cost_rate_set('e3c00000-0000-4000-8000-000000000001', 50)$q$), 'staff cannot set cost rates');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_prospecting_cost_per_deal()$q$), 'staff cannot see costs');
reset role;

select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_hr_cost_rates()$q$), 'sales cannot read cost rates');
select pg_temp.expect((select count(*) from public.timesheets) = 0, 'sales sees no one else''s timesheets');
reset role;

select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$select public.rr_timesheet_decide((select id from public.timesheets limit 1), 'reject', '')$q$), 'rejecting needs a note');
select pg_temp.expect((public.rr_timesheet_decide((select id from public.timesheets limit 1), 'approve')).status = 'approved', 'manager approves the week');
select public.rr_hr_cost_rate_set('e3c00000-0000-4000-8000-000000000001', 50);
select pg_temp.expect((select hourly_cost_rate from public.rr_hr_cost_rates() where employee_id = 'e3c00000-0000-4000-8000-000000000001') = 50, 'manager sets and reads the cost rate');
select pg_temp.expect((select total_cost from public.rr_prospecting_cost_per_deal() where deal_id = 'e3c30000-0000-4000-8000-000000000001') = 100
                      and (select outcome from public.rr_prospecting_cost_per_deal() where deal_id = 'e3c30000-0000-4000-8000-000000000001') = 'open',
                      'prospecting cost: 2 hours x 50 on an open deal');
select pg_temp.expect((select revenue from public.rr_client_delivery_margin() where client_id = 'e3c20000-0000-4000-8000-000000000001') = 1000,
                      'delivery margin revenue is net of invoice VAT');
select pg_temp.expect((select margin from public.rr_client_delivery_margin() where client_id = 'e3c20000-0000-4000-8000-000000000001') = 850,
                      'delivery margin: 1000 less 3 delivery hours x 50');
reset role;
select pg_temp.expect((select count(*) from public.fle_access_log where field_key = 'hr.hourly_cost_rate') >= 2, 'cost rate reads and writes are logged');

select pg_temp.login('staff');
select pg_temp.expect(pg_temp.fails($q$delete from public.time_entries where hours = 3 returning 1$q$)
                      or exists (select 1 from public.time_entries where hours = 3), 'approved week hours cannot be deleted by staff');
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.timesheets) = 0, 'tenant B sees no tenant A timesheets');
select pg_temp.expect((select count(*) from public.rr_client_delivery_margin()) = 0, 'tenant B sees no tenant A margins');
reset role;

rollback;
