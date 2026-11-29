-- Sales lockdown: an admin gives a Sales user access to chosen existing
-- clients (Alfred 2026-11-29: "the admin will need to give access for those
-- clients to the sales guy").
--
-- public.sales_client_access: one row per (Sales user, client record). A
-- granted client counts as one of their clients everywhere the Sales lock
-- looks: the client record, its account, its leads (crm), quotes, invoices,
-- delivery notes, document lines, Client POs, uniforms, payments of those
-- invoices, contracts, deals and tickets of that account. They can also make
-- new quotes, invoices, delivery notes and POs for it, as for their own
-- clients. The account record and the leads stay read only (owners edit them).
--
-- A grant on a client that is later merged follows the surviving record.
-- Switching a person off (or the leaver button) removes their grants.
-- Admins grant and remove; managers and the person read. Every change is in the
-- audit log. The AI connector never writes grants.
--
-- Safe to re-run. Needs 20261332090000_sales_own_clients.sql and
-- 20261339090000_client_links.sql (client_id on crm).
--
-- To reverse: drop table public.sales_client_access cascade; then re-run
-- 20261332090000_sales_own_clients.sql sections 4, 5 and 7, and
-- 20261339090000_client_links.sql section 6.

do $$
begin
  if to_regprocedure('public.rr_sales_locked()') is null then
    raise exception 'Run sales-own-clients.sql (20261332090000) first';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'crm' and column_name = 'client_id'
  ) then
    raise exception 'Run client links (20261339090000_client_links.sql) first: crm.client_id is missing';
  end if;
end $$;

------------------------------------------------------------
-- 1. The grants
------------------------------------------------------------
create table if not exists public.sales_client_access (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  user_id uuid not null references public.app_users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  granted_by text not null default '',
  granted_at timestamptz not null default now(),
  unique (user_id, client_id)
);

create index if not exists sales_client_access_client_idx on public.sales_client_access (client_id);

comment on table public.sales_client_access is
  'Existing clients an admin opened to a Sales user (Settings, Users). The client then counts as theirs.';

create or replace function public.rr_sales_client_access_stamp()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  new.granted_by := coalesce(public.rr_current_email(), '');
  new.granted_at := now();
  -- Same company (tenant) as the client.
  select c.tenant_id into new.tenant_id from public.clients c where c.id = new.client_id;
  return new;
end;
$$;

drop trigger if exists rr_sales_client_access_stamp on public.sales_client_access;
create trigger rr_sales_client_access_stamp
  before insert or update on public.sales_client_access
  for each row execute function public.rr_sales_client_access_stamp();

-- Switching someone off removes their grants (the leaver button does this too).
create or replace function public.rr_sales_client_access_on_leave()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if old.active and not new.active then
    delete from public.sales_client_access where user_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists rr_sales_client_access_on_leave on public.app_users;
create trigger rr_sales_client_access_on_leave
  after update of active on public.app_users
  for each row execute function public.rr_sales_client_access_on_leave();

alter table public.sales_client_access enable row level security;
revoke all on public.sales_client_access from anon;
grant select, insert, update, delete on public.sales_client_access to authenticated;

do $$
declare
  p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'sales_client_access' loop
    execute format('drop policy if exists %I on public.sales_client_access', p.policyname);
  end loop;
end $$;

create policy "Tenant isolation" on public.sales_client_access as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
create policy "Managers and the person read client access" on public.sales_client_access
  for select to authenticated
  using (public.rr_is_manager_or_admin() or user_id = public.rr_current_user_id());
create policy "Admins grant client access" on public.sales_client_access
  for all to authenticated
  using (public.rr_is_admin()) with check (public.rr_is_admin());

do $$
begin
  if to_regprocedure('public.rr_audit_trigger()') is null then
    raise notice 'rr_audit_trigger missing, skipping audit on sales_client_access';
    return;
  end if;
  drop trigger if exists rr_audit on public.sales_client_access;
  create trigger rr_audit after insert or update or delete on public.sales_client_access
    for each row execute function public.rr_audit_trigger();
end $$;

