-- HighMast Phase 2A + 2B: structured agreements, numbering, lifecycle,
-- comments and versions. Builds on the NDA vault (legal_documents,
-- 20261206120000), the clause library (contract_clauses, 20261214090000) and
-- obligations (20261214100000). Nothing here replaces those tables.
--
-- * legal_documents
--     doc_type    adds introducer, partnership, consultancy and employment
--                 (service_agreement is shown as "MSA / Service agreement").
--     status      adds comments (Send for Comments) and final. "sent" stays
--                 the Sent for signature state, so the vault keeps working.
--     new columns agreement_number, version_no, root_document_id, body_md,
--                 clause_keys, effective_date, end_date, commission_pct,
--                 commission_basis, commission_years, hr_employee_id,
--                 finalised_at, deleted_at.
--     numbering   every new row gets {prefix}-{TYPE}-{YYYY}-{NNNN}, for
--                 example HM-CA-2026-0001. Prefix per company in
--                 agreement_settings (default HM). Numbers already typed on
--                 service contracts with the same prefix are skipped.
--     lifecycle   draft -> comments -> final -> sent -> signed, checked by a
--                 trigger. Final and sent lock the wording; signed locks
--                 everything. Changes after that need a new version.
--     versions    rr_legal_new_version(id) copies the agreement as version
--                 n+1 under the same number and voids every older version
--                 that is not signed (their open sign links are turned off).
-- * legal_document_comments   threaded comments per agreement and version,
--                 internal or from the counterparty (the counterparty writes
--                 through the legal-sign function only).
-- * agreement_settings        number prefix, sign link days, reminder days.
-- * legal_number_sequences    one counter per company, type and year.
-- * contract_clauses.agreement_types   which agreement types a clause fits
--                 (empty = every type) and new clause categories.
--
-- Access: the same staff (admin, manager, Sales) as the vault today, in their
-- own company (restrictive tenant isolation). Settings: admins write. The AI
-- connector can read agreements but never writes comments, settings or
-- versions.
--
-- Changes to existing data: existing vault rows get a number and version 1;
-- nothing else changes. Safe to re-run.
-- Run after 20261206120000_legal_documents, 20261214090000_contract_clauses
-- and 20261214100000_contract_obligations.
--
-- To reverse (keeps the vault rows):
--   drop function if exists public.rr_legal_new_version(uuid);
--   drop table if exists public.legal_document_comments, public.legal_number_sequences, public.agreement_settings;
--   drop trigger if exists rr_legal_document_lifecycle on public.legal_documents;
--   drop trigger if exists rr_legal_document_number on public.legal_documents;
--   (columns can stay; they default to empty)

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.legal_documents') is null then
    raise exception 'Run 20261206120000_legal_documents.sql first.';
  end if;
  if to_regclass('public.contract_clauses') is null then
    raise exception 'Run 20261214090000_contract_clauses.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Settings and counters
------------------------------------------------------------
create table if not exists public.agreement_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  number_prefix text not null default 'HM'
    check (number_prefix ~ '^[A-Z][A-Z0-9]{0,9}$'),
  sign_link_days int not null default 30 check (sign_link_days between 1 and 180),
  reminder_days int[] not null default '{3,7}',
  reminder_days_before_expiry int not null default 2 check (reminder_days_before_expiry between 0 and 30),
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

comment on table public.agreement_settings is
  'Per company: agreement number prefix (HM-CA-2026-0001), sign link days, reminder days.';

insert into public.agreement_settings (tenant_id)
select t.id from public.tenants t
where t.id = 'a0000000-0000-4000-8000-000000000001'
on conflict (tenant_id) do nothing;

create table if not exists public.legal_number_sequences (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  prefix text not null,
  type_code text not null,
  year_yyyy int not null,
  last_seq int not null default 0 check (last_seq >= 0),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, prefix, type_code, year_yyyy)
);

comment on table public.legal_number_sequences is
  'Agreement number counters. Written only by rr_next_agreement_number().';

------------------------------------------------------------
-- 2. legal_documents: types, states and new columns
------------------------------------------------------------
alter table public.legal_documents drop constraint if exists legal_documents_doc_type_check;
alter table public.legal_documents add constraint legal_documents_doc_type_check
  check (doc_type in ('nda', 'service_agreement', 'introducer', 'partnership', 'consultancy', 'employment', 'other'));

