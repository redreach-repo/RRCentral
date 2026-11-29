-- Service contracts and the invoices raised against them (Alfred 2026-11-29:
-- "We do have contracts with them. These can be consultancy agreements,
-- marketing agreements, outsourced work agreements. Which we have to raise an
-- invoice for them at the end of the month ... Within the invoice section, we
-- should be able to raise the invoice and link the contract with it.")
--
-- * service_contracts   one row per signed agreement with a client: contract
--                       number (e.g. FZC-CA-2026-0001, unique per company),
--                       type (consultancy, marketing, outsourced work, other),
--                       title, the client's licence / registration number
--                       (legal name, address and TRN stay on the client
--                       record), our signatory and the client's, both signing
--                       dates, the date the agreement is dated, start and end,
--                       billing cycle, optional fixed fee per cycle, currency,
--                       VAT, payment terms (text + days for the due date), the
--                       invoice line wording and a link to the signed PDF.
--                       Always tied to a client record (clients.id).
-- * invoices.service_contract_id, service_period_start, service_period_end
--                       the contract an invoice bills and the period it covers
--                       (e.g. 1 to 30 Nov 2026). All optional: every other
--                       invoice is untouched. A period can have more than one
--                       invoice (extra work); the app warns, it is not blocked.
--
-- Nothing is raised or sent on its own: the app lists the contracts still to
-- invoice for a month, and a person presses Raise invoice.
--
-- This is separate from public.contracts (AI CRM packages on an account with
-- automatic billing, 20261030090000_contract_billing.sql), which is unchanged.
--
-- Nominated personnel per contract follow in the next SQL file.
--
-- Access (same as invoices):
--   admin / manager / sales  read, add, change, archive
--   viewer                   read only
--   staff                    no access (no money)
--   delete for good          admin / manager only (archive is the normal way)
--   Sales users who are locked to their own clients only see and write
--   contracts of their clients (their own, or granted by an admin).
--   Plus tenant isolation; the tenant always comes from the client.
-- AI connector keys: read only (same department as invoices), never write.
--
-- Client merge: when a client is merged into another, its contracts move to
-- the client kept, and move back if the merge is undone.
--
-- Changes to existing data: none. Safe to re-run.
-- Run after client links (20261339090000) and client merge (20261341090000).
--
-- To reverse:
--   drop trigger if exists rr_service_contract_invoice_check on public.invoices;
--   drop function if exists public.rr_service_contract_invoice_check();
--   alter table public.invoices drop column if exists service_period_end,
--     drop column if exists service_period_start, drop column if exists service_contract_id;
--   drop trigger if exists rr_service_contracts_follow_merge on public.clients;
--   drop function if exists public.rr_service_contracts_follow_merge();
--   drop table if exists public.service_contracts;
--   drop function if exists public.rr_service_contract_stamp();

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.clients') is null or to_regclass('public.invoices') is null
     or to_regclass('public.tenants') is null then
    raise exception 'Run the platform tenancy SQL first (clients, invoices or tenants is missing).';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'clients' and column_name = 'merged_into'
  ) then
    raise exception 'Run client merge (20261341090000_client_merge.sql) first: clients.merged_into is missing.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Contracts
------------------------------------------------------------
create table if not exists public.service_contracts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  client_id uuid not null references public.clients (id) on delete restrict,
  title text not null check (length(trim(title)) > 0),
  contract_type text not null default 'consultancy'
    check (contract_type in ('consultancy', 'marketing', 'outsourced', 'other')),
  -- Our contract number, e.g. FZC-CA-2026-0001 (unique per company when set).
  contract_number text not null default '',
  -- Client's trade licence / registration number as on the agreement.
  client_licence_no text not null default '',
  our_signatory text not null default '',
  our_signed_on date,
  client_signatory text not null default '',
  client_signed_on date,
  -- The date the agreement is dated ("Consultancy Agreement ... dated 2 November 2026").
  contract_date date,
  -- Division that invoices it (01, 02, 03 ...); blank = pick on the invoice.
  division_code text not null default '',
  status text not null default 'active'
    check (status in ('draft', 'active', 'on_hold', 'ended', 'cancelled')),
  start_date date not null,
  end_date date,
  billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'quarterly', 'yearly')),
  -- Fixed fee per billing cycle, before VAT (0 = billed from the people on it).
  fee_amount numeric(14, 2) not null default 0 check (fee_amount >= 0),
  currency text not null default 'AED' check (currency ~ '^[A-Z]{3}$'),
  vat_mode text not null default 'standard' check (vat_mode in ('standard', 'zero')),
  payment_terms text not null default '',
  -- Days from the invoice date to the due date (e.g. 30).
  payment_days integer check (payment_days is null or payment_days between 0 and 365),
  -- Wording for the invoice line; the month is added after it.
  invoice_line text not null default '',
  -- Link to the signed agreement (Google Drive or any URL).
  document_url text not null default '',
  notes text not null default '',
  -- Set while the contract sits on the survivor of a client merge.
  merged_from_client_id uuid references public.clients (id) on delete set null,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint service_contracts_dates check (end_date is null or end_date >= start_date)
);

