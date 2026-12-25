-- HighMast Phase 3B: employee expense claims.
--
-- Flow: draft -> submitted -> approved or rejected (a manager or admin who is
-- not the claimant) -> paid (manager or admin marks it paid with a payment
-- reference and optional proof file). The claimant may cancel while a claim is
-- a draft or submitted.
--
-- Money: amounts are numeric(14,2) in the claim currency; the AED value uses
-- the claim's FX rate and rr_money_round. The app does its sums with the
-- bigint helpers in app/src/lib/money.
--
-- Books (through the existing ledger functions, rr_gl_create_draft and
-- rr_gl_post_journal, so posting stays enforced in the database):
--   on approve: Dr 6000 Operating expenses (net, plus VAT as the same input VAT
--               stub the expense auto post uses), Cr 2200 Employee claims payable
--   on paid:    Dr 2200 Employee claims payable, Cr 1100 Bank
-- If the company has no chart of accounts yet, the claim still moves on and
-- ledger_note says the journal was skipped.
--
-- Costing: a paid claim also writes one ordinary expenses row (category
-- "Employee claim", the employee and the linked quote reference), so it shows
-- on Expenses and in quote profit, and a project cost line when it is linked to
-- a project. Deal links (company, AI CRM, CTRM) feed the Phase 3C cost rollups.
--
-- Maker-checker (tenant setting, off by default): when on, whoever approved a
-- claim cannot also mark it paid.
--
-- Storage: bucket expense-receipts (private). Path <tenant>/<employee>/<file>
-- for receipts (the employee), <tenant>/<employee>/proof/<file> for payment
-- proof (managers).
--
-- Needs: 20261363090000_my_space_self_service, 20261357090000_gl_journal_draft_checks.
-- Safe to re-run. No existing data changes.
--
-- To reverse: drop table if exists public.expense_claims; drop function if exists public.rr_expense_claim_save(jsonb) ...

set client_min_messages = warning;

do $$
begin
  if to_regprocedure('public.rr_ss_guard(boolean)') is null then
    raise exception 'Run 20261363090000_my_space_self_service.sql first.';
  end if;
  if to_regprocedure('public.rr_gl_create_draft(date, text, text, text, jsonb)') is null then
    raise exception 'Run 20261357090000_gl_journal_draft_checks.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Chart of accounts: employee claims payable
------------------------------------------------------------
insert into public.gl_accounts (tenant_id, code, name, account_type, notes)
select distinct a.tenant_id, '2200', 'Employee claims payable', 'liability', 'Phase 3B expense claims (Unverified starter CoA)'
from public.gl_accounts a
where a.code = '2000'
on conflict (tenant_id, code) do nothing;

