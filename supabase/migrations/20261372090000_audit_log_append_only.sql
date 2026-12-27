-- Phase 1A security: append-only, tamper-evident audit_log.
--
-- What this does
--   1. audit_log rows can no longer be changed or deleted by anyone, the
--      service role and the SQL editor included (BEFORE UPDATE/DELETE and
--      BEFORE TRUNCATE triggers). The only delete allowed is the retention
--      prune (rr_audit_prune), which marks its own transaction.
--   2. Every new row is chained: chain_seq (1, 2, 3 per tenant) and
--      row_hash = sha256(prev_hash + the row). Editing or removing a row in
--      the middle breaks the chain, and rr_audit_log_verify() reports where.
--   3. New rows get the tenant of the record they describe. Before this every
--      row took the Red Reach default tenant, so a second tenant's changes
--      were logged under (and readable by admins of) Red Reach.
--   4. Audit triggers on the financial and signing tables that had none:
--      purchase orders and lines, approval requests (PO and payment
--      approvals), GL journals and lines (financial vouchers), client POs,
--      payroll runs, legal documents, sign links and signatures.
--   5. Signature images and signed PDFs are not copied into the log (their
--      SHA-256 hashes already are).
--
-- Changes to existing data: none. Old rows keep a null chain (verification
-- starts at the first chained row). Safe to re-run.
--
-- To reverse:
--   drop trigger if exists rr_audit_log_chain on public.audit_log;
--   drop trigger if exists rr_audit_log_no_change on public.audit_log;
--   drop trigger if exists rr_audit_log_no_truncate on public.audit_log;
--   drop function if exists public.rr_audit_log_chain(), public.rr_audit_log_no_change(),
--     public.rr_audit_log_verify(uuid);
--   (the chain columns and new rr_audit triggers can stay)

set client_min_messages = warning;

alter table public.audit_log add column if not exists chain_seq bigint;
alter table public.audit_log add column if not exists prev_hash text;
alter table public.audit_log add column if not exists row_hash text;

create unique index if not exists idx_audit_log_tenant_chain
  on public.audit_log (tenant_id, chain_seq) where chain_seq is not null;

------------------------------------------------------------
-- Chain every new row (and give it the right tenant)
------------------------------------------------------------
create or replace function public.rr_audit_log_row_hash(r public.audit_log)
returns text
language sql
immutable
set search_path = public
as $$
  select encode(sha256(convert_to(concat_ws('|',
    coalesce(r.prev_hash, ''),
    r.chain_seq::text,
    r.tenant_id::text,
    r.id::text,
    r.table_name,
    r.operation,
    r.row_id,
    r.actor_email,
    array_to_string(r.changed_fields, ','),
    coalesce(r.old_data::text, ''),
    coalesce(r.new_data::text, ''),
    to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  ), 'UTF8')), 'hex')
$$;

create or replace function public.rr_audit_log_chain()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  t uuid;
  last_seq bigint;
  last_hash text;
begin
  -- The record's own tenant, else the signed-in member's, else the column default.
  begin
    t := coalesce(
      nullif(new.new_data->>'tenant_id', '')::uuid,
      nullif(new.old_data->>'tenant_id', '')::uuid,
      public.rr_my_tenant_id(),
      new.tenant_id);
  exception when others then
    t := new.tenant_id;
  end;
  new.tenant_id := t;

  -- One writer per tenant chain at a time, so chain_seq has no gaps or forks.
  perform pg_advisory_xact_lock(hashtextextended('rr_audit_log_chain:' || coalesce(t::text, ''), 0));

  select a.chain_seq, a.row_hash into last_seq, last_hash
  from public.audit_log a
  where a.tenant_id is not distinct from t and a.chain_seq is not null
  order by a.chain_seq desc
  limit 1;

  new.chain_seq := coalesce(last_seq, 0) + 1;
  new.prev_hash := last_hash;
  new.created_at := coalesce(new.created_at, now());
  new.row_hash := public.rr_audit_log_row_hash(new);
  return new;
end;
$$;

drop trigger if exists rr_audit_log_chain on public.audit_log;
create trigger rr_audit_log_chain
  before insert on public.audit_log
  for each row execute function public.rr_audit_log_chain();

------------------------------------------------------------
-- No changes, no deletes, no truncate
------------------------------------------------------------
create or replace function public.rr_audit_log_no_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Retention prune (rr_audit_prune) sets this for its own transaction only.
  if tg_op = 'DELETE' and current_setting('rr.audit_prune', true) = 'on' then
    return old;
  end if;
  raise exception 'audit_log is append-only: % is not allowed', tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists rr_audit_log_no_change on public.audit_log;
