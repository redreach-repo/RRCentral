-- Multi-tenant hardening (Alfred, 2026-12-27): get HighMast ready for Company #2.
--
-- What this fixes (audit in docs/MULTI_TENANT_AUDIT.md):
--   1. Platform admin flag. tenants.is_platform_admin marks the Red Reach
--      tenant as the platform owner (set by id here, never by name). Admins of
--      that tenant are platform super-admins: rr_is_platform_admin(). No tenant
--      admin can set the flag, or change its own status, plan or demo fields.
--   2. Suspended or cancelled workspaces: rr_my_tenant_id() returns null for
--      their members, so every tenant locked table returns nothing to them.
--   3. New rows took the Red Reach tenant id by default on every table, so a
--      second company could not save anything (the tenant lock refused it).
--      Defaults now use rr_default_tenant_id(): the signed in member's tenant,
--      falling back to Red Reach only for server jobs with no signed in user.
--   4. app_settings was unique by key alone, so two companies could not both
--      have a companyName, TRN or logo. It is now unique per (tenant_id, key).
--      Settings that only the platform may hold (fle.* encryption switches)
--      are refused for other tenants. Database functions that read a setting
--      now read the caller's own tenant row (or Red Reach's for server jobs).
--   5. Names that had to be unique across every company (account references,
--      template versions, clause keys, vendor names, domains, SLA policies)
--      are now unique per tenant, so one company can no longer block another
--      or learn that a name exists there.
--   6. Generated PDFs: files were filed by document number only, so a second
--      company with the same invoice number could read or overwrite the
--      first company's PDF. New companies file under <tenant id>/...; the old
--      unprefixed paths stay readable only by the platform (Red Reach) tenant.
--   7. tenant-branding: private Storage bucket for each company's logo, at
--      <tenant id>/..., readable by that company's members only.
--
-- Safe to re-run. Changes no existing Red Reach data.

------------------------------------------------------------
-- 0. Catch-up: every business table has tenant_id and the tenant lock
------------------------------------------------------------
-- CI applies all migrations twice, so the M1 loop (20261213120000) stamps
-- tables made after it on the second pass. A database that ran each file once
-- can have later tables with no tenant_id and no tenant lock (for example
-- contract_clauses). Do the same stamping here, once, for any such table.
do $$
declare
  t text;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'tenants'
      and not exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = c.relname and column_name = 'tenant_id')
    order by 1
  loop
    execute format('alter table public.%I add column tenant_id uuid references public.tenants (id)', t);
    execute format('update public.%I set tenant_id = %L where tenant_id is null', t, 'a0000000-0000-4000-8000-000000000001');
    execute format('alter table public.%I alter column tenant_id set default %L::uuid', t, 'a0000000-0000-4000-8000-000000000001');
    raise notice 'tenant_id added to %', t;
  end loop;

  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'tenants'
      and not exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname
          and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL'
          and coalesce(p.qual, '') ~* 'tenant')
    order by 1
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', 'Tenant isolation', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated
         using (public.rr_same_tenant(tenant_id))
         with check (public.rr_same_tenant(tenant_id))',
      'Tenant isolation', t);
    raise notice 'tenant lock added to %', t;
  end loop;
end $$;

------------------------------------------------------------
-- 1. Platform admin flag
------------------------------------------------------------
alter table public.tenants add column if not exists is_platform_admin boolean not null default false;
-- Industry preset and contact kept on the tenant for the platform's Active Companies list.
alter table public.tenants add column if not exists industry_preset text not null default '';
alter table public.tenants add column if not exists signup_request_id uuid;

update public.tenants set is_platform_admin = true
where id = 'a0000000-0000-4000-8000-000000000001' and not is_platform_admin;

-- At most one platform tenant.
create unique index if not exists tenants_one_platform_admin
  on public.tenants ((true)) where is_platform_admin;