------------------------------------------------------------
-- 2. Helpers: granted clients count as theirs
------------------------------------------------------------
-- Client ids granted to the signed-in user (and, after a merge, the survivor).
create or replace function public.rr_sales_granted_client_ids()
returns uuid[]
language sql
stable
security definer
set search_path = public, auth
as $$
  with me as (select public.rr_current_user_id() as id),
  g as (select x.client_id from public.sales_client_access x, me where x.user_id = me.id)
  select coalesce(array_agg(distinct v) filter (where v is not null), '{}'::uuid[])
  from (
    select g.client_id as v from g
    union all
    select c.merged_into from g join public.clients c on c.id = g.client_id
  ) s
$$;

-- Normalised names of the granted clients and their accounts.
create or replace function public.rr_sales_granted_keys()
returns text[]
language sql
stable
security definer
set search_path = public, auth
as $$
  with g as (select public.rr_sales_granted_client_ids() as ids),
  c as (select c.company_name, c.account_id from public.clients c, g where c.id = any (g.ids))
  select coalesce(array_agg(distinct k) filter (where k <> ''), '{}'::text[])
  from (
    select public.rr_normalize_company_name(c.company_name) as k from c
    union all
    select public.rr_normalize_company_name(a.name) from c join public.accounts a on a.id = c.account_id
  ) s
$$;

create or replace function public.rr_sales_account_ids()
returns uuid[]
language sql
stable
security definer
set search_path = public, auth
as $$
  with me as (select public.rr_current_user_id() as id)
  select coalesce(array_agg(distinct x) filter (where x is not null), '{}'::uuid[])
  from (
    select a.id as x from public.accounts a, me where a.owner_user_id = me.id
    union all
    select coalesce(s.account_id, c.account_id)
    from public.sales_client_access g
    join me on g.user_id = me.id
    join public.clients c on c.id = g.client_id
    left join public.clients s on s.id = c.merged_into
  ) t
$$;

create or replace function public.rr_sales_client_keys()
returns text[]
language sql
stable
security definer
set search_path = public, auth
as $$
  with me as (
    select public.rr_current_user_id() as id, public.rr_current_email() as email, public.rr_my_identities() as who
  ),
  names as (
    select a.name as n from public.accounts a, me
    where a.owner_user_id = me.id and a.deleted_at is null
    union all
    select c.company_name from public.clients c join public.accounts a on a.id = c.account_id, me
    where a.owner_user_id = me.id
    union all
    select c.company_name from public.clients c, me
    where lower(c.created_by) = me.email
    union all
    select l.company_name from public.crm l, me
    where l.deleted_at is null
      and (lower(btrim(l.owner)) = any (me.who)
        or (btrim(l.owner) = '' and lower(btrim(l.created_by)) = me.email))
    union all
    -- clients an admin granted (and the survivor of a merge), with their accounts
    select x.company_name from public.sales_client_access g
    join me on g.user_id = me.id
    join public.clients c on c.id = g.client_id
    join public.clients x on x.id in (c.id, c.merged_into)
    union all
    select a.name from public.sales_client_access g
    join me on g.user_id = me.id
    join public.clients c on c.id = g.client_id
    join public.clients x on x.id in (c.id, c.merged_into)
    join public.accounts a on a.id = x.account_id
  )
  select coalesce(array_agg(distinct k) filter (where k <> ''), '{}'::text[])
  from (select public.rr_normalize_company_name(n) as k from names) s
$$;

create or replace function public.rr_sales_client_ids()
returns uuid[]
language sql
stable
security definer
set search_path = public, auth
as $$
  -- Granted clients come in through rr_sales_client_keys / rr_sales_account_ids,
  -- plus the exact granted ids (a client with no usable name).
  with k as (
    select public.rr_current_email() as email,
           array(select g.client_id from public.sales_client_access g
                 where g.user_id = public.rr_current_user_id()) as granted,
           public.rr_sales_account_ids() as accounts, public.rr_sales_client_keys() as keys
  )
  select coalesce(array_agg(c.id), '{}'::uuid[])
  from public.clients c, k
  where lower(c.created_by) = k.email
     or c.id = any (k.granted)
     or c.account_id = any (k.accounts)
     or public.rr_normalize_company_name(c.company_name) = any (k.keys)
$$;