------------------------------------------------------------
-- 2. Claims
------------------------------------------------------------
create table if not exists public.expense_claims (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  claim_number text not null default '',
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  claim_date date not null default current_date,
  category text not null default 'other' check (category in (
    'travel', 'fuel', 'parking', 'meals', 'accommodation', 'client_entertainment',
    'office_supplies', 'phone_internet', 'training', 'visa_fees', 'other'
  )),
  merchant text not null default '' check (length(merchant) <= 200),
  description text not null default '' check (length(description) <= 2000),
  currency text not null default 'AED' check (currency ~ '^[A-Z]{3}$'),
  amount numeric(14, 2) not null check (amount > 0),
  vat_amount numeric(14, 2) not null default 0 check (vat_amount >= 0),
  fx_rate numeric(18, 8) not null default 1 check (fx_rate > 0),
  amount_aed numeric(14, 2) not null default 0,
  vat_aed numeric(14, 2) not null default 0,
  link_type text not null default 'overhead' check (link_type in ('overhead', 'deal', 'project')),
  deal_kind text check (deal_kind in ('company', 'ai_crm', 'ctrm_next')),
  deal_id uuid,
  quote_ref text not null default '',
  project_id uuid references public.delivery_projects (id) on delete set null,
  receipt_path text not null default '',
  receipt_name text not null default '',
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'paid', 'canceled')),
  submitted_at timestamptz,
  decided_by uuid references public.app_users (id) on delete set null,
  decided_at timestamptz,
  decision_note text not null default '',
  paid_by uuid references public.app_users (id) on delete set null,
  paid_at timestamptz,
  paid_on date,
  payment_reference text not null default '',
  payment_proof_path text not null default '',
  expense_id uuid references public.expenses (id) on delete set null,
  approval_journal_id uuid references public.gl_journals (id) on delete set null,
  payment_journal_id uuid references public.gl_journals (id) on delete set null,
  ledger_note text not null default '',
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint expense_claims_vat_lt_amount check (vat_amount < amount),
  constraint expense_claims_link check (
    (link_type = 'overhead' and deal_id is null and project_id is null)
    or (link_type = 'deal' and deal_kind is not null and deal_id is not null)
    or (link_type = 'project' and project_id is not null)
  ),
  constraint expense_claims_receipt_path check (receipt_path = '' or receipt_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/'),
  constraint expense_claims_proof_path check (payment_proof_path = '' or payment_proof_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/proof/')
);
create index if not exists expense_claims_tenant_idx on public.expense_claims (tenant_id, status, claim_date desc) where deleted_at is null;
create index if not exists expense_claims_employee_idx on public.expense_claims (employee_id, claim_date desc);
create index if not exists expense_claims_deal_idx on public.expense_claims (deal_kind, deal_id) where deal_id is not null;
create index if not exists expense_claims_project_idx on public.expense_claims (project_id) where project_id is not null;
create unique index if not exists expense_claims_number_uidx on public.expense_claims (tenant_id, claim_number) where claim_number <> '';

comment on table public.expense_claims is
  'Phase 3B: employee expense claims (submitted, approved, paid). A paid claim writes an expenses row and ledger journals.';

------------------------------------------------------------
-- 3. RLS: the employee reads their own; managers read all. Writes only
--    through the functions below.
------------------------------------------------------------
alter table public.expense_claims enable row level security;
revoke all on public.expense_claims from anon, authenticated;
grant select on public.expense_claims to authenticated;

drop policy if exists "Tenant isolation" on public.expense_claims;
create policy "Tenant isolation" on public.expense_claims as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Employees read own" on public.expense_claims;
create policy "Employees read own" on public.expense_claims for select to authenticated
  using (employee_id = public.rr_my_employee_id());
drop policy if exists "Managers read" on public.expense_claims;
create policy "Managers read" on public.expense_claims for select to authenticated
  using (public.rr_is_manager_or_admin() and (select public.rr_aal2_ok()));
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never reads" on public.expense_claims;
    create policy "AI never reads" on public.expense_claims as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
  end if;
end $$;

------------------------------------------------------------
-- 4. Storage: expense-receipts
------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Supabase Storage here: skipping the expense-receipts bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('expense-receipts', 'expense-receipts', false, 10485760,
          array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
  on conflict (id) do update set public = false, file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

  drop policy if exists "Expense receipts: add own" on storage.objects;
  create policy "Expense receipts: add own" on storage.objects for insert to authenticated
    with check (
      bucket_id = 'expense-receipts'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and (
        (split_part(name, '/', 2) = coalesce(public.rr_my_employee_id()::text, '-') and split_part(name, '/', 3) <> 'proof')
        or (public.rr_is_manager_or_admin() and split_part(name, '/', 3) = 'proof')
      )
    );
  drop policy if exists "Expense receipts: read own or managers" on storage.objects;
  create policy "Expense receipts: read own or managers" on storage.objects for select to authenticated
    using (
      bucket_id = 'expense-receipts'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and (split_part(name, '/', 2) = coalesce(public.rr_my_employee_id()::text, '-') or public.rr_is_manager_or_admin())
    );
end $$;

------------------------------------------------------------
-- 5. Functions
------------------------------------------------------------

-- Create or change my claim (draft or submitted, not yet decided). p_submit sends it.
-- p: {id?, claim_date, category, merchant, description, currency, amount, vat_amount,
--     fx_rate, link_type, deal_kind, deal_id, quote_ref, project_id, receipt_path, receipt_name}
create or replace function public.rr_expense_claim_save(p jsonb, p_submit boolean default false)
returns public.expense_claims
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(true);
  tenant uuid := public.rr_my_tenant_id();
  c public.expense_claims;
  cid uuid := nullif(p->>'id', '')::uuid;
  amt numeric := round(coalesce(nullif(p->>'amount', '')::numeric, 0), 2);
  vat numeric := round(coalesce(nullif(p->>'vat_amount', '')::numeric, 0), 2);
  fx numeric := coalesce(nullif(p->>'fx_rate', '')::numeric, 1);
  cur text := upper(coalesce(nullif(btrim(p->>'currency'), ''), 'AED'));
  link text := coalesce(nullif(p->>'link_type', ''), 'overhead');
  dkind text := nullif(p->>'deal_kind', '');
  did uuid := nullif(p->>'deal_id', '')::uuid;
  pid uuid := nullif(p->>'project_id', '')::uuid;
  rpath text := coalesce(p->>'receipt_path', '');
  cdate date := coalesce(nullif(p->>'claim_date', '')::date, current_date);
  next_no int;
begin
  if amt <= 0 then
    raise exception 'Enter the amount' using errcode = '22023';
  end if;
  if vat < 0 or vat >= amt then
    raise exception 'VAT must be zero or more and less than the amount' using errcode = '22023';
  end if;
  if cur = 'AED' then
    fx := 1;
  elsif fx <= 0 or fx > 10000 then
    raise exception 'Enter the exchange rate to AED' using errcode = '22023';
  end if;
  if cdate > current_date or cdate < current_date - 365 then
    raise exception 'The receipt date must be within the last year' using errcode = '22023';
  end if;
  if link = 'overhead' then
    dkind := null; did := null; pid := null;
  elsif link = 'deal' then
    pid := null;
    if dkind = 'company' and not exists (select 1 from public.crm x where x.id = did and x.tenant_id = tenant) then
      raise exception 'Deal not found' using errcode = '22023';
    elsif dkind = 'ai_crm' and not exists (select 1 from public.sales_deals x where x.id = did and x.tenant_id = tenant) then
      raise exception 'Deal not found' using errcode = '22023';
    elsif dkind = 'ctrm_next' and not exists (select 1 from public.ctrm_deals x where x.id = did and x.tenant_id = tenant) then
      raise exception 'Deal not found' using errcode = '22023';
    elsif dkind is null or dkind not in ('company', 'ai_crm', 'ctrm_next') then
      raise exception 'Pick the deal' using errcode = '22023';
    end if;
  elsif link = 'project' then
    dkind := null; did := null;
    if not exists (select 1 from public.delivery_projects x where x.id = pid and x.tenant_id = tenant) then
      raise exception 'Project not found' using errcode = '22023';
    end if;
  else
    raise exception 'Pick overhead, a deal or a project' using errcode = '22023';
  end if;
  if rpath <> '' and (split_part(rpath, '/', 1) <> tenant::text or split_part(rpath, '/', 2) <> me::text) then
    raise exception 'Upload the receipt to your own folder first' using errcode = '22023';
  end if;
  if p_submit and rpath = '' then
    raise exception 'Attach the receipt before you submit' using errcode = '22023';
  end if;

  if cid is not null then
    select * into c from public.expense_claims where id = cid and tenant_id = tenant for update;
    if not found or c.employee_id <> me then
      raise exception 'Claim not found' using errcode = 'P0002';
    end if;
    if c.status not in ('draft', 'submitted') or c.deleted_at is not null then
      raise exception 'This claim has been decided and cannot be changed' using errcode = '22023';
    end if;
    update public.expense_claims set
      claim_date = cdate, category = coalesce(nullif(p->>'category', ''), 'other'),
      merchant = left(btrim(coalesce(p->>'merchant', '')), 200),
      description = left(btrim(coalesce(p->>'description', '')), 2000),
      currency = cur, amount = amt, vat_amount = vat, fx_rate = fx,
      amount_aed = public.rr_money_round(amt * fx, 'AED'), vat_aed = public.rr_money_round(vat * fx, 'AED'),
      link_type = link, deal_kind = dkind, deal_id = did, project_id = pid,
      quote_ref = left(btrim(coalesce(p->>'quote_ref', '')), 60),
      receipt_path = rpath, receipt_name = left(coalesce(p->>'receipt_name', ''), 200),
      status = case when p_submit then 'submitted' else status end,
      submitted_at = case when p_submit and submitted_at is null then now() else submitted_at end,
      updated_at = now()
    where id = cid
    returning * into c;
    return c;
  end if;

  perform pg_advisory_xact_lock(hashtext('rr_expense_claim_number:' || tenant::text));
  select coalesce(max(nullif(regexp_replace(substr(claim_number, 9), '\D', '', 'g'), '')::int), 0) + 1 into next_no
    from public.expense_claims where tenant_id = tenant and claim_number like 'EC-' || to_char(current_date, 'YYYY') || '-%';
  insert into public.expense_claims (
    tenant_id, claim_number, employee_id, claim_date, category, merchant, description, currency, amount, vat_amount,
    fx_rate, amount_aed, vat_aed, link_type, deal_kind, deal_id, quote_ref, project_id, receipt_path, receipt_name,
    status, submitted_at, created_by)
  values (
    tenant, 'EC-' || to_char(current_date, 'YYYY') || '-' || lpad(next_no::text, 4, '0'), me, cdate,
    coalesce(nullif(p->>'category', ''), 'other'), left(btrim(coalesce(p->>'merchant', '')), 200),
    left(btrim(coalesce(p->>'description', '')), 2000), cur, amt, vat, fx,
    public.rr_money_round(amt * fx, 'AED'), public.rr_money_round(vat * fx, 'AED'),
    link, dkind, did, left(btrim(coalesce(p->>'quote_ref', '')), 60), pid, rpath, left(coalesce(p->>'receipt_name', ''), 200),
    case when p_submit then 'submitted' else 'draft' end, case when p_submit then now() end, public.rr_current_user_id())
  returning * into c;
  return c;
end;
$$;

create or replace function public.rr_expense_claim_cancel(p_id uuid)
returns public.expense_claims
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(true);
  c public.expense_claims;
begin
  select * into c from public.expense_claims where id = p_id and tenant_id = public.rr_my_tenant_id() for update;
  if not found or c.employee_id <> me then
    raise exception 'Claim not found' using errcode = 'P0002';
  end if;
  if c.status not in ('draft', 'submitted') then
    raise exception 'Only draft or submitted claims can be cancelled' using errcode = '22023';
  end if;
  update public.expense_claims set status = 'canceled', updated_at = now() where id = p_id returning * into c;
  return c;
end;
$$;

-- Ledger helper: draft + post one journal, or say why it was skipped.
create or replace function public.rr_expense_claim_journal(
  c public.expense_claims, p_kind text, p_date date, out journal_id uuid, out note text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  opex uuid;
  payable uuid;
  bank uuid;
  net numeric := c.amount_aed - c.vat_aed;
  lines jsonb;
  j public.gl_journals;
begin
  select id into opex from public.gl_accounts where tenant_id = c.tenant_id and code = '6000' and is_active and is_postable;
  select id into payable from public.gl_accounts where tenant_id = c.tenant_id and code = '2200' and is_active and is_postable;
  select id into bank from public.gl_accounts where tenant_id = c.tenant_id and code = '1100' and is_active and is_postable;
  if opex is null or payable is null or (p_kind = 'paid' and bank is null) then
    note := 'Ledger skipped: accounts 6000, 2200 and 1100 are needed in the chart of accounts.';
    return;
  end if;
  if p_kind = 'approve' then
    lines := jsonb_build_array(
      jsonb_build_object('account_id', opex, 'debit', net::text, 'credit', '0', 'memo', 'Employee claim ' || c.claim_number));
    if c.vat_aed > 0 then
      lines := lines || jsonb_build_array(
        jsonb_build_object('account_id', opex, 'debit', c.vat_aed::text, 'credit', '0', 'memo', 'Input VAT stub ' || c.claim_number));
    end if;
    lines := lines || jsonb_build_array(
      jsonb_build_object('account_id', payable, 'debit', '0', 'credit', c.amount_aed::text, 'memo', 'Owed to employee ' || c.claim_number));
  else
    lines := jsonb_build_array(
      jsonb_build_object('account_id', payable, 'debit', c.amount_aed::text, 'credit', '0', 'memo', 'Paid to employee ' || c.claim_number),
      jsonb_build_object('account_id', bank, 'debit', '0', 'credit', c.amount_aed::text, 'memo', 'Bank ' || c.claim_number));
  end if;
  j := public.rr_gl_create_draft(p_date,
         case when p_kind = 'approve' then 'Expense claim approved ' else 'Expense claim paid ' end || c.claim_number
           || ' (Unverified - not tax advice)',
         'expense_claim', p_kind || ':' || c.id::text, lines);
  j := public.rr_gl_post_journal(j.id);
  journal_id := j.id;
  note := '';
end;
$$;
revoke all on function public.rr_expense_claim_journal(public.expense_claims, text, date) from public, anon, authenticated;

create or replace function public.rr_expense_claim_decide(p_id uuid, p_decision text, p_note text default '')
returns public.expense_claims
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  c public.expense_claims;
  jid uuid;
  jnote text := '';
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  select * into c from public.expense_claims where id = p_id and tenant_id = public.rr_my_tenant_id() and deleted_at is null for update;
  if not found then
    raise exception 'Claim not found' using errcode = 'P0002';
  end if;
  perform public.rr_ss_approver_guard(c.employee_id);
  if c.status <> 'submitted' then
    raise exception 'Only submitted claims can be decided' using errcode = '22023';
  end if;
  if p_decision = 'reject' and btrim(coalesce(p_note, '')) = '' then
    raise exception 'Say why the claim is rejected' using errcode = '22023';
  end if;
  if p_decision = 'approve' then
    select r.journal_id, r.note into jid, jnote from public.rr_expense_claim_journal(c, 'approve', current_date) r;
  end if;
  update public.expense_claims
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         decided_by = public.rr_current_user_id(), decided_at = now(),
         decision_note = left(coalesce(p_note, ''), 1000),
         approval_journal_id = jid, ledger_note = coalesce(jnote, ''), updated_at = now()
   where id = p_id
  returning * into c;
  return c;
end;
$$;

create or replace function public.rr_expense_claim_mark_paid(
  p_id uuid, p_paid_on date, p_reference text, p_proof_path text default '')
returns public.expense_claims
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  c public.expense_claims;
  e public.hr_employees;
  exp_id uuid;
  jid uuid;
  jnote text := '';
begin
  select * into c from public.expense_claims where id = p_id and tenant_id = public.rr_my_tenant_id() and deleted_at is null for update;
  if not found then
    raise exception 'Claim not found' using errcode = 'P0002';
  end if;
  perform public.rr_ss_approver_guard(c.employee_id);
  if c.status <> 'approved' then
    raise exception 'Only approved claims can be marked paid' using errcode = '22023';
  end if;
  if public.rr_maker_checker_active(c.tenant_id) and c.decided_by is not distinct from public.rr_current_user_id() then
    raise exception 'Maker-checker is on: someone other than the approver marks it paid' using errcode = '42501';
  end if;
  if p_paid_on is null or p_paid_on > current_date or p_paid_on < c.claim_date then
    raise exception 'Check the payment date' using errcode = '22023';
  end if;
  if btrim(coalesce(p_reference, '')) = '' then
    raise exception 'Enter the bank or cash reference' using errcode = '22023';
  end if;
  if coalesce(p_proof_path, '') <> '' and (split_part(p_proof_path, '/', 1) <> c.tenant_id::text
       or split_part(p_proof_path, '/', 2) <> c.employee_id::text or split_part(p_proof_path, '/', 3) <> 'proof') then
    raise exception 'Upload the payment proof to the claim folder first' using errcode = '22023';
  end if;

  select * into e from public.hr_employees where id = c.employee_id;
  insert into public.expenses (tenant_id, date, vendor, category, amount, amount_ex_vat, vat_amount, payment_method,
                               references_text, notes, quote_ref, status, hr_employee_id)
  values (c.tenant_id, p_paid_on, coalesce(nullif(c.merchant, ''), e.full_name), 'Employee claim', c.amount_aed,
          c.amount_aed - c.vat_aed, c.vat_aed, 'Employee reimbursement',
          left(c.claim_number || ' ' || btrim(p_reference), 300),
          left('Expense claim by ' || e.full_name || coalesce(': ' || nullif(c.description, ''), ''), 2000),
          c.quote_ref, 'Recorded', c.employee_id)
  returning id into exp_id;

  if c.project_id is not null then
    insert into public.project_cost_lines (tenant_id, project_id, cost_date, category, description, amount_aed, created_by)
    values (c.tenant_id, c.project_id, c.claim_date, 'expense', left('Expense claim ' || c.claim_number || ' ' || e.full_name, 500),
            c.amount_aed - c.vat_aed, public.rr_current_user_id());
  end if;

  select r.journal_id, r.note into jid, jnote from public.rr_expense_claim_journal(c, 'paid', p_paid_on) r;

  update public.expense_claims
     set status = 'paid', paid_by = public.rr_current_user_id(), paid_at = now(), paid_on = p_paid_on,
         payment_reference = left(btrim(p_reference), 200), payment_proof_path = coalesce(p_proof_path, ''),
         expense_id = exp_id, payment_journal_id = jid,
         ledger_note = btrim(c.ledger_note || ' ' || coalesce(jnote, '')), updated_at = now()
   where id = p_id
  returning * into c;
  return c;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.rr_expense_claim_save(jsonb, boolean)',
    'public.rr_expense_claim_cancel(uuid)',
    'public.rr_expense_claim_decide(uuid, text, text)',
    'public.rr_expense_claim_mark_paid(uuid, date, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Older blanket migrations (20260926090000_security_rls and friends) give every
-- public table "Staff full access" and "Viewers read" when they are re-run.
-- These tables hold one person's own records, so drop those broad policies
-- again here; re-run this file after re-running any of the older ones.
do $$
declare t text;
begin
  foreach t in array array['expense_claims'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
  end loop;
end $$;
