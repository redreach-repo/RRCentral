-- HighMast Phase 4F: global tax and e-invoicing engine.
--
--   country_tax_profiles        196 countries, versioned reference data (seeded by
--                               20261369090100_country_tax_profiles_seed.sql).
--                               Not tenant data: every signed-in person reads it,
--                               nobody writes it through the API (a new version is
--                               a new migration).
--   tenant_tax_settings         per tenant: home country and region, US state rate,
--                               and the export / reverse charge footnote that
--                               Finance (managers) or an admin can edit.
--   tenant_compliance_providers per tenant: one tax provider (Stripe Tax, Avalara,
--                               TaxJar, custom webhook) and one e-invoicing ASP
--                               (Storecove, Pagero, ClearTax, Flick, Peppol webhook).
--                               Credentials are sealed with AES-256-GCM in the Edge
--                               Function integration-manage (HM_SECRET_BOX_KEY) and
--                               have no column grant at all. Sandbox and dry run on
--                               by default.
--   invoices (new columns)      tax snapshot (country, profile version, breakdown),
--                               e-invoice status, UUIDs, ASP log, credit note reason.
--                               original_invoice_id mirrors credits_invoice_id.
--   triggers                    tax snapshot locked with the invoice; e-invoice
--                               fields written only by the server (service role);
--                               a transmitted or cleared invoice and its lines are
--                               frozen at once (no 10-minute grace); a credit note
--                               needs a reason code and carries the original's
--                               e-invoice UUID.
--
-- Human in the loop: nothing here sends. Transmission is integration-manage
-- action einvoice_transmit with confirm: true from a signed-in manager or admin.
-- Safe to re-run. Needs 20261347090000_invoice_lock_credit_notes.sql.
--
-- To reverse:
--   drop trigger if exists rr_invoice_tax_lock on public.invoices;
--   drop trigger if exists rr_invoice_lines_einvoice_lock on public.line_items;
--   drop function if exists public.rr_invoice_tax_lock(), public.rr_invoice_lines_einvoice_lock();
--   alter table public.invoices drop column if exists original_invoice_id, drop column if exists tax_country,
--     drop column if exists tax_profile_version, drop column if exists tax_breakdown,
--     drop column if exists einvoice_status, drop column if exists einvoice_uuid,
--     drop column if exists original_einvoice_uuid, drop column if exists credit_reason_code,
--     drop column if exists einvoice_validated_at, drop column if exists einvoice_transmitted_at,
--     drop column if exists einvoice_cleared_at, drop column if exists asp_response_log;
--   drop table if exists public.tenant_compliance_providers, public.tenant_tax_settings, public.country_tax_profiles;

set client_min_messages = warning;

------------------------------------------------------------
-- 1. Country tax profiles (reference data, versioned)
------------------------------------------------------------
create table if not exists public.country_tax_profiles (
  id uuid primary key default gen_random_uuid(),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  country_name text not null,
  default_currency text not null check (default_currency ~ '^[A-Z]{3}$'),
  tax_system_name text not null,
  standard_rate numeric(6, 3) not null check (standard_rate >= 0 and standard_rate < 100),
  reduced_rates jsonb not null default '{}'::jsonb check (jsonb_typeof(reduced_rates) = 'object'),
  tax_id_label text not null default 'Tax ID',
  tax_id_regex text not null default '',
  einvoicing_standard text not null default 'UBL_2_1'
    check (einvoicing_standard in ('PINT_AE', 'ZATCA_SA', 'NIC_GST_IN', 'PEPPOL_BIS_3', 'BIR_EIS_PH', 'UBL_2_1')),
  export_zero_rate_note text not null default '',
  effective_from date not null,
  version integer not null check (version >= 1),
  created_at timestamptz not null default now(),
  unique (country_code, version)
);

alter table public.country_tax_profiles enable row level security;
revoke all on public.country_tax_profiles from anon, authenticated;
grant select on public.country_tax_profiles to authenticated;
drop policy if exists "Signed-in read" on public.country_tax_profiles;
create policy "Signed-in read" on public.country_tax_profiles for select to authenticated using (true);

-- The latest version per country.
create or replace view public.country_tax_profiles_current
with (security_invoker = true) as
  select distinct on (country_code) *
    from public.country_tax_profiles
   where effective_from <= current_date
   order by country_code, version desc;
revoke all on public.country_tax_profiles_current from anon, authenticated;
grant select on public.country_tax_profiles_current to authenticated;