alter table public.legal_documents drop constraint if exists legal_documents_status_check;
alter table public.legal_documents add constraint legal_documents_status_check
  check (status in ('draft', 'comments', 'final', 'sent', 'signed', 'expired', 'void'));

alter table public.legal_documents add column if not exists agreement_number text not null default '';
alter table public.legal_documents add column if not exists version_no int not null default 1;
alter table public.legal_documents add column if not exists root_document_id uuid;
alter table public.legal_documents add column if not exists body_md text not null default '';
alter table public.legal_documents add column if not exists clause_keys text[] not null default '{}';
alter table public.legal_documents add column if not exists effective_date date;
alter table public.legal_documents add column if not exists end_date date;
alter table public.legal_documents add column if not exists commission_pct numeric(7, 3);
alter table public.legal_documents add column if not exists commission_basis text not null default '';
alter table public.legal_documents add column if not exists commission_years int[] not null default '{}';
alter table public.legal_documents add column if not exists hr_employee_id uuid;
alter table public.legal_documents add column if not exists finalised_at timestamptz;
alter table public.legal_documents add column if not exists deleted_at timestamptz;

alter table public.legal_documents drop constraint if exists legal_documents_version_no_check;
alter table public.legal_documents add constraint legal_documents_version_no_check check (version_no between 1 and 999);
alter table public.legal_documents drop constraint if exists legal_documents_commission_check;
alter table public.legal_documents add constraint legal_documents_commission_check check (
  (commission_pct is null or (commission_pct >= 0 and commission_pct <= 100))
  and commission_basis in ('', 'first_year', 'full_duration', 'selected_years')
  and (commission_basis <> 'selected_years' or cardinality(commission_years) > 0)
);
alter table public.legal_documents drop constraint if exists legal_documents_dates_check;
alter table public.legal_documents add constraint legal_documents_dates_check
  check (effective_date is null or end_date is null or end_date >= effective_date);
alter table public.legal_documents drop constraint if exists legal_documents_body_size;
alter table public.legal_documents add constraint legal_documents_body_size check (char_length(body_md) <= 200000);

do $$
begin
  if to_regclass('public.hr_employees') is not null and not exists (
    select 1 from pg_constraint where conname = 'legal_documents_hr_employee_fk'
  ) then
    alter table public.legal_documents add constraint legal_documents_hr_employee_fk
      foreign key (hr_employee_id) references public.hr_employees (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'legal_documents_root_fk') then
    alter table public.legal_documents add constraint legal_documents_root_fk
      foreign key (root_document_id) references public.legal_documents (id) on delete set null;
  end if;
end $$;

-- Existing rows: version 1 of themselves.
update public.legal_documents set root_document_id = id where root_document_id is null;

create index if not exists legal_documents_root_idx on public.legal_documents (root_document_id, version_no);
create index if not exists legal_documents_type_idx on public.legal_documents (tenant_id, doc_type, status);
create unique index if not exists legal_documents_number_version_uidx
  on public.legal_documents (tenant_id, lower(agreement_number), version_no) where agreement_number <> '';

comment on column public.legal_documents.agreement_number is 'Agreement number, e.g. HM-CA-2026-0001. Shared by every version.';
comment on column public.legal_documents.body_md is 'Numbered wording built from the clause library (markdown-ish, same rules as the NDA template).';
comment on column public.legal_documents.commission_basis is 'Introducer commission basis: first_year, full_duration or selected_years (commission_years).';

------------------------------------------------------------
-- 3. Numbering
------------------------------------------------------------
create or replace function public.rr_agreement_type_code(p_doc_type text)
returns text
language sql
immutable
as $$
  select case p_doc_type
    when 'nda' then 'NDA'
    when 'service_agreement' then 'MSA'
    when 'introducer' then 'IA'
    when 'partnership' then 'PA'
    when 'consultancy' then 'CA'
    when 'employment' then 'EA'
    else 'AG'
  end
$$;

create or replace function public.rr_next_agreement_number(p_tenant uuid, p_doc_type text, p_on date default current_date)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  pref text;
  code text := public.rr_agreement_type_code(p_doc_type);
  yyyy int := extract(year from coalesce(p_on, current_date))::int;
  used int := 0;
  seq int;
  stem text;