-- Tenant admins may rename their own workspace, nothing else on this row.
-- Runs as the caller (security invoker) so current_user is the API role.
create or replace function public.rr_tenants_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      raise exception 'Workspaces are created by the platform' using errcode = '42501';
    end if;
    if new.is_platform_admin is distinct from old.is_platform_admin
       or new.status is distinct from old.status
       or new.plan_id is distinct from old.plan_id
       or new.is_demo is distinct from old.is_demo
       or new.expires_at is distinct from old.expires_at
       or new.slug is distinct from old.slug
       or new.signup_request_id is distinct from old.signup_request_id then
      raise exception 'Only the platform can change this workspace setting' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists rr_tenants_guard on public.tenants;
create trigger rr_tenants_guard
  before insert or update on public.tenants
  for each row execute function public.rr_tenants_guard();

------------------------------------------------------------
-- 2. Members of suspended or cancelled workspaces see nothing
------------------------------------------------------------
create or replace function public.rr_my_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select au.tenant_id
  from public.app_users au
  join public.tenants t on t.id = au.tenant_id
  where lower(au.email) = public.rr_current_email()
    and au.active
    and t.status in ('active', 'trial')
  limit 1
$$;
revoke all on function public.rr_my_tenant_id() from public;
grant execute on function public.rr_my_tenant_id() to authenticated;

create or replace function public.rr_is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(public.rr_is_admin(), false)
    and exists (
      select 1 from public.tenants t
      where t.id = public.rr_my_tenant_id() and t.is_platform_admin
    )
$$;
revoke all on function public.rr_is_platform_admin() from public, anon;
grant execute on function public.rr_is_platform_admin() to authenticated, service_role;

-- The platform tenant's id, for server jobs (no signed in user).
create or replace function public.rr_platform_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select t.id from public.tenants t where t.is_platform_admin limit 1),
    'a0000000-0000-4000-8000-000000000001'::uuid)
$$;
revoke all on function public.rr_platform_tenant_id() from public, anon;
grant execute on function public.rr_platform_tenant_id() to authenticated, service_role;

------------------------------------------------------------
-- 3. Default tenant on insert: the caller's own
------------------------------------------------------------
-- Runs as the caller: a signed in member (API role authenticated) gets their own
-- tenant; server jobs and SQL run by the owner get the platform tenant.
create or replace function public.rr_default_tenant_id()
returns uuid
language sql
stable
set search_path = public, auth
as $$
  select case when current_user = 'authenticated'
              then coalesce(public.rr_my_tenant_id(), public.rr_platform_tenant_id())
              else public.rr_platform_tenant_id() end
$$;
revoke all on function public.rr_default_tenant_id() from public, anon;
grant execute on function public.rr_default_tenant_id() to authenticated, service_role;

-- Every tenant_id column still defaulting to the Red Reach literal moves to the
-- function. Tables that signed out visitors insert into (the website form) keep
-- the literal: those rows are Red Reach's by design.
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
      -- Supabase grants anon INSERT on every table (RLS decides), so look at the
      -- policies: keep the literal only where a policy lets visitors insert.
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

------------------------------------------------------------
-- 4. app_settings: one row per (tenant, key)
------------------------------------------------------------
update public.app_settings set tenant_id = 'a0000000-0000-4000-8000-000000000001' where tenant_id is null;
alter table public.app_settings alter column tenant_id set not null;
alter table public.app_settings alter column tenant_id set default public.rr_default_tenant_id();

do $$
declare
  pk_cols text;
begin
  select string_agg(a.attname, ',' order by array_position(i.indkey::int[], a.attnum::int))
    into pk_cols
  from pg_index i
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
  where i.indrelid = 'public.app_settings'::regclass and i.indisprimary;
  if pk_cols is distinct from 'tenant_id,key' then
    alter table public.app_settings drop constraint if exists app_settings_pkey;
    alter table public.app_settings add constraint app_settings_pkey primary key (tenant_id, key);
  end if;
end $$;

-- Settings only the platform tenant may hold: the field encryption switches are
-- read across the whole database, so a second copy would be ambiguous.
create or replace function public.rr_app_settings_tenant_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.key ilike 'fle.%' and new.tenant_id is distinct from public.rr_platform_tenant_id() then
    raise exception 'This setting is managed by the platform' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists rr_app_settings_tenant_guard on public.app_settings;
create trigger rr_app_settings_tenant_guard
  before insert or update on public.app_settings
  for each row execute function public.rr_app_settings_tenant_guard();

