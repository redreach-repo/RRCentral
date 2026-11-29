-- Employee file (Alfred 2026-11-29): every document of an HR employee in one
-- place, filed in Google Drive and linked to the employee, with expiry dates.
--
-- * hr_employee_documents  one row per document: type (Emirates ID, passport,
--                          visa, labour card, driving licence, health
--                          insurance, certificate, employment contract,
--                          other), number, issue and expiry dates, and the
--                          Google Drive link of the uploaded file.
-- * hr_employees.drive_folder_url   the employee's folder,
--                          RR Central / HR / <code> <name>.
-- * drive_connection.hr_folder_id   the RR Central / HR folder, made the first
--                          time a document is filed.
--
-- Access: managers and admins only (the same people as HR People and payroll),
-- in their own company. Restrictive too, so a blanket policy added later by
-- re-running an older migration can never open these rows up. The AI
-- connector never reads or writes them. Document numbers (passport, Emirates
-- ID) are kept out of the audit log so they live in one place only, and
-- nothing here is ever printed on an invoice.
--
-- Changes to existing data: none. Safe to re-run.
-- Run after the HR SQL (20261217120000 + 20261321090000) and Google Drive
-- (20261201090000). Drive is optional: without it the table still works and
-- files can be linked by hand.
--
-- To reverse:
--   drop table if exists public.hr_employee_documents;
--   drop function if exists public.rr_hr_employee_document_stamp();
--   alter table public.hr_employees drop column if exists drive_folder_url;
--   alter table public.drive_connection drop column if exists hr_folder_id;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.hr_employees') is null then
    raise exception 'Run the HR SQL (20261217120000_feature_slices_m6_m12) first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Columns and table
------------------------------------------------------------
alter table public.hr_employees add column if not exists drive_folder_url text not null default '';

do $$
begin
  if to_regclass('public.drive_connection') is not null then
    alter table public.drive_connection add column if not exists hr_folder_id text not null default '';
  end if;
end $$;

create table if not exists public.hr_employee_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  employee_id uuid not null references public.hr_employees (id) on delete cascade,
  doc_type text not null default 'other' check (doc_type in (
    'emirates_id', 'passport', 'visa', 'labour_card', 'driving_licence',
    'health_insurance', 'certificate', 'employment_contract', 'other'
  )),
  -- Free text name, e.g. "Forklift certificate" or "Offer letter".
  title text not null default '',
  doc_number text not null default '',
  issued_on date,
  expires_on date,
  file_url text not null default '',
  file_name text not null default '',
  notes text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_employee_documents_dates check (issued_on is null or expires_on is null or expires_on >= issued_on)
);

create index if not exists hr_employee_documents_employee_idx
  on public.hr_employee_documents (employee_id, doc_type);
create index if not exists hr_employee_documents_expiry_idx
  on public.hr_employee_documents (tenant_id, expires_on) where expires_on is not null;

comment on table public.hr_employee_documents is
  'Employee file: ID, passport, visa, labour card, licences, certificates. Managers and admins only; never on invoices; not in the audit log.';
comment on column public.hr_employees.drive_folder_url is
  'Google Drive folder RR Central / HR / <code> <name>, made when the first document is filed.';

------------------------------------------------------------
-- 2. Stamp: tenant from the employee, tidy number, who and when
------------------------------------------------------------
create or replace function public.rr_hr_employee_document_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select e.tenant_id into new.tenant_id from public.hr_employees e where e.id = new.employee_id;
  if new.tenant_id is null then
    raise exception 'That employee was not found.';
  end if;
  new.doc_number := upper(regexp_replace(trim(coalesce(new.doc_number, '')), '\s+', '', 'g'));
  new.title := left(trim(coalesce(new.title, '')), 200);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(public.rr_current_email(), '');
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

revoke all on function public.rr_hr_employee_document_stamp() from public;

drop trigger if exists rr_hr_employee_document_stamp on public.hr_employee_documents;
create trigger rr_hr_employee_document_stamp before insert or update on public.hr_employee_documents
  for each row execute function public.rr_hr_employee_document_stamp();

------------------------------------------------------------
-- 3. Row level security: managers and admins, own company
------------------------------------------------------------
alter table public.hr_employee_documents enable row level security;
revoke all on public.hr_employee_documents from anon, authenticated;
grant select, insert, update, delete on public.hr_employee_documents to authenticated;

do $$
declare
  p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'hr_employee_documents' loop
    execute format('drop policy if exists %I on public.hr_employee_documents', p.policyname);
  end loop;
end $$;

create policy "Tenant isolation" on public.hr_employee_documents as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
create policy "Managers only" on public.hr_employee_documents for all to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());
create policy "Managers only (always)" on public.hr_employee_documents as restrictive for all to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());
-- Only documents of employees this person can see (HR People rules apply).
create policy "Employee visible" on public.hr_employee_documents as restrictive for all to authenticated
  using (exists (select 1 from public.hr_employees e where e.id = employee_id))
  with check (exists (select 1 from public.hr_employees e where e.id = employee_id));

-- AI connector: never.
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is null then
    return;
  end if;
  create policy "AI never sees employee documents" on public.hr_employee_documents as restrictive for all to authenticated
    using (public.rr_mcp_key_id() is null) with check (public.rr_mcp_key_id() is null);
  create policy "MCP never deletes" on public.hr_employee_documents as restrictive for delete to authenticated
    using (public.rr_mcp_key_id() is null);
end $$;

-- Document numbers stay out of the audit log.
drop trigger if exists rr_audit on public.hr_employee_documents;

notify pgrst, 'reload schema';
