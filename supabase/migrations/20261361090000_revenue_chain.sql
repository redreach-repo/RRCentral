-- HighMast Phase 2D: the revenue chain.
--
-- Quote -> Agreement / Contract -> Signed PDF -> Obligations -> Recurring or
-- milestone invoice. This links the pieces that already exist instead of
-- adding new ones:
--   legal_documents.client_id         the client record (account page)
--   legal_documents.quotation_id      the quote the agreement came from
--   service_contracts.legal_document_id  the signed agreement behind a contract
--   service_contracts.quotation_id    the quote behind a contract
--   contract_obligations.invoice_id   the milestone invoice that settles a duty
-- Recurring invoices already point at their contract (invoices.service_contract_id).
-- The signed PDF is the agreement's drive_url / signed copy.
--
-- Every link is checked to stay inside one company (tenant): a row can only
-- point at a quote, client, agreement, contract or invoice of its own tenant.
-- legal_documents.client_id is filled from the quote when empty, and existing
-- agreements get a client only where exactly one client has that name.
--
-- Access: reading and setting the links follow each table's existing rules.
-- Nothing here is exposed to the AI connector as a new write.
--
-- Safe to re-run.
--
-- To reverse:
--   drop trigger if exists rr_zz_chain_links on public.legal_documents;
--   drop trigger if exists rr_zz_chain_links on public.service_contracts;
--   drop trigger if exists rr_zz_chain_links on public.contract_obligations;
--   drop function if exists public.rr_chain_links();
--   alter table public.legal_documents drop column if exists client_id, drop column if exists quotation_id;
--   alter table public.service_contracts drop column if exists legal_document_id, drop column if exists quotation_id;
--   alter table public.contract_obligations drop column if exists invoice_id;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.legal_documents') is null then
    raise exception 'Run 20261206120000_legal_documents.sql first.';
  end if;
  if to_regclass('public.service_contracts') is null then
    raise exception 'Run 20261343090000_service_contracts.sql first.';
  end if;
  if to_regclass('public.contract_obligations') is null then
    raise exception 'Run 20261214100000_contract_obligations.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Link columns
------------------------------------------------------------
alter table public.legal_documents
  add column if not exists client_id uuid references public.clients (id) on delete set null;
alter table public.legal_documents
  add column if not exists quotation_id uuid references public.quotations (id) on delete set null;
alter table public.service_contracts
  add column if not exists legal_document_id uuid references public.legal_documents (id) on delete set null;
alter table public.service_contracts
  add column if not exists quotation_id uuid references public.quotations (id) on delete set null;
alter table public.contract_obligations
  add column if not exists invoice_id uuid references public.invoices (id) on delete set null;

-- Older databases: obligations without tenant_id get one (same default as the rest).
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'contract_obligations' and column_name = 'tenant_id'
  ) then
    alter table public.contract_obligations
      add column tenant_id uuid references public.tenants (id) on delete cascade;
    update public.contract_obligations o
       set tenant_id = coalesce(
         (select d.tenant_id from public.legal_documents d where d.id = o.legal_document_id),
         'a0000000-0000-4000-8000-000000000001'::uuid)
     where o.tenant_id is null;
    alter table public.contract_obligations
      alter column tenant_id set default 'a0000000-0000-4000-8000-000000000001'::uuid;
    alter table public.contract_obligations alter column tenant_id set not null;
    drop policy if exists "Tenant isolation" on public.contract_obligations;
    create policy "Tenant isolation" on public.contract_obligations as restrictive for all to authenticated
      using (public.rr_same_tenant(tenant_id))
      with check (public.rr_same_tenant(tenant_id));
  end if;
end $$;

create index if not exists legal_documents_client_idx
  on public.legal_documents (client_id) where client_id is not null;
create index if not exists legal_documents_quotation_idx
  on public.legal_documents (quotation_id) where quotation_id is not null;
create index if not exists service_contracts_legal_document_idx
  on public.service_contracts (legal_document_id) where legal_document_id is not null;
create index if not exists service_contracts_quotation_idx
  on public.service_contracts (quotation_id) where quotation_id is not null;
create index if not exists contract_obligations_invoice_idx
  on public.contract_obligations (invoice_id) where invoice_id is not null;

