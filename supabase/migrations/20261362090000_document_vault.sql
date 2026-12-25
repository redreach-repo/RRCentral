-- HighMast Phase 2E: one Vault and Renewals screen.
--
-- The vault reads what already exists and adds one new library:
--   company_documents       company papers (admins only, unchanged)
--   hr_employee_documents   employee file (managers and admins only, unchanged)
--   legal_documents         client contracts and NDAs (+ end_date for renewals)
--   service_contracts       client service contracts (end_date already there)
--   sales_collateral        NEW: brochures, case studies, decks, price lists,
--                           tagged by category and division
--
-- Access:
--   * Sales collateral: every staff member (admin, manager, sales) reads the
--     live items; managers and admins add, change and archive them. Viewers
--     and staff accounts do not see it. The AI connector may read it, never
--     write it.
--   * Locked Sales users (no "see company money" switch) now see only the
--     contracts and NDAs of their own clients (or ones they made), plus the
--     sign links, signatures, obligations and comments of those documents.
--     Same rule as quotes and invoices (20261332090000_sales_own_clients.sql).
--   * HR documents stay managers and admins only; company papers stay admins only.
--
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop table if exists public.sales_collateral;
--   drop function if exists public.rr_sales_collateral_stamp();
--   (for legal_documents, legal_sign_links, legal_sign_pdfs, legal_signatures,
--    contract_obligations, legal_document_comments)
--   drop policy if exists "Sales lock (read)" / "(add)" / "(change)" / "(remove)" on public.<table>;
--   (legal_documents.end_date can stay; it defaults to empty)

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.legal_documents') is null then
    raise exception 'Run 20261206120000_legal_documents.sql first.';
  end if;
  if to_regprocedure('public.rr_sales_locked()') is null or to_regprocedure('public.rr_sales_client_keys()') is null then
    raise exception 'Run 20261332090000_sales_own_clients.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Contract end date for renewals (same column as 20261359090000)
------------------------------------------------------------
alter table public.legal_documents add column if not exists end_date date;
create index if not exists legal_documents_end_date_idx
  on public.legal_documents (end_date) where end_date is not null;
comment on column public.legal_documents.end_date is 'When the contract or NDA ends (renewals calendar).';

------------------------------------------------------------
-- 2. Sales collateral library
------------------------------------------------------------
create table if not exists public.sales_collateral (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  title text not null check (length(btrim(title)) between 1 and 200),
  category text not null default 'brochure'
    check (category in ('brochure', 'case_study', 'presentation', 'price_list', 'company_profile',
                        'datasheet', 'certificate', 'video', 'other')),
  divisions text[] not null default '{}',
  tags text[] not null default '{}',
  file_url text not null default ''
    check (file_url = '' or file_url ~* '^https://'),
  description text not null default '' check (length(description) <= 2000),
  review_on date,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_by text not null default '',
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint sales_collateral_tags check (cardinality(tags) <= 20 and cardinality(divisions) <= 20)
);

create index if not exists sales_collateral_tenant_idx
  on public.sales_collateral (tenant_id, category) where deleted_at is null;
create index if not exists sales_collateral_review_idx
  on public.sales_collateral (review_on) where review_on is not null and deleted_at is null;

comment on table public.sales_collateral is
  'Sales collateral library: brochures, case studies, decks and price lists, tagged by category and division.';

create or replace function public.rr_sales_collateral_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.title := btrim(new.title);
  new.tags := coalesce((select array_agg(distinct lower(btrim(t))) from unnest(new.tags) t where btrim(t) <> ''), '{}');
  new.divisions := coalesce((select array_agg(distinct btrim(d)) from unnest(new.divisions) d where btrim(d) <> ''), '{}');
  new.updated_at := now();
  new.updated_by := coalesce(public.rr_current_email(), '');
  if tg_op = 'INSERT' then
    new.created_by := coalesce(public.rr_current_email(), new.created_by, '');
    new.tenant_id := coalesce(public.rr_my_tenant_id(), new.tenant_id);
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.tenant_id := old.tenant_id;
  end if;
  return new;
end;
$$;

drop trigger if exists rr_sales_collateral_stamp on public.sales_collateral;
create trigger rr_sales_collateral_stamp
  before insert or update on public.sales_collateral
  for each row execute function public.rr_sales_collateral_stamp();

alter table public.sales_collateral enable row level security;
revoke all on public.sales_collateral from anon;
grant select, insert, update on public.sales_collateral to authenticated;

drop policy if exists "Tenant isolation" on public.sales_collateral;
create policy "Tenant isolation" on public.sales_collateral as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));

drop policy if exists "Staff read collateral" on public.sales_collateral;
create policy "Staff read collateral" on public.sales_collateral for select to authenticated
  using (public.rr_is_staff() and (deleted_at is null or public.rr_is_manager_or_admin()));

drop policy if exists "Managers add collateral" on public.sales_collateral;
create policy "Managers add collateral" on public.sales_collateral for insert to authenticated
  with check (public.rr_is_manager_or_admin());

drop policy if exists "Managers change collateral" on public.sales_collateral;
create policy "Managers change collateral" on public.sales_collateral for update to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());

-- Restrictive too, so a blanket "Staff full access" or "Viewers read" policy
-- added later by re-running an older migration can never widen these rules.
drop policy if exists "Collateral readers (always)" on public.sales_collateral;
create policy "Collateral readers (always)" on public.sales_collateral as restrictive for select to authenticated
  using (public.rr_is_staff() and (deleted_at is null or public.rr_is_manager_or_admin()));