begin
  if p_tenant is null then
    raise exception 'No company for this agreement.';
  end if;
  select s.number_prefix into pref from public.agreement_settings s where s.tenant_id = p_tenant;
  pref := coalesce(pref, 'HM');
  stem := pref || '-' || code || '-' || yyyy || '-';

  -- Numbers already in use (typed on service contracts or imported) are skipped.
  select coalesce(max(substring(lower(d.agreement_number) from '([0-9]+)$')::int), 0) into used
  from public.legal_documents d
  where d.tenant_id = p_tenant and lower(d.agreement_number) like lower(stem) || '%'
    and d.agreement_number ~ '[0-9]+$';
  if to_regclass('public.service_contracts') is not null then
    execute $q$
      select greatest($1, coalesce(max(substring(lower(c.contract_number) from '([0-9]+)$')::int), 0))
      from public.service_contracts c
      where c.tenant_id = $2 and lower(c.contract_number) like lower($3) || '%' and c.contract_number ~ '[0-9]+$'
    $q$ into used using used, p_tenant, stem;
  end if;

  insert into public.legal_number_sequences as s (tenant_id, prefix, type_code, year_yyyy, last_seq)
  values (p_tenant, pref, code, yyyy, used + 1)
  on conflict (tenant_id, prefix, type_code, year_yyyy)
    do update set last_seq = greatest(s.last_seq, used) + 1, updated_at = now()
  returning last_seq into seq;

  return stem || lpad(seq::text, 4, '0');
end $$;

revoke all on function public.rr_next_agreement_number(uuid, text, date) from public, anon, authenticated;
revoke all on function public.rr_agreement_type_code(text) from public;
grant execute on function public.rr_agreement_type_code(text) to authenticated;

-- Stamp number, root and version on insert.
create or replace function public.rr_legal_document_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.rr_my_tenant_id();
begin
  if tg_op = 'INSERT' then
    -- tenant_id stays as given (default Red Reach); the restrictive tenant
    -- policy refuses a row for another company.
    new.tenant_id := coalesce(new.tenant_id, me, 'a0000000-0000-4000-8000-000000000001'::uuid);
    new.id := coalesce(new.id, gen_random_uuid());
    new.root_document_id := coalesce(new.root_document_id, new.id);
    new.version_no := coalesce(new.version_no, 1);
    new.agreement_number := upper(trim(coalesce(new.agreement_number, '')));
    if new.agreement_number = '' then
      new.agreement_number := public.rr_next_agreement_number(new.tenant_id, new.doc_type, current_date);
    end if;
  else
    new.tenant_id := old.tenant_id;
    new.root_document_id := old.root_document_id;
    new.version_no := old.version_no;
    -- The number never changes once given (a typed number on a draft may be set once).
    if old.agreement_number <> '' then
      new.agreement_number := old.agreement_number;
    end if;
  end if;
  return new;
end $$;

revoke all on function public.rr_legal_document_number() from public;

drop trigger if exists rr_legal_document_number on public.legal_documents;
create trigger rr_legal_document_number before insert or update on public.legal_documents
  for each row execute function public.rr_legal_document_number();

-- Existing rows without a number get one (oldest first).
do $$
declare
  r record;
begin
  for r in
    select id, tenant_id, doc_type, created_at from public.legal_documents
    where agreement_number = '' and tenant_id is not null
    order by created_at, id
  loop
    update public.legal_documents
    set agreement_number = public.rr_next_agreement_number(r.tenant_id, r.doc_type, r.created_at::date)
    where id = r.id;
  end loop;
end $$;

------------------------------------------------------------
-- 4. Lifecycle and locks
------------------------------------------------------------
create or replace function public.rr_legal_document_lifecycle()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  wording_changed boolean;
  party_changed boolean;
  ok boolean;