comment on column public.legal_documents.client_id is 'Client record this agreement belongs to (clients.id).';
comment on column public.legal_documents.quotation_id is 'Quote this agreement came from (quotations.id).';
comment on column public.service_contracts.legal_document_id is 'Signed agreement behind this contract (legal_documents.id).';
comment on column public.service_contracts.quotation_id is 'Quote behind this contract (quotations.id).';
comment on column public.contract_obligations.invoice_id is 'Milestone invoice that settles this duty (invoices.id).';

------------------------------------------------------------
-- 2. Same company check (and client from the quote)
--    The trigger is named rr_zz_* so it fires after the triggers that stamp
--    tenant_id (before-triggers fire in name order).
------------------------------------------------------------
create or replace function public.rr_chain_links()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  j jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  me uuid := (j ->> 'tenant_id')::uuid;
  other uuid;
  v_id uuid;
begin
  if tg_table_name = 'legal_documents' then
    v_id := (j ->> 'quotation_id')::uuid;
    if v_id is not null and (j -> 'quotation_id') is distinct from (o -> 'quotation_id') then
      select q.tenant_id into other from public.quotations q where q.id = v_id;
      if other is distinct from me then raise exception 'That quote belongs to another company.'; end if;
      if new.client_id is null then
        select q.client_id into new.client_id from public.quotations q where q.id = v_id;
      end if;
    end if;
    v_id := new.client_id;
    if v_id is not null and (to_jsonb(new) -> 'client_id') is distinct from (o -> 'client_id') then
      select c.tenant_id into other from public.clients c where c.id = v_id;
      if other is distinct from me then raise exception 'That client belongs to another company.'; end if;
    end if;
  elsif tg_table_name = 'service_contracts' then
    v_id := (j ->> 'legal_document_id')::uuid;
    if v_id is not null and (j -> 'legal_document_id') is distinct from (o -> 'legal_document_id') then
      select d.tenant_id into other from public.legal_documents d where d.id = v_id;
      if other is distinct from me then raise exception 'That agreement belongs to another company.'; end if;
    end if;
    v_id := (j ->> 'quotation_id')::uuid;
    if v_id is not null and (j -> 'quotation_id') is distinct from (o -> 'quotation_id') then
      select q.tenant_id into other from public.quotations q where q.id = v_id;
      if other is distinct from me then raise exception 'That quote belongs to another company.'; end if;
    end if;
  elsif tg_table_name = 'contract_obligations' then
    v_id := (j ->> 'invoice_id')::uuid;
    if v_id is not null and (j -> 'invoice_id') is distinct from (o -> 'invoice_id') then
      select i.tenant_id into other from public.invoices i where i.id = v_id;
      if other is distinct from me then raise exception 'That invoice belongs to another company.'; end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.rr_chain_links() from public, anon, authenticated;

drop trigger if exists rr_zz_chain_links on public.legal_documents;
create trigger rr_zz_chain_links
  before insert or update of quotation_id, client_id on public.legal_documents
  for each row execute function public.rr_chain_links();

drop trigger if exists rr_zz_chain_links on public.service_contracts;
create trigger rr_zz_chain_links
  before insert or update of legal_document_id, quotation_id on public.service_contracts
  for each row execute function public.rr_chain_links();

drop trigger if exists rr_zz_chain_links on public.contract_obligations;
create trigger rr_zz_chain_links
  before insert or update of invoice_id on public.contract_obligations
  for each row execute function public.rr_chain_links();

------------------------------------------------------------
-- 3. Existing agreements: client where exactly one client has that name
------------------------------------------------------------
update public.legal_documents d
   set client_id = m.client_id
  from (
    select d2.id, min(c.id::text)::uuid as client_id
    from public.legal_documents d2
    join public.clients c
      on c.tenant_id = d2.tenant_id
     and c.deleted_at is null
     and lower(btrim(c.company_name)) = lower(btrim(coalesce(nullif(d2.party_company, ''), d2.company_name)))
    where d2.client_id is null
      and btrim(coalesce(nullif(d2.party_company, ''), d2.company_name)) <> ''
    group by d2.id
    having count(*) = 1
  ) m
 where d.id = m.id
   and d.client_id is null;