------------------------------------------------------------
-- 2. Tenant tax settings
------------------------------------------------------------
create table if not exists public.tenant_tax_settings (
  tenant_id uuid primary key default public.rr_my_tenant_id() references public.tenants (id) on delete cascade,
  home_country text not null default 'AE' check (home_country ~ '^[A-Z]{2}$'),
  home_region text not null default '' check (length(home_region) <= 10),
  us_rate_percent numeric(6, 3) check (us_rate_percent is null or (us_rate_percent >= 0 and us_rate_percent < 20)),
  export_note text not null default '' check (length(export_note) <= 1000),
  einvoicing_enabled boolean not null default false,
  updated_by uuid references public.app_users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.tenant_tax_settings enable row level security;
revoke all on public.tenant_tax_settings from anon, authenticated;
grant select, insert, update on public.tenant_tax_settings to authenticated;
drop policy if exists "Tenant isolation" on public.tenant_tax_settings;
create policy "Tenant isolation" on public.tenant_tax_settings as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Staff read" on public.tenant_tax_settings;
create policy "Staff read" on public.tenant_tax_settings for select to authenticated using (public.rr_is_staff());
-- No finance role exists: managers (Finance) and admins edit.
drop policy if exists "Finance or admin write" on public.tenant_tax_settings;
create policy "Finance or admin write" on public.tenant_tax_settings for insert to authenticated
  with check (public.rr_is_manager_or_admin());
drop policy if exists "Finance or admin update" on public.tenant_tax_settings;
create policy "Finance or admin update" on public.tenant_tax_settings for update to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());

------------------------------------------------------------
-- 3. Compliance providers (sealed credentials)
------------------------------------------------------------
create table if not exists public.tenant_compliance_providers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null check (kind in ('tax', 'asp')),
  provider text not null check (
    (kind = 'tax' and provider in ('stripe_tax', 'avalara', 'taxjar', 'custom_webhook'))
    or (kind = 'asp' and provider in ('storecove', 'pagero', 'cleartax', 'flick', 'peppol_webhook'))
  ),
  credentials text not null check (credentials like 'hmgcm:v1:%'),
  key_last4 text not null default '' check (length(key_last4) <= 4),
  endpoint_host text not null default '',
  sandbox boolean not null default true,
  dry_run boolean not null default true,
  is_active boolean not null default true,
  last_tested_at timestamptz,
  last_test_status text not null default 'untested' check (last_test_status in ('untested', 'ok', 'failed')),
  last_test_message text not null default '',
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, kind)
);

alter table public.tenant_compliance_providers enable row level security;
revoke all on public.tenant_compliance_providers from anon, authenticated;
grant select (id, tenant_id, kind, provider, key_last4, endpoint_host, sandbox, dry_run, is_active,
  last_tested_at, last_test_status, last_test_message, created_by, created_at, updated_at)
  on public.tenant_compliance_providers to authenticated;
drop policy if exists "Tenant isolation" on public.tenant_compliance_providers;
create policy "Tenant isolation" on public.tenant_compliance_providers as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Admins read" on public.tenant_compliance_providers;
create policy "Admins read" on public.tenant_compliance_providers for select to authenticated
  using (public.rr_is_admin());

do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never reads" on public.tenant_compliance_providers;
    create policy "AI never reads" on public.tenant_compliance_providers as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
    drop policy if exists "AI never writes" on public.tenant_tax_settings;
    create policy "AI never writes" on public.tenant_tax_settings as restrictive for insert to authenticated
      with check (public.rr_mcp_key_id() is null);
  end if;
end $$;