drop policy if exists "Collateral writers (always)" on public.sales_collateral;
create policy "Collateral writers (always)" on public.sales_collateral as restrictive for insert to authenticated
  with check (public.rr_is_manager_or_admin());
drop policy if exists "Collateral changers (always)" on public.sales_collateral;
create policy "Collateral changers (always)" on public.sales_collateral as restrictive for update to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());
drop policy if exists "Collateral is archived, never deleted" on public.sales_collateral;
create policy "Collateral is archived, never deleted" on public.sales_collateral as restrictive for delete to authenticated
  using (false);

-- The AI connector may read collateral (to point a salesperson at a brochure), never write.
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never writes collateral" on public.sales_collateral;
    create policy "AI never writes collateral" on public.sales_collateral as restrictive for insert to authenticated
      with check (public.rr_mcp_key_id() is null);
    drop policy if exists "AI never changes collateral" on public.sales_collateral;
    create policy "AI never changes collateral" on public.sales_collateral as restrictive for update to authenticated
      using (public.rr_mcp_key_id() is null) with check (public.rr_mcp_key_id() is null);
  end if;
end $$;

------------------------------------------------------------
-- 3. Locked Sales: only their own clients' contracts and NDAs
------------------------------------------------------------
-- Same helper as 20261332090000 (dropped there after use, so made again here and dropped at the end).
create or replace function public.rr_sales_lock_apply(p_table text, p_read text, p_write text)
returns void
language plpgsql
as $fn$
begin
  if to_regclass('public.' || p_table) is null then
    raise notice 'sales lock: % missing, skipped', p_table;
    return;
  end if;
  execute format('drop policy if exists "Sales lock (read)" on public.%I', p_table);
  execute format('drop policy if exists "Sales lock (add)" on public.%I', p_table);
  execute format('drop policy if exists "Sales lock (change)" on public.%I', p_table);
  execute format('drop policy if exists "Sales lock (remove)" on public.%I', p_table);
  execute format(
    'create policy "Sales lock (read)" on public.%I as restrictive for select to authenticated
       using (not (select public.rr_sales_locked()) or (%s))', p_table, p_read);
  execute format(
    'create policy "Sales lock (add)" on public.%I as restrictive for insert to authenticated
       with check (not (select public.rr_sales_locked()) or (%s))', p_table, p_write);
  execute format(
    'create policy "Sales lock (change)" on public.%I as restrictive for update to authenticated
       using (not (select public.rr_sales_locked()) or (%s))
       with check (not (select public.rr_sales_locked()) or (%s))', p_table, p_write, p_write);
  execute format(
    'create policy "Sales lock (remove)" on public.%I as restrictive for delete to authenticated
       using (not (select public.rr_sales_locked()) or (%s))', p_table, p_write);
end;
$fn$;
revoke all on function public.rr_sales_lock_apply(text, text, text) from public, anon, authenticated;

select public.rr_sales_lock_apply('legal_documents',
  $r$lower(created_by) = (select public.rr_current_email())
     or crm_id = any ((select public.rr_sales_crm_ids())::text[])
     or public.rr_normalize_company_name(coalesce(nullif(party_company, ''), company_name))
          = any ((select public.rr_sales_client_keys())::text[])
     or public.rr_normalize_company_name(company_name) = any ((select public.rr_sales_client_keys())::text[])$r$,
  $w$lower(created_by) = (select public.rr_current_email())
     or crm_id = any ((select public.rr_sales_crm_ids())::text[])
     or public.rr_normalize_company_name(company_name) = any ((select public.rr_sales_client_keys())::text[])$w$);

-- Children follow their document (the document's own lock applies inside the subquery).
select public.rr_sales_lock_apply('legal_sign_links',
  $r$exists (select 1 from public.legal_documents d where d.id = legal_document_id)$r$,
  $w$exists (select 1 from public.legal_documents d where d.id = legal_document_id)$w$);
select public.rr_sales_lock_apply('legal_sign_pdfs',
  $r$exists (select 1 from public.legal_sign_links l where l.id = link_id)$r$,
  $w$exists (select 1 from public.legal_sign_links l where l.id = link_id)$w$);
select public.rr_sales_lock_apply('legal_signatures',
  $r$exists (select 1 from public.legal_documents d where d.id = legal_document_id)$r$,
  $w$exists (select 1 from public.legal_documents d where d.id = legal_document_id)$w$);
select public.rr_sales_lock_apply('contract_obligations',
  $r$(legal_document_id is not null and exists (select 1 from public.legal_documents d where d.id = legal_document_id))
     or crm_id = any ((select public.rr_sales_crm_ids())::text[])
     or public.rr_normalize_company_name(company_name) = any ((select public.rr_sales_client_keys())::text[])$r$,
  $w$(legal_document_id is not null and exists (select 1 from public.legal_documents d where d.id = legal_document_id))
     or crm_id = any ((select public.rr_sales_crm_ids())::text[])
     or public.rr_normalize_company_name(company_name) = any ((select public.rr_sales_client_keys())::text[])$w$);

do $$
begin
  if to_regclass('public.legal_document_comments') is not null then
    perform public.rr_sales_lock_apply('legal_document_comments',
      $r$exists (select 1 from public.legal_documents d where d.id = legal_document_id)$r$,
      $w$exists (select 1 from public.legal_documents d where d.id = legal_document_id)$w$);
  end if;
end $$;

drop function if exists public.rr_sales_lock_apply(text, text, text);