begin
  if tg_op = 'DELETE' then
    if old.status not in ('draft', 'void') then
      raise exception 'Only draft or void agreements can be deleted. Void it instead.';
    end if;
    return old;
  end if;

  wording_changed := new.body_md is distinct from old.body_md
    or new.clause_keys is distinct from old.clause_keys
    or new.doc_type is distinct from old.doc_type
    or new.effective_date is distinct from old.effective_date
    -- An imported or older document with no wording keeps its end date editable (renewals).
    or (new.end_date is distinct from old.end_date and coalesce(old.body_md, '') <> '')
    or new.commission_pct is distinct from old.commission_pct
    or new.commission_basis is distinct from old.commission_basis
    or new.commission_years is distinct from old.commission_years
    or new.template_id is distinct from old.template_id;
  party_changed := new.title is distinct from old.title
    or new.party_name is distinct from old.party_name
    or new.party_email is distinct from old.party_email
    or new.party_company is distinct from old.party_company
    or new.company_name is distinct from old.company_name
    or new.crm_id is distinct from old.crm_id
    or new.hr_employee_id is distinct from old.hr_employee_id;

  if old.status = 'signed' then
    if new.status <> 'signed' or wording_changed or party_changed or new.signed_at is distinct from old.signed_at then
      raise exception 'A signed agreement is locked. Start a new version to change it.';
    end if;
    return new;
  end if;
  if old.status = 'void' and new.status <> 'void' then
    raise exception 'A void agreement cannot be used again. Start a new version instead.';
  end if;

  if new.status is distinct from old.status then
    ok := case old.status
      when 'draft' then new.status in ('comments', 'final', 'sent', 'void')
      when 'comments' then new.status in ('draft', 'final', 'sent', 'void')
      when 'final' then new.status in ('draft', 'comments', 'sent', 'void')
      when 'sent' then new.status in ('signed', 'expired', 'void', 'final')
      when 'expired' then new.status in ('sent', 'void', 'final')
      else false
    end;
    if not ok then
      raise exception 'An agreement cannot go from % to %.', old.status, new.status;
    end if;
    if new.status = 'final' and new.finalised_at is null then
      new.finalised_at := now();
    elsif new.status in ('draft', 'comments') then
      new.finalised_at := null;
    end if;
    if new.status = 'void' and new.voided_at is null then
      new.voided_at := now();
    end if;
  end if;

  -- Final and sent wording is fixed; go back to draft (or start a new version) to edit.
  if wording_changed and old.status in ('final', 'sent', 'expired') and new.status not in ('draft', 'comments') then
    raise exception 'The wording is final. Move it back to draft or start a new version to change it.';
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists rr_legal_document_lifecycle on public.legal_documents;
create trigger rr_legal_document_lifecycle before update or delete on public.legal_documents
  for each row execute function public.rr_legal_document_lifecycle();