create index if not exists service_contracts_tenant_idx
  on public.service_contracts (tenant_id, status);
create index if not exists service_contracts_client_idx
  on public.service_contracts (client_id);
create unique index if not exists service_contracts_number_uidx
  on public.service_contracts (tenant_id, lower(contract_number)) where contract_number <> '';

comment on table public.service_contracts is
  'Service agreements with clients (consultancy, marketing, outsourced work), invoiced per month, quarter or year.';
comment on column public.service_contracts.fee_amount is 'Fee per billing cycle before VAT (AED).';

-- Tenant from the client; a merged client's survivor; who and when from the session.
create or replace function public.rr_service_contract_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
begin
  select x.id, x.tenant_id, x.merged_into into c from public.clients x where x.id = new.client_id;
  if c.id is null then
    raise exception 'Pick the client this contract is with.';
  end if;
  if c.merged_into is not null and tg_op = 'INSERT' then
    new.client_id := c.merged_into;
    select x.id, x.tenant_id, x.merged_into into c from public.clients x where x.id = new.client_id;
  end if;
  new.tenant_id := coalesce(c.tenant_id, 'a0000000-0000-4000-8000-000000000001'::uuid);
  new.title := trim(new.title);
  new.contract_number := trim(new.contract_number);
  new.client_licence_no := trim(new.client_licence_no);
  new.our_signatory := trim(new.our_signatory);
  new.client_signatory := trim(new.client_signatory);
  new.currency := upper(trim(new.currency));
  new.division_code := trim(new.division_code);
  new.document_url := trim(new.document_url);
  if new.document_url <> '' and new.document_url !~* '^https?://' then
    raise exception 'The agreement link must start with https://';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(public.rr_current_email(), '');
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;

revoke all on function public.rr_service_contract_stamp() from public;

drop trigger if exists rr_service_contract_stamp on public.service_contracts;
create trigger rr_service_contract_stamp before insert or update on public.service_contracts
  for each row execute function public.rr_service_contract_stamp();

------------------------------------------------------------
-- 2. Row level security
------------------------------------------------------------
alter table public.service_contracts enable row level security;
revoke all on public.service_contracts from anon, authenticated;
grant select, insert, update, delete on public.service_contracts to authenticated;

do $$
declare
  p record;
begin
  -- Start clean: also removes any blanket policy an older catch-up script added.
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'service_contracts' loop
    execute format('drop policy if exists %I on public.service_contracts', p.policyname);
  end loop;
end $$;

create policy "Staff read" on public.service_contracts
  for select to authenticated using (public.rr_is_staff());
create policy "Viewers read" on public.service_contracts
  for select to authenticated using (public.rr_current_role() = 'viewer');
create policy "Staff insert" on public.service_contracts
  for insert to authenticated with check (public.rr_is_staff());
create policy "Staff update" on public.service_contracts
  for update to authenticated using (public.rr_is_staff()) with check (public.rr_is_staff());
create policy "Managers delete" on public.service_contracts
  for delete to authenticated using (public.rr_is_manager_or_admin());
create policy "Tenant isolation" on public.service_contracts as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));

-- Sales users locked to their own clients: contracts of their clients only
-- (same restrictive policies as 20261332090000_sales_own_clients.sql).
do $$
begin
  if to_regprocedure('public.rr_sales_locked()') is null
     or to_regprocedure('public.rr_sales_client_ids()') is null then
    raise notice 'Sales lock not set up yet; skipped for service_contracts';
    return;
  end if;
  create policy "Sales lock (read)" on public.service_contracts as restrictive for select to authenticated
    using (not (select public.rr_sales_locked()) or client_id = any ((select public.rr_sales_client_ids())::uuid[]));
  create policy "Sales lock (add)" on public.service_contracts as restrictive for insert to authenticated
    with check (not (select public.rr_sales_locked()) or client_id = any ((select public.rr_sales_client_ids())::uuid[]));
  create policy "Sales lock (change)" on public.service_contracts as restrictive for update to authenticated
    using (not (select public.rr_sales_locked()) or client_id = any ((select public.rr_sales_client_ids())::uuid[]))
    with check (not (select public.rr_sales_locked()) or client_id = any ((select public.rr_sales_client_ids())::uuid[]));
  create policy "Sales lock (remove)" on public.service_contracts as restrictive for delete to authenticated
    using (not (select public.rr_sales_locked()) or client_id = any ((select public.rr_sales_client_ids())::uuid[]));
