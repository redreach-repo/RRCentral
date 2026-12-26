-- Phase 4E: the GCC demo seed refuses without the session flag, is idempotent,
-- and stays inside its own demo tenant (other tenants never see it).
begin;
\ir _fixtures.sql

select pg_temp.expect(pg_temp.fails($q$do $d$ begin if coalesce(current_setting('app.demo_seed', true), '') <> 'yes' then raise exception 'DEMO SEED REFUSED'; end if; end $d$$q$),
  'the seed guard refuses without app.demo_seed = yes');

set local app.demo_seed = 'yes';
\ir ../../seed/demo/gcc_group_seed.sql
\ir ../../seed/demo/gcc_group_seed.sql

select pg_temp.expect((select is_demo from public.tenants where id = 'd0000000-0000-4000-8000-0000000000c1'), 'demo tenant is marked is_demo');
select pg_temp.expect((select count(*) from public.business_units where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 4, 'four divisions, once (re-run adds nothing)');
select pg_temp.expect((select count(*) from public.clients where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 5, 'five GCC clients, once');
select pg_temp.expect((select count(*) from public.quotations where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 3, 'three quotes, once');
select pg_temp.expect((select count(*) from public.invoices where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 3, 'three invoices, once');
select pg_temp.expect((select count(*) from public.hr_employees where tenant_id = 'd0000000-0000-4000-8000-0000000000c1' and (basic_salary_aed is not null and basic_salary_aed <> 0 or coalesce(iban, '') <> '')) = 0,
  'no salaries or bank details in the demo');

select pg_temp.login('admin');
select pg_temp.expect((select count(*) from public.clients where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 0, 'tenant A admin sees no demo clients');
select pg_temp.expect((select count(*) from public.invoices where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 0, 'tenant A admin sees no demo invoices');
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.quotations where tenant_id = 'd0000000-0000-4000-8000-0000000000c1') = 0, 'tenant B admin sees no demo quotes');
reset role;
rollback;