------------------------------------------------------------
-- 5. New version: copy as n+1, void older unsigned versions
------------------------------------------------------------
create or replace function public.rr_legal_new_version(p_document_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  src public.legal_documents%rowtype;
  next_no int;
  new_id uuid := gen_random_uuid();
begin
  if not public.rr_is_staff() then
    raise exception 'Only staff can start a new version.';
  end if;
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    if public.rr_mcp_key_id() is not null then
      raise exception 'The AI connector cannot start a new version.';
    end if;
  end if;
  select * into src from public.legal_documents where id = p_document_id;
  if not found or not public.rr_same_tenant(src.tenant_id) then
    raise exception 'That agreement was not found.';
  end if;
  if src.deleted_at is not null then
    raise exception 'That agreement was deleted.';
  end if;

  -- One at a time per agreement.
  perform 1 from public.legal_documents
  where root_document_id = src.root_document_id for update;

  select max(version_no) + 1 into next_no from public.legal_documents where root_document_id = src.root_document_id;

  insert into public.legal_documents (
    id, tenant_id, company_name, crm_id, doc_type, title, status, party_name, party_email, party_company,
    template_id, template_version, related_ref, agreement_number, version_no, root_document_id, body_md,
    clause_keys, effective_date, end_date, commission_pct, commission_basis, commission_years, hr_employee_id,
    created_by, notes
  ) values (
    new_id, src.tenant_id, src.company_name, src.crm_id, src.doc_type, src.title, 'draft', src.party_name,
    src.party_email, src.party_company, src.template_id, src.template_version, src.related_ref,
    src.agreement_number, next_no, src.root_document_id, src.body_md, src.clause_keys, src.effective_date,
    src.end_date, src.commission_pct, src.commission_basis, src.commission_years, src.hr_employee_id,
    coalesce(public.rr_current_email(), ''), ''
  );

  -- Older versions that were never signed are voided, and their links turned off.
  update public.legal_sign_links l set revoked_at = now()
  where l.signed_at is null and l.revoked_at is null
    and l.legal_document_id in (
      select d.id from public.legal_documents d
      where d.root_document_id = src.root_document_id and d.id <> new_id and d.status not in ('signed', 'void')
    );
  update public.legal_documents d set status = 'void', voided_at = now()
  where d.root_document_id = src.root_document_id and d.id <> new_id and d.status not in ('signed', 'void');

  return new_id;
end $$;

revoke all on function public.rr_legal_new_version(uuid) from public, anon;
grant execute on function public.rr_legal_new_version(uuid) to authenticated;

------------------------------------------------------------
-- 6. Comments (threaded, per version)
------------------------------------------------------------
create table if not exists public.legal_document_comments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  legal_document_id uuid not null references public.legal_documents (id) on delete cascade,
  parent_id uuid references public.legal_document_comments (id) on delete cascade,
  version_no int not null default 1,
  author_kind text not null default 'internal' check (author_kind in ('internal', 'counterparty')),
  author_name text not null default '',
  author_email text not null default '',
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by text not null default '',
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists legal_document_comments_doc_idx
  on public.legal_document_comments (legal_document_id, created_at);

comment on table public.legal_document_comments is
  'Send for Comments: amendment requests per agreement and version. Counterparty rows come only from the legal-sign function.';

create or replace function public.rr_legal_comment_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  doc public.legal_documents%rowtype;
  me text := coalesce(public.rr_current_email(), '');
begin
  select * into doc from public.legal_documents where id = new.legal_document_id;
  if not found then
    raise exception 'That agreement was not found.';
  end if;
  if tg_op = 'INSERT' then
    new.tenant_id := doc.tenant_id;
    new.version_no := doc.version_no;
    new.created_at := now();
    new.body := btrim(new.body);
    if me <> '' then
      -- Signed in staff always write as themselves.
      new.author_kind := 'internal';
      new.author_email := me;
      new.author_name := coalesce(nullif(btrim(new.author_name), ''),
        (select au.name from public.app_users au where lower(au.email) = me limit 1), me);
    end if;
    if new.parent_id is not null and not exists (
      select 1 from public.legal_document_comments c
      where c.id = new.parent_id and c.legal_document_id = new.legal_document_id
    ) then
      raise exception 'A reply must belong to the same agreement.';
    end if;
  else
    -- Only the status (resolve / reopen) and soft delete can change.
    new.tenant_id := old.tenant_id;
    new.legal_document_id := old.legal_document_id;
    new.parent_id := old.parent_id;
    new.version_no := old.version_no;
    new.author_kind := old.author_kind;
    new.author_name := old.author_name;
    new.author_email := old.author_email;
    new.body := old.body;
    new.created_at := old.created_at;
    if new.status = 'resolved' and old.status <> 'resolved' then
      new.resolved_at := now();
      new.resolved_by := me;
    elsif new.status = 'open' then
      new.resolved_at := null;
      new.resolved_by := '';
    else
      new.resolved_at := old.resolved_at;
      new.resolved_by := old.resolved_by;
    end if;
  end if;
  return new;
end $$;

revoke all on function public.rr_legal_comment_stamp() from public;

drop trigger if exists rr_legal_comment_stamp on public.legal_document_comments;
create trigger rr_legal_comment_stamp before insert or update on public.legal_document_comments
  for each row execute function public.rr_legal_comment_stamp();

------------------------------------------------------------
-- 7. Clause library: which agreement types a clause fits
------------------------------------------------------------
alter table public.contract_clauses add column if not exists agreement_types text[] not null default '{}';
alter table public.contract_clauses drop constraint if exists contract_clauses_category_check;
alter table public.contract_clauses add constraint contract_clauses_category_check
  check (category in (
    'confidentiality', 'obligations', 'term', 'liability', 'general', 'other',
    'commission', 'payment', 'services', 'intellectual_property', 'termination', 'employment'
  ));
alter table public.contract_clauses drop constraint if exists contract_clauses_agreement_types_check;
alter table public.contract_clauses add constraint contract_clauses_agreement_types_check
  check (agreement_types <@ array['nda', 'service_agreement', 'introducer', 'partnership', 'consultancy', 'employment', 'other']::text[]);

comment on column public.contract_clauses.agreement_types is 'Agreement types this clause is offered for; empty means every type.';

-- Existing starter clauses are confidentiality wording: offer them for NDAs.
update public.contract_clauses set agreement_types = '{nda}'
where clause_key in ('confidentiality_def', 'recipient_obligations', 'term_survive') and agreement_types = '{}';

-- Starter clauses for the new types (only keys not already there). Drafts for a
-- lawyer to review, the same as the NDA starter wording.
insert into public.contract_clauses (clause_key, title, body, category, status, sort_order, created_by, agreement_types)
select s.* from (values
  ('services_scope', 'Services',
   '{{provider_name}} will provide the services described in the schedule or the accepted quotation to {{party_company}} from {{effective_date}}.',
   'services', 'active', 15, 'system', '{service_agreement,consultancy}'::text[]),
  ('fees_payment', 'Fees and payment',
   'Fees are as set out in the accepted quotation or schedule. Invoices are payable within 30 days of the invoice date. Amounts are exclusive of VAT, which is added where it applies.',
   'payment', 'active', 25, 'system', '{service_agreement,consultancy,partnership}'::text[]),
  ('introducer_commission', 'Introducer commission',
   '{{provider_name}} will pay the Introducer a commission of {{commission_pct}}% of the fees actually received from each client introduced by the Introducer and accepted in writing by {{provider_name}}, {{commission_basis_text}}. Commission is due within 30 days after the related payment is received.',
   'commission', 'active', 20, 'system', '{introducer}'::text[]),
  ('introducer_no_authority', 'No authority to bind',
   'The Introducer is not an agent of {{provider_name}} and has no authority to make promises, accept orders or sign anything on its behalf.',
   'obligations', 'active', 30, 'system', '{introducer,partnership}'::text[]),
  ('partnership_roles', 'Roles of the parties',
   'Each party will carry out the responsibilities set out in the schedule. Each party bears its own costs unless the parties agree otherwise in writing.',
   'obligations', 'active', 20, 'system', '{partnership}'::text[]),
  ('consultant_status', 'Independent consultant',
   'The Consultant acts as an independent contractor and not as an employee. The Consultant is responsible for their own taxes and permits unless the law requires otherwise.',
   'services', 'active', 18, 'system', '{consultancy}'::text[]),
  ('employment_role', 'Role and start date',
   'The Employee is employed in the role set out in the offer letter from {{effective_date}}, under the UAE Labour Law and the company''s policies as updated from time to time.',
   'employment', 'active', 10, 'system', '{employment}'::text[]),
  ('employment_probation', 'Probation',
   'The first six months are a probation period, during which either party may end employment with the notice the UAE Labour Law requires.',
   'employment', 'active', 20, 'system', '{employment}'::text[]),
  ('ip_ownership', 'Intellectual property',
   'Work created specifically for {{party_company}} under this agreement belongs to {{party_company}} once paid for in full. Each party keeps its existing know-how, tools and materials.',
   'intellectual_property', 'active', 40, 'system', '{service_agreement,consultancy,employment}'::text[]),
  ('confidentiality_short', 'Confidentiality',
   'Each party will keep the other party''s non-public information confidential, use it only for this agreement and protect it with reasonable care, during the agreement and for three years after it ends.',
   'confidentiality', 'active', 50, 'system', '{service_agreement,introducer,partnership,consultancy,employment}'::text[]),
  ('term_termination', 'Term and termination',
   'This agreement starts on {{effective_date}} and continues {{term_text}}. Either party may end it with 30 days'' written notice, or at once if the other party materially breaches it and does not put that right within 14 days of notice.',
   'termination', 'active', 60, 'system', '{service_agreement,introducer,partnership,consultancy}'::text[]),
  ('governing_law', 'Governing law',
   'This agreement is governed by the laws of the United Arab Emirates. The courts of the UAE have non-exclusive jurisdiction.',
   'general', 'active', 90, 'system', '{}'::text[]),
  ('electronic_signature', 'Electronic signature',
   'The parties agree this agreement may be signed electronically and in counterparts. An electronic signing record is evidence of each party''s assent.',
   'general', 'active', 95, 'system', '{}'::text[])
) as s(clause_key, title, body, category, status, sort_order, created_by, agreement_types)
where not exists (select 1 from public.contract_clauses c where c.clause_key = s.clause_key);

------------------------------------------------------------
-- 8. Row level security
------------------------------------------------------------
alter table public.agreement_settings enable row level security;
alter table public.legal_number_sequences enable row level security;
alter table public.legal_document_comments enable row level security;

revoke all on public.agreement_settings from anon, authenticated;
revoke all on public.legal_number_sequences from anon, authenticated;
revoke all on public.legal_document_comments from anon, authenticated;
grant select, insert, update on public.agreement_settings to authenticated;
grant select, insert, update on public.legal_document_comments to authenticated;
-- legal_number_sequences: no client access at all (the numbering function writes it).

drop policy if exists "Staff read agreement settings" on public.agreement_settings;
drop policy if exists "Admins write agreement settings" on public.agreement_settings;
drop policy if exists "Tenant isolation" on public.agreement_settings;
create policy "Tenant isolation" on public.agreement_settings as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
create policy "Staff read agreement settings" on public.agreement_settings for select to authenticated
  using (public.rr_is_staff());
create policy "Admins write agreement settings" on public.agreement_settings for all to authenticated
  using (public.rr_is_admin()) with check (public.rr_is_admin());

drop policy if exists "Staff read comments" on public.legal_document_comments;
drop policy if exists "Staff add comments" on public.legal_document_comments;
drop policy if exists "Staff resolve comments" on public.legal_document_comments;
drop policy if exists "Tenant isolation" on public.legal_document_comments;
create policy "Tenant isolation" on public.legal_document_comments as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
create policy "Staff read comments" on public.legal_document_comments for select to authenticated
  using (public.rr_is_staff() and exists (select 1 from public.legal_documents d where d.id = legal_document_id));
create policy "Staff add comments" on public.legal_document_comments for insert to authenticated
  with check (public.rr_is_staff() and exists (select 1 from public.legal_documents d where d.id = legal_document_id));
create policy "Staff resolve comments" on public.legal_document_comments for update to authenticated
  using (public.rr_is_staff()) with check (public.rr_is_staff());

-- The vault tables get the same restrictive company isolation as the rest of HighMast.
do $$
declare
  t text;
begin
  foreach t in array array['legal_documents', 'legal_sign_links', 'legal_sign_pdfs', 'legal_signatures', 'contract_obligations'] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    -- Tables made after the tenancy migration may not have the column yet.
    if not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'tenant_id'
    ) then
      execute format('alter table public.%I add column tenant_id uuid references public.tenants (id)', t);
    end if;
    execute format('update public.%I set tenant_id = %L where tenant_id is null', t, 'a0000000-0000-4000-8000-000000000001');
    execute format('alter table public.%I alter column tenant_id set default %L::uuid', t, 'a0000000-0000-4000-8000-000000000001');
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format(
      'create policy "Tenant isolation" on public.%I as restrictive for all to authenticated
         using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
  end loop;
end $$;

-- Sign links and PDFs inherit the company of their agreement.
create or replace function public.rr_legal_child_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'legal_sign_pdfs' then
    select d.tenant_id into new.tenant_id
    from public.legal_sign_links l join public.legal_documents d on d.id = l.legal_document_id
    where l.id = new.link_id;
  else
    select d.tenant_id into new.tenant_id from public.legal_documents d where d.id = new.legal_document_id;
  end if;
  return new;
end $$;

revoke all on function public.rr_legal_child_tenant() from public;

do $$
declare
  t text;
begin
  foreach t in array array['legal_sign_links', 'legal_sign_pdfs', 'legal_signatures'] loop
    execute format('drop trigger if exists rr_legal_child_tenant on public.%I', t);
    execute format(
      'create trigger rr_legal_child_tenant before insert on public.%I
         for each row execute function public.rr_legal_child_tenant()', t);
  end loop;
end $$;

-- AI connector: may read agreements, never writes comments, settings or new versions.
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is null then
    return;
  end if;
  drop policy if exists "AI never writes comments" on public.legal_document_comments;
  create policy "AI never writes comments" on public.legal_document_comments as restrictive for insert to authenticated
    with check (public.rr_mcp_key_id() is null);
  drop policy if exists "AI never changes comments" on public.legal_document_comments;
  create policy "AI never changes comments" on public.legal_document_comments as restrictive for update to authenticated
    using (public.rr_mcp_key_id() is null);
  drop policy if exists "AI never changes settings" on public.agreement_settings;
  create policy "AI never changes settings" on public.agreement_settings as restrictive for update to authenticated
    using (public.rr_mcp_key_id() is null) with check (public.rr_mcp_key_id() is null);
  drop policy if exists "AI never adds settings" on public.agreement_settings;
  create policy "AI never adds settings" on public.agreement_settings as restrictive for insert to authenticated
    with check (public.rr_mcp_key_id() is null);
end $$;

notify pgrst, 'reload schema';