------------------------------------------------------------
-- 4. Invoice columns
------------------------------------------------------------
alter table public.invoices add column if not exists tax_country text;
alter table public.invoices add column if not exists tax_profile_version integer;
alter table public.invoices add column if not exists tax_breakdown jsonb;
alter table public.invoices add column if not exists einvoice_status text not null default 'not_sent';
alter table public.invoices add column if not exists einvoice_uuid text;
alter table public.invoices add column if not exists original_einvoice_uuid text;
alter table public.invoices add column if not exists credit_reason_code text;
alter table public.invoices add column if not exists einvoice_validated_at timestamptz;
alter table public.invoices add column if not exists einvoice_transmitted_at timestamptz;
alter table public.invoices add column if not exists einvoice_cleared_at timestamptz;
alter table public.invoices add column if not exists asp_response_log jsonb not null default '[]'::jsonb;
alter table public.invoices add column if not exists original_invoice_id uuid generated always as (credits_invoice_id) stored;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_einvoice_status_check') then
    alter table public.invoices add constraint invoices_einvoice_status_check
      check (einvoice_status in ('not_sent', 'validated', 'transmitted', 'cleared', 'rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'invoices_credit_reason_code_check') then
    alter table public.invoices add constraint invoices_credit_reason_code_check
      check (credit_reason_code is null or credit_reason_code in
        ('price_correction', 'returned_goods', 'service_not_delivered', 'discount_after_sale', 'duplicate_invoice', 'cancelled_supply', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'invoices_tax_country_check') then
    alter table public.invoices add constraint invoices_tax_country_check
      check (tax_country is null or tax_country ~ '^[A-Z]{2}$');
  end if;
end $$;
create unique index if not exists invoices_einvoice_uuid on public.invoices (einvoice_uuid) where einvoice_uuid is not null;

------------------------------------------------------------
-- 5. Locks
------------------------------------------------------------
create or replace function public.rr_invoice_tax_lock()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  orig record;
  server boolean := current_user = 'service_role';
  frozen boolean;
begin
  if not public.rr_invoice_lock_enforced() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- E-invoice fields start empty; only the server moves them.
    if not server then
      new.einvoice_status := 'not_sent';
      new.einvoice_uuid := null;
      new.einvoice_validated_at := null;
      new.einvoice_transmitted_at := null;
      new.einvoice_cleared_at := null;
      new.asp_response_log := '[]'::jsonb;
    end if;
    if new.document_kind = 'credit_note' then
      if new.credit_reason_code is null then
        raise exception 'A credit note needs a reason code.' using errcode = 'P0001';
      end if;
      select i.einvoice_uuid into orig from public.invoices i where i.id = new.credits_invoice_id;
      new.original_einvoice_uuid := orig.einvoice_uuid;
    else
      new.credit_reason_code := null;
      new.original_einvoice_uuid := null;
    end if;
    return new;
  end if;

  -- UPDATE
  if not server then
    new.einvoice_status := old.einvoice_status;
    new.einvoice_uuid := old.einvoice_uuid;
    new.einvoice_validated_at := old.einvoice_validated_at;
    new.einvoice_transmitted_at := old.einvoice_transmitted_at;
    new.einvoice_cleared_at := old.einvoice_cleared_at;
    new.asp_response_log := old.asp_response_log;
  end if;
  new.credit_reason_code := old.credit_reason_code;
  new.original_einvoice_uuid := old.original_einvoice_uuid;

  -- The snapshot is part of the issued document. The first snapshot of an
  -- invoice issued before this migration may still be written once.
  if old.tax_breakdown is not null
     and (public.rr_invoice_locked(old.finalised_at) or old.einvoice_status in ('transmitted', 'cleared')) then
    if new.tax_breakdown is distinct from old.tax_breakdown
       or new.tax_country is distinct from old.tax_country
       or new.tax_profile_version is distinct from old.tax_profile_version then
      raise exception 'Invoice % is issued; its tax breakdown cannot change. Issue a credit note to correct it.', old.reference_number
        using errcode = 'P0001';
    end if;
  end if;

  -- Transmitted or cleared: frozen at once, also for the server (only status moves on).
  frozen := old.einvoice_status in ('transmitted', 'cleared');
  if frozen and (
       new.client is distinct from old.client
    or new.reference_number is distinct from old.reference_number
    or new.date is distinct from old.date
    or new.amount is distinct from old.amount
    or new.currency is distinct from old.currency
    or new.description is distinct from old.description
    or new.einvoice_uuid is distinct from old.einvoice_uuid) then
    raise exception 'Invoice % was sent as an e-invoice and cannot change. Issue a credit note to correct it.', old.reference_number
      using errcode = 'P0001';
  end if;
  if old.einvoice_status = 'cleared' and new.einvoice_status <> 'cleared' then
    raise exception 'A cleared e-invoice stays cleared.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.rr_invoice_tax_lock() from public;

-- Runs after rr_invoice_lock (triggers fire in name order).
drop trigger if exists rr_invoice_tax_lock on public.invoices;
create trigger rr_invoice_tax_lock
  before insert or update on public.invoices
  for each row execute function public.rr_invoice_tax_lock();

-- Lines of a transmitted or cleared invoice are frozen at once too.
create or replace function public.rr_invoice_lines_einvoice_lock()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  refs text[];
  sent text;
begin
  if not public.rr_invoice_lock_enforced() then
    return coalesce(new, old);
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.doc_type = 'Invoice' then
    refs := array_append(refs, old.reference);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.doc_type = 'Invoice' then
    refs := array_append(refs, new.reference);
  end if;
  if refs is null then
    return coalesce(new, old);
  end if;
  select i.reference_number into sent
    from public.invoices i
   where i.reference_number = any (refs) and i.einvoice_status in ('transmitted', 'cleared')
   limit 1;
  if sent is not null then
    raise exception 'Invoice % was sent as an e-invoice; its lines cannot change. Issue a credit note to correct it.', sent
      using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.rr_invoice_lines_einvoice_lock() from public;

drop trigger if exists rr_invoice_lines_einvoice_lock on public.line_items;
create trigger rr_invoice_lines_einvoice_lock
  before insert or update or delete on public.line_items
  for each row execute function public.rr_invoice_lines_einvoice_lock();

notify pgrst, 'reload schema';

-- Older blanket migrations add "Staff full access" / "Viewers read" on re-run: drop them again.
do $$
declare t text;
begin
  foreach t in array array['country_tax_profiles', 'tenant_tax_settings', 'tenant_compliance_providers'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop policy if exists "Authenticated users full access" on public.%I', t);
  end loop;
end $$;