create trigger rr_audit_log_no_change
  before update or delete on public.audit_log
  for each row execute function public.rr_audit_log_no_change();

drop trigger if exists rr_audit_log_no_truncate on public.audit_log;
create trigger rr_audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function public.rr_audit_log_no_change();

revoke update, delete, truncate on public.audit_log from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke update, delete, truncate on public.audit_log from service_role';
  end if;
end $$;

-- Retention keeps working: old rows only, flagged for this transaction.
create or replace function public.rr_audit_prune(keep interval default interval '2 years')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if keep < interval '1 year' then
    raise exception 'Audit history must be kept for at least 1 year';
  end if;
  perform set_config('rr.audit_prune', 'on', true);
  delete from public.audit_log where created_at < now() - keep;
  get diagnostics n = row_count;
  perform set_config('rr.audit_prune', 'off', true);
  return n;
end;
$$;
revoke all on function public.rr_audit_prune(interval) from public, anon, authenticated;

------------------------------------------------------------
-- Verify a tenant's chain (admins: own tenant; service role: any)
------------------------------------------------------------
create or replace function public.rr_audit_log_verify(p_tenant uuid default null)
returns table (ok boolean, rows_checked bigint, first_bad_seq bigint, problem text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  t uuid := p_tenant;
  r public.audit_log;
  prev text;
  expected_seq bigint;
  n bigint := 0;
begin
  if auth.uid() is not null then
    if not public.rr_is_admin() then
      raise exception 'Only an admin can verify the audit log' using errcode = '42501';
    end if;
    t := public.rr_my_tenant_id();
  end if;

  for r in
    select * from public.audit_log a
    where a.tenant_id is not distinct from t and a.chain_seq is not null
    order by a.chain_seq
  loop
    n := n + 1;
    if expected_seq is null then
      -- First remaining row (older ones may be pruned): its prev_hash is the anchor.
      expected_seq := r.chain_seq;
    elsif r.chain_seq <> expected_seq then
      return query select false, n, expected_seq, 'row missing from the chain';
      return;
    elsif r.prev_hash is distinct from prev then
      return query select false, n, r.chain_seq, 'prev_hash does not match the row before';
      return;
    end if;
    if r.row_hash is distinct from public.rr_audit_log_row_hash(r) then
      return query select false, n, r.chain_seq, 'row changed after it was written';
      return;
    end if;
    prev := r.row_hash;
    expected_seq := expected_seq + 1;
  end loop;
  return query select true, n, null::bigint, null::text;
end;
$$;

revoke all on function public.rr_audit_log_verify(uuid) from public, anon;
grant execute on function public.rr_audit_log_verify(uuid) to authenticated;
revoke all on function public.rr_audit_log_row_hash(public.audit_log) from public, anon, authenticated;

------------------------------------------------------------
-- Keep signature images and signed PDFs out of the log
------------------------------------------------------------
create or replace function public.rr_audit_redact(tbl text, data jsonb)
returns jsonb
language sql
immutable
as $$
  select case
    when data is null then null
    when tbl = 'app_settings'
      and (data->>'key' ilike '%secret%' or data->>'key' ilike '%token%'
           or data->>'key' ilike '%password%' or data->>'key' ilike '%apikey%' or data->>'key' ilike '%api_key%')
      then jsonb_set(data, '{value}', '"[redacted]"')
    when tbl = 'hr_employees'
      then data - array['basic_salary_aed', 'iban', 'allowances_aed', 'bank_routing_code', 'labour_card_no']
    when tbl = 'payroll_lines'
      then data - array['basic_aed', 'allowances_aed', 'deductions_aed', 'net_aed', 'gratuity_accrual_aed']
    when tbl = 'wanders_passengers'
      then data - array['passport_number']
    when tbl = 'legal_signatures'
      then data - array['signature_png_base64', 'signed_pdf_base64']
    when tbl = 'legal_sign_links'
      then data - array['token_hash']
    else data
  end
$$;

------------------------------------------------------------
-- Audit the financial and signing tables that had no trigger
------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'purchase_orders', 'purchase_order_lines', 'approval_requests',
    'gl_journals', 'gl_journal_lines', 'client_purchase_orders', 'payroll_runs',
    'legal_documents', 'legal_sign_links', 'legal_signatures'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists rr_audit on public.%I', t);
      execute format(
        'create trigger rr_audit after insert or update or delete on public.%I
           for each row execute function public.rr_audit_trigger()',
        t
      );
    end if;
  end loop;
end $$;

comment on column public.audit_log.row_hash is
  'sha256 of prev_hash and this row (rr_audit_log_row_hash). Check with select * from rr_audit_log_verify().';

notify pgrst, 'reload schema';
