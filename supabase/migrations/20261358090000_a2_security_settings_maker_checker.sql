-- Step A2 groundwork (Phase 1B + 1C): company security settings, field
-- permissions for sensitive data, maker-checker on sensitive approvals, and
-- two step sign in (aal2) checked by the database, not only the screens.
--
-- 1. tenant_security_settings (one row per company, defaults when missing):
--      maker_checker_enabled     false. Can only be switched on while the company
--                                has at least two active managers or admins. If it
--                                later drops below two, the rule pauses itself
--                                (rr_maker_checker_active), so a small team is
--                                never locked out.
--      credit_note_threshold_aed 5000. Credit notes at or above this need a checker.
--      sensitive_fields_scope    'manager_admin' (safe default, matches the 21 Nov
--                                HR/payroll fix) or 'admin_only'.
--      require_aal2              true. Admin, manager and Sales must have finished
--                                two step sign in for sensitive reads and writes.
--    Read: any member of the company. Write: rr_security_settings_update() only
--    (admin, two step done). No direct table writes.
--
-- 2. Two step in the database:
--      rr_session_aal()  the 'aal' claim of the caller's sign in token.
--      rr_aal2_ok()      true for service role / SQL editor, for roles that do
--                        not need two step (staff, viewer), for AI connector
--                        sessions (an MCP key is its own credential, issued by an
--                        admin, with department limits), when require_aal2 is off,
--                        or when the session is aal2.
--    A RESTRICTIVE "Two step sign in" policy on HR, payroll, ledger, field access
--    log, API key and webhook tables. The app already blocks these roles until
--    two step is done, so nobody loses access they have today.
--
-- 3. Field permissions: rr_sensitive_field_allowed(field) = two step done and
--    (manager or admin, or admin only when sensitive_fields_scope = 'admin_only').
--    When the A1 file is applied, rr_fle_can_read() is replaced to use it, so
--    Reveal, Show pay and the payroll read follow the setting.
--
-- 4. Maker-checker (only while active):
--      approval_requests: requested_by and decided_by are set by the database to
--        the signed in person (no longer trusted from the browser); a person
--        cannot approve or reject their own request; only pending requests change.
--      payroll_runs  -> approved / paid       needs an approved 'payroll_run' request.
--      payment_log   negative amount (reversal) needs an approved 'payment_reversal'
--                    request for the reversed payment (external_ref reversal:<id>)
--                    or, failing that, for the invoice reference.
--      invoices      credit note at or above the threshold needs an approved
--                    'credit_note' request for the credited invoice.
--    "Approved" means decided by someone other than the requester. Service role
--    and SQL editor work is not checked.
--
-- Needs: approval_requests, payroll_runs, payment_log, invoices (all on live).
-- Optional pieces are skipped with a notice when their table or column is
-- missing (credit notes need 20261347090000; field permissions need A1).
-- Changes to existing data: none. Safe to re-run.
--
-- To reverse: drop the "Two step sign in" policies, the triggers
-- rr_approval_requests_guard, rr_payroll_runs_maker_checker,
-- rr_payment_log_maker_checker, rr_invoices_maker_checker, then the functions
-- and table created here. If A1 is applied, re-run its rr_fle_can_read().

begin;

------------------------------------------------------------
-- 1. Settings
------------------------------------------------------------
create table if not exists public.tenant_security_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  maker_checker_enabled boolean not null default false,
  credit_note_threshold_aed numeric(14, 2) not null default 5000 check (credit_note_threshold_aed >= 0),
  sensitive_fields_scope text not null default 'manager_admin'
    check (sensitive_fields_scope in ('manager_admin', 'admin_only')),
  require_aal2 boolean not null default true,
  updated_by uuid references public.app_users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.tenant_security_settings enable row level security;
revoke all on public.tenant_security_settings from anon, authenticated;
grant select on public.tenant_security_settings to authenticated;

drop policy if exists "Members read security settings" on public.tenant_security_settings;
create policy "Members read security settings" on public.tenant_security_settings
  for select to authenticated
  using (tenant_id = public.rr_my_tenant_id() and public.rr_is_member());