end $$;

-- AI connector: read only, like invoices.
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is null then
    return;
  end if;
  create policy "AI never writes service contracts" on public.service_contracts as restrictive for all to authenticated
    using (true) with check (public.rr_mcp_key_id() is null);
  create policy "MCP never deletes" on public.service_contracts as restrictive for delete to authenticated
    using (public.rr_mcp_key_id() is null);
  if to_regprocedure('public.rr_mcp_dept_allows(text, boolean)') is not null then
    create policy "MCP department reach" on public.service_contracts as restrictive for select to authenticated
      using ((select public.rr_mcp_dept_allows('invoices', false)));
  end if;
end $$;

do $$
begin
  if to_regprocedure('public.rr_audit_trigger()') is null then
    raise notice 'rr_audit_trigger missing, skipping audit on service_contracts';
    return;
  end if;
  drop trigger if exists rr_audit on public.service_contracts;
  create trigger rr_audit after insert or update or delete on public.service_contracts
    for each row execute function public.rr_audit_trigger();
end $$;

------------------------------------------------------------
-- 3. Contracts follow a client merge (and its undo)
------------------------------------------------------------
create or replace function public.rr_service_contracts_follow_merge()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.merged_into is not null and new.merged_into is distinct from old.merged_into then
    update public.service_contracts
       set client_id = new.merged_into, merged_from_client_id = new.id
     where client_id = new.id;
  elsif new.merged_into is null and old.merged_into is not null then
    update public.service_contracts
       set client_id = new.id, merged_from_client_id = null
     where merged_from_client_id = new.id and client_id = old.merged_into;
  end if;
  return null;
end $$;

revoke all on function public.rr_service_contracts_follow_merge() from public;

drop trigger if exists rr_service_contracts_follow_merge on public.clients;
create trigger rr_service_contracts_follow_merge after update of merged_into on public.clients
  for each row execute function public.rr_service_contracts_follow_merge();

------------------------------------------------------------
-- 4. The invoice side: which contract and which month
------------------------------------------------------------
alter table public.invoices
  add column if not exists service_contract_id uuid references public.service_contracts (id) on delete set null;
alter table public.invoices
  add column if not exists service_period_start date;
alter table public.invoices
  add column if not exists service_period_end date;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'invoices_service_period_order'
      and conrelid = 'public.invoices'::regclass
  ) then
    alter table public.invoices
      add constraint invoices_service_period_order
      check (service_period_end is null or service_period_start is null or service_period_end >= service_period_start);
  end if;
end $$;

create index if not exists invoices_service_contract_idx
  on public.invoices (service_contract_id, service_period_start) where service_contract_id is not null;

comment on column public.invoices.service_contract_id is 'Service contract this invoice bills (service_contracts.id).';
comment on column public.invoices.service_period_start is 'First day of the period the contract invoice covers.';
comment on column public.invoices.service_period_end is 'Last day of the period the contract invoice covers.';

-- Security invoker: the person saving must be able to see the contract (so a
-- locked Sales user can only link contracts of their own clients). The period
-- defaults to the calendar month of the invoice date; the client link follows
-- the contract.
create or replace function public.rr_service_contract_invoice_check()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  k record;
begin
  if new.service_contract_id is null then
    new.service_period_start := null;
    new.service_period_end := null;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.service_contract_id is not distinct from old.service_contract_id
     and new.service_period_start is not distinct from old.service_period_start
     and new.service_period_end is not distinct from old.service_period_end then
    return new;
  end if;
  select s.id, s.tenant_id, s.client_id into k
  from public.service_contracts s where s.id = new.service_contract_id;
  if k.id is null then
    raise exception 'That contract was not found, or you cannot see it.';
  end if;
  if new.tenant_id is not null and new.tenant_id <> k.tenant_id then
    raise exception 'That contract is not in this workspace.';
  end if;
  if new.service_period_start is null then
    new.service_period_start := date_trunc('month', coalesce(new.date, current_date))::date;
  end if;
  if new.service_period_end is null then
    new.service_period_end := (date_trunc('month', new.service_period_start) + interval '1 month - 1 day')::date;
  end if;
  if new.service_period_end < new.service_period_start then
    raise exception 'The billing period ends before it starts.';
  end if;
  if new.client_id is null then
    new.client_id := k.client_id;
  end if;
  return new;
end $$;

drop trigger if exists rr_service_contract_invoice_check on public.invoices;
create trigger rr_service_contract_invoice_check before insert or update on public.invoices
  for each row execute function public.rr_service_contract_invoice_check();

notify pgrst, 'reload schema';