-- Edge Functions read a secret setting here. Without a tenant this is the
-- platform (Red Reach) tenant's value, as before.
create or replace function public.rr_app_secret_for(p_tenant uuid, p_key text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.app_settings;
begin
  select * into s from public.app_settings where key = p_key and tenant_id = p_tenant;
  if not found then
    return null;
  end if;
  if s.value_enc is not null and coalesce(s.value, '') = '' then
    return public.rr_fle_decrypt(s.value_enc);
  end if;
  return s.value;
end;
$$;
create or replace function public.rr_app_secret(p_key text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.rr_app_secret_for(public.rr_platform_tenant_id(), p_key)
$$;

revoke all on function public.rr_app_secret(text) from public, anon, authenticated;
grant execute on function public.rr_app_secret(text) to service_role;
revoke all on function public.rr_app_secret_for(uuid, text) from public, anon, authenticated;
grant execute on function public.rr_app_secret_for(uuid, text) to service_role;

-- Same functions as before, reading the caller's own tenant row.
create or replace function public.rr_sales_export_cap()
returns integer
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(
    (select nullif(btrim(s.value), '')::integer from public.app_settings s
     where s.key = 'salesExportDailyCap' and btrim(s.value) ~ '^[0-9]+$'
       and s.tenant_id = public.rr_default_tenant_id()),
    10
  )
$$;

create or replace function public.rr_ai_can_approve(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.rr_can_write_account(p_account)
    and exists (select 1 from public.accounts a where a.id = p_account and public.rr_same_tenant(a.tenant_id))
    and (
      coalesce((select value from public.app_settings
                where key = 'ai.approvals.require_manager' and tenant_id = public.rr_default_tenant_id()), '') <> 'true'
      or public.rr_is_manager_or_admin()
    )
$$;

------------------------------------------------------------
-- 5. Unique names per tenant, not across every company
------------------------------------------------------------
do $$
declare
  r record;
  con text;
begin
  for r in
    select * from (values
      ('accounts', 'accounts_reference_key', 'accounts_reference_tenant_key', '(tenant_id, reference) where reference <> '''''),
      ('agreement_templates', 'agreement_templates_version_key', 'agreement_templates_version_tenant_key', '(tenant_id, version)'),
      ('agreement_templates', 'agreement_templates_one_approved', 'agreement_templates_one_approved_tenant', '(tenant_id) where status = ''approved'''),
      ('nda_templates', 'nda_templates_version_key', 'nda_templates_version_tenant_key', '(tenant_id, version)'),
      ('nda_templates', 'nda_templates_one_approved', 'nda_templates_one_approved_tenant', '(tenant_id) where status = ''approved'''),
      ('contract_clauses', 'contract_clauses_key_uidx', 'contract_clauses_key_tenant_uidx', '(tenant_id, clause_key)'),
      ('vendors', 'vendors_company_name_lower_idx', 'vendors_company_name_tenant_idx', '(tenant_id, lower(company_name))'),
      ('owned_domains', 'owned_domains_name_lower_idx', 'owned_domains_name_tenant_idx', '(tenant_id, lower(domain_name))'),
      ('sla_policies', 'sla_policies_account_type_uniq', 'sla_policies_account_type_tenant_uniq', '(tenant_id, account_type) where applies_to = ''account_type''')
    ) as v(tbl, old_name, new_name, def)
  loop
    -- Shared reference tables without a tenant column stay as they are.
    if to_regclass('public.' || r.tbl) is null or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = r.tbl and column_name = 'tenant_id') then
      continue;
    end if;
    select conname into con from pg_constraint
    where conrelid = ('public.' || r.tbl)::regclass and conname = r.old_name;
    if con is not null then
      execute format('alter table public.%I drop constraint %I', r.tbl, r.old_name);
    elsif to_regclass('public.' || r.old_name) is not null then
      execute format('drop index public.%I', r.old_name);
    end if;
    execute format('create unique index if not exists %I on public.%I %s', r.new_name, r.tbl, r.def);
  end loop;
end $$;

------------------------------------------------------------
-- 6. Generated PDFs: tenant prefixed paths for every company but Red Reach
------------------------------------------------------------
-- Which document a file name belongs to. Accepts quotes/RR-01-26007.pdf (Red
-- Reach's existing files) and <tenant uuid>/quotes/Q-0001.pdf (everyone else).
create or replace function public.rr_generated_pdf_doc(p_name text)
returns table (doc_table text, doc_number text)
language sql
immutable
as $$
  with p as (
    select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
                then substr(p_name, 38) else p_name end as rest
  )
  select case split_part(p.rest, '/', 1)
           when 'quotes' then 'quotations'
           when 'invoices' then 'invoices'
           when 'delivery-notes' then 'delivery_notes'
         end,
         nullif(regexp_replace(substr(p.rest, length(split_part(p.rest, '/', 1)) + 2), '\.pdf$', ''), '')
  from p
  where p.rest ~ '^(quotes|invoices|delivery-notes)/[A-Za-z0-9._-]{1,80}\.pdf$'
$$;

-- The tenant a file belongs to: its uuid prefix, or the platform tenant for old paths.
create or replace function public.rr_generated_pdf_tenant_ok(p_name text)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
      then split_part(p_name, '/', 1) = coalesce(public.rr_my_tenant_id()::text, '-')
    else public.rr_my_tenant_id() is not null and public.rr_my_tenant_id() = public.rr_platform_tenant_id()
  end
$$;
grant execute on function public.rr_generated_pdf_tenant_ok(text) to authenticated;

create or replace function public.rr_generated_pdf_visible(p_name text)
returns boolean
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  d record;
  found_it boolean := false;
begin
  if not coalesce(public.rr_generated_pdf_tenant_ok(p_name), false) then
    return false;
  end if;
  select * into d from public.rr_generated_pdf_doc(p_name);
  if d.doc_table is null or d.doc_number is null then
    return false;
  end if;
  if d.doc_table = 'quotations' then
    select exists (select 1 from public.quotations q
                   where coalesce(nullif(q.reference_number, ''), q.quote_id) = d.doc_number) into found_it;
  elsif d.doc_table = 'invoices' then
    select exists (select 1 from public.invoices i where i.reference_number = d.doc_number) into found_it;
  elsif d.doc_table = 'delivery_notes' then
    select exists (select 1 from public.delivery_notes n where n.reference_number = d.doc_number) into found_it;
  end if;
  return coalesce(found_it, false);
end $$;
grant execute on function public.rr_generated_pdf_visible(text) to authenticated;

------------------------------------------------------------
-- 7. tenant-branding bucket (company logos), private, per tenant
------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Supabase Storage here: skipping the tenant-branding bucket.';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('tenant-branding', 'tenant-branding', false, 2097152,
          array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
  on conflict (id) do update set public = false, file_size_limit = 2097152,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

  drop policy if exists "Tenant branding: members read own" on storage.objects;
  create policy "Tenant branding: members read own" on storage.objects
    for select to authenticated
    using (bucket_id = 'tenant-branding'
           and split_part(name, '/', 1) = coalesce(public.rr_my_tenant_id()::text, '-'));

  drop policy if exists "Tenant branding: admins add" on storage.objects;
  create policy "Tenant branding: admins add" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'tenant-branding' and public.rr_is_admin()
                and split_part(name, '/', 1) = coalesce(public.rr_my_tenant_id()::text, '-'));

  drop policy if exists "Tenant branding: admins replace" on storage.objects;
  create policy "Tenant branding: admins replace" on storage.objects
    for update to authenticated
    using (bucket_id = 'tenant-branding' and public.rr_is_admin()
           and split_part(name, '/', 1) = coalesce(public.rr_my_tenant_id()::text, '-'))
    with check (bucket_id = 'tenant-branding' and public.rr_is_admin()
                and split_part(name, '/', 1) = coalesce(public.rr_my_tenant_id()::text, '-'));

  drop policy if exists "Tenant branding: admins remove" on storage.objects;
  create policy "Tenant branding: admins remove" on storage.objects
    for delete to authenticated
    using (bucket_id = 'tenant-branding' and public.rr_is_admin()
           and split_part(name, '/', 1) = coalesce(public.rr_my_tenant_id()::text, '-'));
end $$;

notify pgrst, 'reload schema';