drop policy if exists "Tenant isolation" on public.tenant_security_settings;
create policy "Tenant isolation" on public.tenant_security_settings
  as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id))
  with check (public.rr_same_tenant(tenant_id));

comment on table public.tenant_security_settings is
  'Phase 1B/1C: maker-checker (off by default), credit note threshold, sensitive field scope, two step in the database. Change with rr_security_settings_update().';

-- A claim from the sign in token (request.jwt.claims or request.jwt.claim.<name>).
create or replace function public.rr_session_claim(p_name text)
returns text
language plpgsql
stable
as $$
declare
  v text;
begin
  begin
    v := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> p_name;
  exception when others then
    v := null;
  end;
  return coalesce(nullif(v, ''), nullif(current_setting('request.jwt.claim.' || p_name, true), ''));
end;
$$;
grant execute on function public.rr_session_claim(text) to authenticated;

create or replace function public.rr_session_aal()
returns text
language sql
stable
as $$
  select coalesce(public.rr_session_claim('aal'), 'aal1')
$$;
grant execute on function public.rr_session_aal() to authenticated;

-- Settings for the caller's company, with defaults when no row exists.
create or replace function public.rr_security_settings()
returns table (maker_checker_enabled boolean, credit_note_threshold_aed numeric, sensitive_fields_scope text,
               require_aal2 boolean, eligible_approvers int, maker_checker_active boolean, session_aal text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  s public.tenant_security_settings;
  n int;
begin
  select * into s from public.tenant_security_settings t where t.tenant_id = tenant;
  select count(*)::int into n from public.app_users u
    where u.tenant_id = tenant and u.active and u.role in ('admin', 'manager');
  return query select
    coalesce(s.maker_checker_enabled, false),
    coalesce(s.credit_note_threshold_aed, 5000::numeric),
    coalesce(s.sensitive_fields_scope, 'manager_admin'),
    coalesce(s.require_aal2, true),
    n,
    coalesce(s.maker_checker_enabled, false) and n >= 2,
    public.rr_session_aal();
end;
$$;
revoke all on function public.rr_security_settings() from public, anon;
grant execute on function public.rr_security_settings() to authenticated;

------------------------------------------------------------
-- 2. Two step in the database
------------------------------------------------------------
create or replace function public.rr_aal2_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  req boolean;
begin
  if auth.uid() is null then
    return true;                                   -- service role, SQL editor
  end if;
  if public.rr_session_claim('hm_mcp_key') is not null then
    return true;                                   -- AI connector key session
  end if;
  if coalesce(public.rr_current_role(), '') not in ('admin', 'manager', 'sales') then
    return true;                                   -- roles without two step
  end if;
  select t.require_aal2 into req from public.tenant_security_settings t where t.tenant_id = public.rr_my_tenant_id();
  if not coalesce(req, true) then
    return true;
  end if;
  return public.rr_session_aal() = 'aal2';
end;
$$;
grant execute on function public.rr_aal2_ok() to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'hr_employees', 'payroll_runs', 'payroll_lines', 'payroll_exports', 'hr_attendance_days',
    'hr_employee_documents', 'fle_access_log', 'gl_journals', 'gl_journal_lines',
    'api_keys', 'webhook_endpoints'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'Two step policy skipped: % is not here yet', t;
      continue;
    end if;
    execute format('drop policy if exists "Two step sign in" on public.%I', t);
    execute format(
      'create policy "Two step sign in" on public.%I as restrictive for all to authenticated '
      'using ((select public.rr_aal2_ok())) with check ((select public.rr_aal2_ok()))', t);
  end loop;
end;
$$;

------------------------------------------------------------
-- 3. Field permissions
------------------------------------------------------------
create or replace function public.rr_sensitive_field_allowed(p_field text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  scope text;
begin
  if not public.rr_aal2_ok() then
    return false;
  end if;
  select t.sensitive_fields_scope into scope from public.tenant_security_settings t
    where t.tenant_id = public.rr_my_tenant_id();
  if p_field in ('hr.basic_salary', 'hr.iban', 'hr.emirates_id', 'hr.passport_no', 'hr.national_id',
                 'payroll.line', 'wanders.passport_number') then
    return case when coalesce(scope, 'manager_admin') = 'admin_only' then public.rr_is_admin()
                else public.rr_is_manager_or_admin() end;
  end if;
  return public.rr_is_admin();
end;
$$;
grant execute on function public.rr_sensitive_field_allowed(text) to authenticated;

do $$
begin
  if to_regprocedure('public.rr_fle_can_read(text)') is null then
    raise notice 'Field permissions: rr_fle_can_read not here yet (A1 not applied), skipped';
    return;
  end if;
  execute $f$
    create or replace function public.rr_fle_can_read(p_field text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public, auth
    as $b$ select public.rr_sensitive_field_allowed(p_field) $b$
  $f$;
  execute 'grant execute on function public.rr_fle_can_read(text) to authenticated';
end;
$$;

------------------------------------------------------------
-- Change the settings (admin, two step done)
------------------------------------------------------------
create or replace function public.rr_security_settings_update(
  p_maker_checker boolean default null,
  p_credit_note_threshold numeric default null,
  p_sensitive_scope text default null,
  p_require_aal2 boolean default null
)
returns setof public.tenant_security_settings
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  n int;
begin
  if not public.rr_is_admin() then
    raise exception 'Only admins can change security settings' using errcode = '42501';
  end if;
  if public.rr_session_aal() <> 'aal2' and auth.uid() is not null then
    raise exception 'Finish two step sign in before changing security settings' using errcode = '42501';
  end if;
  if p_sensitive_scope is not null and p_sensitive_scope not in ('manager_admin', 'admin_only') then
    raise exception 'Unknown scope %', p_sensitive_scope using errcode = '22023';
  end if;
  if p_credit_note_threshold is not null and (p_credit_note_threshold < 0 or p_credit_note_threshold > 100000000) then
    raise exception 'Credit note threshold must be between 0 and 100,000,000' using errcode = '22023';
  end if;
  if coalesce(p_maker_checker, false) then
    select count(*)::int into n from public.app_users u
      where u.tenant_id = tenant and u.active and u.role in ('admin', 'manager');
    if n < 2 then
      raise exception 'Maker-checker needs a second active manager or admin to approve. Add one first.'
        using errcode = '22023';
    end if;
  end if;

  insert into public.tenant_security_settings (tenant_id) values (tenant) on conflict (tenant_id) do nothing;
  return query
    update public.tenant_security_settings t set
      maker_checker_enabled = coalesce(p_maker_checker, t.maker_checker_enabled),
      credit_note_threshold_aed = coalesce(round(p_credit_note_threshold, 2), t.credit_note_threshold_aed),
      sensitive_fields_scope = coalesce(p_sensitive_scope, t.sensitive_fields_scope),
      require_aal2 = coalesce(p_require_aal2, t.require_aal2),
      updated_by = public.rr_current_user_id(),
      updated_at = now()
    where t.tenant_id = tenant
    returning t.*;
end;
$$;
revoke all on function public.rr_security_settings_update(boolean, numeric, text, boolean) from public, anon;
grant execute on function public.rr_security_settings_update(boolean, numeric, text, boolean) to authenticated;

------------------------------------------------------------
-- 4. Maker-checker
------------------------------------------------------------
create or replace function public.rr_maker_checker_active(p_tenant uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select t.maker_checker_enabled from public.tenant_security_settings t
                   where t.tenant_id = coalesce(p_tenant, public.rr_my_tenant_id())), false)
     and (select count(*) from public.app_users u
          where u.tenant_id = coalesce(p_tenant, public.rr_my_tenant_id()) and u.active and u.role in ('admin', 'manager')) >= 2
$$;
grant execute on function public.rr_maker_checker_active(uuid) to authenticated;

-- True when an approved request exists, decided by someone other than the requester.
create or replace function public.rr_has_checker_approval(p_tenant uuid, p_object_type text, p_object_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.approval_requests a
    where a.tenant_id = p_tenant and a.object_type = p_object_type and a.object_id = p_object_id
      and a.status = 'approved' and a.decided_by is not null
      and a.decided_by is distinct from a.requested_by
  )
$$;

create or replace function public.rr_approval_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_current_user_id();
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if coalesce(new.status, 'pending') <> 'pending' then
      raise exception 'New approval requests start as pending' using errcode = '42501';
    end if;
    new.requested_by := me;
    new.status := 'pending';
    new.decided_by := null;
    new.decided_at := null;
    return new;
  end if;
  -- UPDATE
  if old.status <> 'pending' then
    raise exception 'This request was already decided' using errcode = '42501';
  end if;
  if new.object_type is distinct from old.object_type or new.object_id is distinct from old.object_id
     or new.action is distinct from old.action or new.amount_aed is distinct from old.amount_aed
     or new.requested_by is distinct from old.requested_by or new.tenant_id is distinct from old.tenant_id then
    raise exception 'A request cannot be changed, only decided' using errcode = '42501';
  end if;
  if new.status in ('approved', 'rejected') then
    new.decided_by := me;
    new.decided_at := now();
    if public.rr_maker_checker_active(old.tenant_id) and me is not distinct from old.requested_by then
      raise exception 'You cannot approve or reject your own request. Another manager or admin must decide.'
        using errcode = '42501';
    end if;
  elsif new.status = 'canceled' then
    new.decided_by := me;
    new.decided_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists rr_approval_requests_guard on public.approval_requests;
create trigger rr_approval_requests_guard
  before insert or update on public.approval_requests
  for each row execute function public.rr_approval_requests_guard();

create or replace function public.rr_payroll_runs_maker_checker()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null or not public.rr_maker_checker_active(new.tenant_id) then
    return new;
  end if;
  if new.status in ('approved', 'paid')
     and (tg_op = 'INSERT' or old.status not in ('approved', 'paid'))
     and not public.rr_has_checker_approval(new.tenant_id, 'payroll_run', new.id::text) then
    raise exception 'Payroll needs a second approver: raise an approval request and ask another manager or admin to approve it.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists rr_payroll_runs_maker_checker on public.payroll_runs;
create trigger rr_payroll_runs_maker_checker
  before insert or update on public.payroll_runs
  for each row execute function public.rr_payroll_runs_maker_checker();

create or replace function public.rr_payment_log_maker_checker()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := coalesce(new.tenant_id, public.rr_my_tenant_id());
  target text;
begin
  if auth.uid() is null or coalesce(new.amount, 0) >= 0 or not public.rr_maker_checker_active(tenant) then
    return new;
  end if;
  target := substring(coalesce(new.external_ref, '') from '^reversal:(.+)$');
  if not ((target is not null and public.rr_has_checker_approval(tenant, 'payment_reversal', target))
          or public.rr_has_checker_approval(tenant, 'payment_reversal', coalesce(new.invoice_ref, ''))) then
    raise exception 'Reversing a payment needs a second approver: raise a payment reversal request and ask another manager or admin to approve it.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists rr_payment_log_maker_checker on public.payment_log;
create trigger rr_payment_log_maker_checker
  before insert on public.payment_log
  for each row execute function public.rr_payment_log_maker_checker();

create or replace function public.rr_invoices_maker_checker()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := coalesce(new.tenant_id, public.rr_my_tenant_id());
  threshold numeric;
begin
  if auth.uid() is null or new.document_kind is distinct from 'credit_note' or not public.rr_maker_checker_active(tenant) then
    return new;
  end if;
  select coalesce(t.credit_note_threshold_aed, 5000) into threshold
    from public.tenant_security_settings t where t.tenant_id = tenant;
  if abs(coalesce(new.amount, 0)) >= coalesce(threshold, 5000)
     and not public.rr_has_checker_approval(tenant, 'credit_note', coalesce(new.credits_invoice_id::text, '')) then
    raise exception 'A credit note of % or more needs a second approver: raise a credit note request for the invoice and ask another manager or admin to approve it.',
      coalesce(threshold, 5000) using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'invoices' and column_name = 'document_kind') then
    execute 'drop trigger if exists rr_invoices_maker_checker on public.invoices';
    execute 'create trigger rr_invoices_maker_checker before insert on public.invoices '
            'for each row execute function public.rr_invoices_maker_checker()';
  else
    raise notice 'Credit note maker-checker skipped: run 20261347090000_invoice_lock_credit_notes.sql first, then this file again';
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