-- Leads: their own, plus leads of a granted client (read only, see section 3).
create or replace function public.rr_sales_crm_ids()
returns uuid[]
language sql
stable
security definer
set search_path = public, auth
as $$
  with k as (
    select public.rr_my_identities() as who, public.rr_current_email() as email,
           public.rr_sales_granted_client_ids() as granted, public.rr_sales_granted_keys() as keys
  )
  select coalesce(array_agg(l.id), '{}'::uuid[])
  from public.crm l, k
  where lower(btrim(l.owner)) = any (k.who)
     or (btrim(l.owner) = '' and lower(btrim(l.created_by)) = k.email)
     or l.client_id = any (k.granted)
     or (cardinality(k.keys) > 0 and public.rr_normalize_company_name(l.company_name) = any (k.keys))
$$;

-- Contracts, deals and tickets follow the account: a granted client's account is readable.
create or replace function public.rr_can_read_account(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from public.accounts a
    where a.id = target
      and (
        (public.rr_is_staff()
          and (not public.rr_sales_locked()
            or a.owner_user_id = public.rr_current_user_id()
            or a.id = any (public.rr_sales_account_ids())
            or public.rr_has_permission('clients.view_all')))
        or public.rr_current_role() = 'viewer'
        or (public.rr_current_role() = 'staff' and a.owner_user_id = public.rr_current_user_id())
      )
  )
$$;

do $$
declare
  f text;
begin
  foreach f in array array['rr_sales_granted_client_ids()', 'rr_sales_granted_keys()', 'rr_sales_account_ids()',
                           'rr_sales_client_keys()', 'rr_sales_client_ids()', 'rr_sales_crm_ids()',
                           'rr_can_read_account(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------
-- 3. Accounts and leads: read the granted ones (edit stays with the owner)
------------------------------------------------------------
drop policy if exists "Sales lock (read)" on public.accounts;
create policy "Sales lock (read)" on public.accounts as restrictive for select to authenticated
  using (
    not (select public.rr_sales_locked())
    or owner_user_id = public.rr_current_user_id()
    or id = any ((select public.rr_sales_account_ids())::uuid[])
    or (select public.rr_has_permission('clients.view_all'))
  );

drop policy if exists "Sales lock (read)" on public.crm;
create policy "Sales lock (read)" on public.crm as restrictive for select to authenticated
  using (
    not (select public.rr_sales_locked())
    or lower(btrim(owner)) = any ((select public.rr_my_identities())::text[])
    or (btrim(owner) = '' and lower(btrim(created_by)) = (select public.rr_current_email()))
    or id = any ((select public.rr_sales_crm_ids())::uuid[])
    or (select public.rr_has_permission('clients.view_all'))
  );

------------------------------------------------------------
-- 4. AI connector (MCP): never writes or deletes grants
------------------------------------------------------------
create or replace function public.rr_mcp_admin_never_write()
returns text[]
language sql
immutable
as $$
  select array[
    'app_users', 'app_settings', 'audit_log', 'fle_access_log', 'api_keys', 'mcp_keys',
    'webhook_endpoints', 'webhook_delivery_attempts', 'mail_accounts', 'mail_links',
    'gmail_connection', 'drive_connection', 'm365_connection', 'tenant_app_identities',
    'mfa_passkey_stubs', 'rate_limit_buckets', 'tenants', 'tenant_subscriptions',
    'tenant_country_packs', 'tenant_industry_packs', 'country_packs', 'industry_packs',
    'business_type_packs', 'numbering_sequences', 'pipelines', 'pipeline_stages',
    'record_rules', 'workflow_definitions', 'workflow_runs', 'custom_field_definitions',
    'sla_policies', 'retention_runs', 'event_outbox', 'dsr_requests',
    'hubspot_links', 'hubspot_sync_runs', 'usage_import_runs', 'digest_runs',
    'fireflies_webhook_events', 'fireflies_webhook_maps', 'ai_usage_log', 'app_errors',
    'activity_log', 'gl_accounts', 'user_permissions', 'delivery_project_members',
    'export_log', 'sign_in_log', 'sales_client_access'
  ]::text[]
$$;

do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is null then
    return;
  end if;
  drop policy if exists "AI never writes access" on public.sales_client_access;
  create policy "AI never writes access" on public.sales_client_access as restrictive for all to authenticated
    using (true) with check (public.rr_mcp_key_id() is null);
  drop policy if exists "MCP never deletes" on public.sales_client_access;
  create policy "MCP never deletes" on public.sales_client_access as restrictive for delete to authenticated
    using (public.rr_mcp_key_id() is null);
end $$;

notify pgrst, 'reload schema';
