-- Fix for 20261375090000_multi_tenant_hardening.sql, section 3.
--
-- On a Supabase database anon has INSERT privilege on every table (row level
-- security decides), so the "skip tables visitors can insert into" check
-- skipped 28 tables (pipelines, HR employees, payroll, numbering, approvals,
-- webhooks...). Their tenant_id still defaulted to the Red Reach id, so a
-- second company's new rows in those tables would have been refused or put
-- in Red Reach. This moves them to rr_default_tenant_id(), keeping the literal
-- only where a policy lets signed out visitors insert (the website form).
--
-- Safe to re-run. Changes no existing rows.
do $$
declare
  r record;
begin
  for r in
    select c.relname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'tenant_id'
      and pg_get_expr(d.adbin, d.adrelid) like '%a0000000-0000-4000-8000-000000000001%'
      and not exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname
          and p.permissive = 'PERMISSIVE' and p.cmd in ('INSERT', 'ALL')
          and ('anon' = any (p.roles) or 'public' = any (p.roles))
      )
  loop
    execute format('alter table public.%I alter column tenant_id set default public.rr_default_tenant_id()', r.relname);
  end loop;
end $$;

notify pgrst, 'reload schema';
