-- Service contracts, part 2 (Alfred 2026-11-29, full brief): the details a
-- signed agreement carries, and invoices that cover a billing period
-- (1 to 30 Nov 2026) instead of a month.
--
-- service_contracts gets:
--   contract_number     our number, e.g. FZC-CA-2026-0001, unique per company
--                       when set (copied from the old `reference` column)
--   client_licence_no   client's trade licence / registration number
--   our_signatory, our_signed_on, client_signatory, client_signed_on
--   contract_date       the date the agreement is dated
--   payment_days        days from the invoice date to the due date
--   currency            any 3 letter code (was AED only)
-- invoices gets service_period_start + service_period_end (filled from the
-- old service_period month for any invoice already linked). The old columns
-- (service_contracts.reference, invoices.service_period) stay but are no
-- longer used.
--
-- Access is unchanged (20261343090000_service_contracts.sql). Changes to
-- existing data: fills the new columns from the old ones only. Safe to re-run.
-- Run after 20261343090000_service_contracts.sql.
--
-- To reverse: re-run 20261343090000_service_contracts.sql sections 1 and 4
-- (its functions), then
--   drop index if exists public.service_contracts_number_uidx;
--   alter table public.invoices drop column if exists service_period_end,
--     drop column if exists service_period_start;
--   alter table public.service_contracts drop column if exists contract_number, ... (the columns above)

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.service_contracts') is null then
    raise exception 'Run service contracts (20261343090000_service_contracts.sql) first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Contract details
------------------------------------------------------------
alter table public.service_contracts add column if not exists contract_number text not null default '';
alter table public.service_contracts add column if not exists client_licence_no text not null default '';
alter table public.service_contracts add column if not exists our_signatory text not null default '';
alter table public.service_contracts add column if not exists our_signed_on date;
alter table public.service_contracts add column if not exists client_signatory text not null default '';
alter table public.service_contracts add column if not exists client_signed_on date;
alter table public.service_contracts add column if not exists contract_date date;
alter table public.service_contracts add column if not exists payment_days integer;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'service_contracts' and column_name = 'reference'
  ) then
    update public.service_contracts set contract_number = trim(reference)
    where contract_number = '' and trim(coalesce(reference, '')) <> '';
  end if;
end $$;

do $$
declare
  c record;
begin
  -- The first version allowed AED only; any 3 letter code now.
  for c in
    select conname from pg_constraint
    where conrelid = 'public.service_contracts'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%currency%'
  loop
    execute format('alter table public.service_contracts drop constraint %I', c.conname);
  end loop;
  alter table public.service_contracts
    add constraint service_contracts_currency_code check (currency ~ '^[A-Z]{3}$');
  if not exists (
    select 1 from pg_constraint where conname = 'service_contracts_payment_days'
      and conrelid = 'public.service_contracts'::regclass
  ) then
    alter table public.service_contracts
      add constraint service_contracts_payment_days check (payment_days is null or payment_days between 0 and 365);
  end if;
end $$;

create unique index if not exists service_contracts_number_uidx
  on public.service_contracts (tenant_id, lower(contract_number)) where contract_number <> '';

comment on column public.service_contracts.contract_number is 'Our contract number, e.g. FZC-CA-2026-0001.';
comment on column public.service_contracts.contract_date is 'The date the agreement is dated.';
comment on column public.service_contracts.payment_days is 'Days from the invoice date to the due date.';
comment on column public.service_contracts.fee_amount is 'Fixed fee per billing cycle before VAT (0 = billed from the people on the contract).';

-- Tenant from the client; a merged client's survivor; tidy text; who and when from the session.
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
  new.contract_number := trim(coalesce(new.contract_number, ''));
  new.client_licence_no := trim(coalesce(new.client_licence_no, ''));
  new.our_signatory := trim(coalesce(new.our_signatory, ''));
  new.client_signatory := trim(coalesce(new.client_signatory, ''));
  new.currency := upper(trim(coalesce(new.currency, 'AED')));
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

------------------------------------------------------------
-- 2. Invoices cover a billing period
------------------------------------------------------------
alter table public.invoices add column if not exists service_period_start date;
alter table public.invoices add column if not exists service_period_end date;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'invoices' and column_name = 'service_period'
  ) then
    update public.invoices
       set service_period_start = service_period,
           service_period_end = (service_period + interval '1 month - 1 day')::date
     where service_period is not null and service_period_start is null;
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'invoices_service_period_order'
      and conrelid = 'public.invoices'::regclass
  ) then
    alter table public.invoices
      add constraint invoices_service_period_order
      check (service_period_end is null or service_period_start is null or service_period_end >= service_period_start);
  end if;
end $$;

create index if not exists invoices_service_period_start_idx
  on public.invoices (service_contract_id, service_period_start) where service_contract_id is not null;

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

notify pgrst, 'reload schema';
