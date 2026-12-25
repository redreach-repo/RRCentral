-- HighMast Phase 3A: My Space (employee self-service).
--
-- An employee is the hr_employees row linked to the signed in user
-- (hr_employees.app_user_id, else the same email). HR tables stay managers and
-- admins only (and need two step for them); employees reach their own data
-- only through the rr_my_* functions below, which:
--   * only ever return the caller's own row,
--   * never return salary, IBAN, Emirates ID, passport or other ID numbers
--     (payslips show the caller's own pay, nothing else),
--   * refuse the AI connector (rr_mcp_key_id) for every write.
--
-- New:
--   hr_employees: holiday_region, birthday, birthday_private
--   hr_leave_type_defaults, hr_leave_allowances  leave allocated per type and year
--   hr_leave_requests: leave type 'lieu' (leave in lieu of overtime),
--                      own rows readable by the employee
--   hr_overtime_requests   Pay or Leave in lieu; approved Pay feeds payroll lines,
--                          approved Leave adds to the lieu balance
--   hr_document_renewals   renewal scans employees upload for HR approval
--   company_policies, policy_acknowledgements  coded policies + "Read and acknowledged"
--   storage bucket hr-self-service (private)
--
-- Fixes: rr_hr_leave_decide let any signed in user cancel any pending leave
-- and let a manager approve their own leave. Now: cancel = the employee or a
-- manager/admin; approve/reject = a manager/admin who is not the employee
-- (admins may decide their own when no other approver exists).
--
-- Needs: 20261230130000_hr_leave, 20261350090000_hr_employee_documents,
--        20261357100000_a1_hr_payroll_server_reads, 20261358090000_a2_security_settings_maker_checker.
-- Safe to re-run. No existing data changes (the leave type check is widened).
--
-- To reverse (data in the new tables is lost):
--   drop table if exists public.policy_acknowledgements, public.company_policies,
--     public.hr_document_renewals, public.hr_overtime_requests,
--     public.hr_leave_allowances, public.hr_leave_type_defaults;
--   drop function if exists public.rr_my_employee_id() cascade;  (and the other rr_my_* functions)

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.hr_leave_requests') is null then
    raise exception 'Run 20261230130000_hr_leave.sql first.';
  end if;
  if to_regclass('public.hr_employee_documents') is null then
    raise exception 'Run 20261350090000_hr_employee_documents.sql first.';
  end if;
  if to_regprocedure('public.rr_payroll_lines_read(uuid)') is null then
    raise exception 'Run 20261357100000_a1_hr_payroll_server_reads.sql first.';
  end if;
  if to_regprocedure('public.rr_aal2_ok()') is null then
    raise exception 'Run 20261358090000_a2_security_settings_maker_checker.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 0. Who am I (as an employee), and guards
------------------------------------------------------------
create or replace function public.rr_my_employee_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select e.id
  from public.hr_employees e
  where e.tenant_id = public.rr_my_tenant_id()
    and e.deleted_at is null
    and public.rr_is_member()
    and (
      (e.app_user_id is not null and e.app_user_id = public.rr_current_user_id())
      or (e.app_user_id is null and e.email <> '' and lower(e.email) = public.rr_current_email())
    )
  order by (e.app_user_id is not null) desc, (e.employment_status = 'exited'), e.created_at
  limit 1
$$;
revoke all on function public.rr_my_employee_id() from public, anon;
grant execute on function public.rr_my_employee_id() to authenticated;

-- Every self-service call: a signed in member, two step done where the role needs it, not the AI.
create or replace function public.rr_ss_guard(p_write boolean default false)
returns uuid
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid;
begin
  if not public.rr_is_member() then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    if public.rr_mcp_key_id() is not null then
      raise exception 'The AI connector cannot use My Space' using errcode = '42501';
    end if;
  end if;
  if not public.rr_aal2_ok() then
    raise exception 'Finish two step sign in first' using errcode = '42501';
  end if;
  me := public.rr_my_employee_id();
  if me is null and p_write then
    raise exception 'Your sign in is not linked to an employee in HR > People. Ask HR to link it.' using errcode = '42501';
  end if;
  return me;
end;
$$;
revoke all on function public.rr_ss_guard(boolean) from public, anon;
grant execute on function public.rr_ss_guard(boolean) to authenticated;

-- Approvals: a manager or admin, two step done, never the AI, never their own
-- request (an admin may when nobody else can approve).
create or replace function public.rr_ss_approver_guard(p_employee uuid)
returns void
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  others int;
begin
  if not public.rr_is_manager_or_admin() then
    raise exception 'Only managers or admins can decide this' using errcode = '42501';
  end if;
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    if public.rr_mcp_key_id() is not null then
      raise exception 'The AI connector cannot approve' using errcode = '42501';
    end if;
  end if;
  if not public.rr_aal2_ok() then
    raise exception 'Finish two step sign in first' using errcode = '42501';
  end if;
  if p_employee is not null and p_employee = public.rr_my_employee_id() then
    select count(*) into others from public.app_users u
      where u.tenant_id = public.rr_my_tenant_id() and u.active and u.role in ('admin', 'manager')
        and u.id is distinct from public.rr_current_user_id();
    if not public.rr_is_admin() or others > 0 then
      raise exception 'You cannot approve your own request. Ask another manager.' using errcode = '42501';
    end if;
  end if;
end;
$$;
revoke all on function public.rr_ss_approver_guard(uuid) from public, anon;
grant execute on function public.rr_ss_approver_guard(uuid) to authenticated;

------------------------------------------------------------
-- 1. Profile fields
------------------------------------------------------------
alter table public.hr_employees add column if not exists holiday_region text not null default 'AE';
alter table public.hr_employees add column if not exists birthday date;
alter table public.hr_employees add column if not exists birthday_private boolean not null default true;
do $$
begin
  alter table public.hr_employees drop constraint if exists hr_employees_holiday_region_len;
  alter table public.hr_employees add constraint hr_employees_holiday_region_len
    check (length(holiday_region) between 1 and 40);
end $$;
comment on column public.hr_employees.holiday_region is 'Public holiday calendar the employee follows (AE, IN, PH, UK, ...).';
comment on column public.hr_employees.birthday_private is 'True hides the birthday from the company directory.';

------------------------------------------------------------
-- 2. Leave: types, defaults, allowances, self read
------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'hr_leave_requests_leave_type_check'
                 and pg_get_constraintdef(oid) like '%lieu%') then
    alter table public.hr_leave_requests drop constraint if exists hr_leave_requests_leave_type_check;
    alter table public.hr_leave_requests add constraint hr_leave_requests_leave_type_check
      check (leave_type in ('annual', 'sick', 'unpaid', 'other', 'lieu'));
  end if;
end $$;

create table if not exists public.hr_leave_type_defaults (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  leave_type text not null check (leave_type in ('annual', 'sick', 'unpaid', 'other')),
  days_per_year numeric(6, 2) not null default 0 check (days_per_year >= 0 and days_per_year <= 366),
  updated_at timestamptz not null default now(),
  unique (tenant_id, leave_type)
);
-- UAE Labour Law starting points (Decree-Law 33/2021): 30 days annual, 90 days sick.
insert into public.hr_leave_type_defaults (tenant_id, leave_type, days_per_year)
select t.id, v.leave_type, v.days
from public.tenants t
cross join (values ('annual', 30::numeric), ('sick', 90::numeric), ('unpaid', 0::numeric), ('other', 0::numeric)) as v(leave_type, days)
on conflict (tenant_id, leave_type) do nothing;

create table if not exists public.hr_leave_allowances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  employee_id uuid not null references public.hr_employees (id) on delete cascade,
  leave_year int not null check (leave_year between 2000 and 2100),
  leave_type text not null check (leave_type in ('annual', 'sick', 'unpaid', 'other')),
  allocated_days numeric(6, 2) not null default 0 check (allocated_days >= 0 and allocated_days <= 366),
  note text not null default '',
  updated_by uuid references public.app_users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (employee_id, leave_year, leave_type)
);
create index if not exists hr_leave_allowances_tenant_idx on public.hr_leave_allowances (tenant_id, leave_year);

do $$
declare
  t text;
begin
  foreach t in array array['hr_leave_type_defaults', 'hr_leave_allowances'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format('create policy "Tenant isolation" on public.%I as restrictive for all to authenticated '
                   'using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
    execute format('drop policy if exists "Managers manage" on public.%I', t);
    execute format('create policy "Managers manage" on public.%I for all to authenticated '
                   'using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin())', t);
    execute format('drop policy if exists "Two step sign in" on public.%I', t);
    execute format('create policy "Two step sign in" on public.%I as restrictive for all to authenticated '
                   'using ((select public.rr_aal2_ok())) with check ((select public.rr_aal2_ok()))', t);
  end loop;
end $$;

-- Stamp the company from the employee, so other companies never get the default.
create or replace function public.rr_hr_leave_allowance_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select e.tenant_id into new.tenant_id from public.hr_employees e where e.id = new.employee_id;
  new.updated_by := public.rr_current_user_id();
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists rr_hr_leave_allowance_stamp on public.hr_leave_allowances;
create trigger rr_hr_leave_allowance_stamp before insert or update on public.hr_leave_allowances
  for each row execute function public.rr_hr_leave_allowance_stamp();

-- Employees read their own leave requests (writes stay with the functions and managers).
drop policy if exists "Employees read own leave" on public.hr_leave_requests;
create policy "Employees read own leave" on public.hr_leave_requests
  for select to authenticated
  using (employee_id = public.rr_my_employee_id());

------------------------------------------------------------
-- 3. Overtime requests
------------------------------------------------------------
create table if not exists public.hr_overtime_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  employee_id uuid not null references public.hr_employees (id) on delete cascade,
  work_date date not null,
  hours numeric(5, 2) not null check (hours > 0 and hours <= 16),
  compensation text not null default 'pay' check (compensation in ('pay', 'leave')),
  reason text not null default '' check (length(reason) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'canceled')),
  -- Approved Pay: UAE overtime is the basic hourly wage plus at least 25%.
  rate_multiplier numeric(4, 2) not null default 1.25 check (rate_multiplier between 1 and 3),
  amount numeric(14, 2) not null default 0 check (amount >= 0),
  currency text not null default 'AED',
  -- Approved Leave: days added to the lieu balance (8 hours = 1 day).
  lieu_days numeric(6, 2) not null default 0 check (lieu_days >= 0),
  decision_note text not null default '',
  requested_by uuid references public.app_users (id) on delete set null,
  decided_by uuid references public.app_users (id) on delete set null,
  decided_at timestamptz,
  payroll_run_id uuid references public.payroll_runs (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hr_overtime_requests_employee_idx on public.hr_overtime_requests (employee_id, work_date desc);
create index if not exists hr_overtime_requests_tenant_idx on public.hr_overtime_requests (tenant_id, status, work_date);

------------------------------------------------------------
-- 4. Document renewals (employee uploads, HR approves)
------------------------------------------------------------
create table if not exists public.hr_document_renewals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  employee_id uuid not null references public.hr_employees (id) on delete cascade,
  document_id uuid references public.hr_employee_documents (id) on delete set null,
  doc_type text not null default 'other' check (doc_type in (
    'emirates_id', 'passport', 'visa', 'labour_card', 'driving_licence',
    'health_insurance', 'certificate', 'employment_contract', 'other'
  )),
  new_expires_on date,
  file_path text not null check (file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/'),
  file_name text not null default '',
  note text not null default '' check (length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'canceled')),
  decision_note text not null default '',
  decided_by uuid references public.app_users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hr_document_renewals_tenant_idx on public.hr_document_renewals (tenant_id, status, created_at desc);
create index if not exists hr_document_renewals_employee_idx on public.hr_document_renewals (employee_id);

------------------------------------------------------------
-- 5. Policies library + acknowledgements
------------------------------------------------------------
create table if not exists public.company_policies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9-]{1,29}$'),
  title text not null check (length(btrim(title)) between 1 and 200),
  category text not null default 'hr' check (category in ('hr', 'it', 'finance', 'health_safety', 'conduct', 'other')),
  summary text not null default '' check (length(summary) <= 4000),
  body text not null default '' check (length(body) <= 100000),
  file_url text not null default '' check (file_url = '' or file_url ~ '^https://'),
  version int not null default 1 check (version >= 1),
  effective_on date,
  requires_ack boolean not null default true,
  active boolean not null default true,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists company_policies_code_uidx
  on public.company_policies (tenant_id, code) where deleted_at is null;

create table if not exists public.policy_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  policy_id uuid not null references public.company_policies (id) on delete cascade,
  policy_version int not null,
  user_id uuid not null references public.app_users (id) on delete cascade,
  employee_id uuid references public.hr_employees (id) on delete set null,
  acknowledged_at timestamptz not null default now(),
  unique (policy_id, policy_version, user_id)
);
create index if not exists policy_acknowledgements_user_idx on public.policy_acknowledgements (user_id);

-- Bump the version when the wording changes, so everyone acknowledges again.
create or replace function public.rr_company_policy_stamp()
returns trigger
language plpgsql
set search_path = public, auth
as $$
begin
  if tg_op = 'UPDATE' then
    if new.body is distinct from old.body or new.file_url is distinct from old.file_url
       or new.summary is distinct from old.summary then
      new.version := old.version + 1;
    end if;
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.tenant_id := coalesce(public.rr_my_tenant_id(), new.tenant_id);
    new.created_by := coalesce(public.rr_current_email(), '');
  end if;
  new.code := upper(btrim(new.code));
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists rr_company_policy_stamp on public.company_policies;
create trigger rr_company_policy_stamp before insert or update on public.company_policies
  for each row execute function public.rr_company_policy_stamp();

------------------------------------------------------------
-- 6. RLS for the new tables
------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['hr_overtime_requests', 'hr_document_renewals', 'company_policies', 'policy_acknowledgements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format('create policy "Tenant isolation" on public.%I as restrictive for all to authenticated '
                   'using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
  end loop;
end $$;

-- Overtime and renewals: the employee reads their own; managers read all. Writes only through functions.
grant select on public.hr_overtime_requests, public.hr_document_renewals to authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['hr_overtime_requests', 'hr_document_renewals'] loop
    execute format('drop policy if exists "Employees read own" on public.%I', t);
    execute format('create policy "Employees read own" on public.%I for select to authenticated '
                   'using (employee_id = public.rr_my_employee_id())', t);
    execute format('drop policy if exists "Managers read" on public.%I', t);
    execute format('create policy "Managers read" on public.%I for select to authenticated '
                   'using (public.rr_is_manager_or_admin() and (select public.rr_aal2_ok()))', t);
    if to_regprocedure('public.rr_mcp_key_id()') is not null then
      execute format('drop policy if exists "AI never reads" on public.%I', t);
      execute format('create policy "AI never reads" on public.%I as restrictive for all to authenticated '
                     'using (public.rr_mcp_key_id() is null)', t);
    end if;
  end loop;
end $$;

-- Policies: every member reads live ones; managers and admins write.
grant select, insert, update, delete on public.company_policies to authenticated;
drop policy if exists "Members read live policies" on public.company_policies;
create policy "Members read live policies" on public.company_policies for select to authenticated
  using (public.rr_is_member() and (deleted_at is null or public.rr_is_manager_or_admin()));
drop policy if exists "Managers write policies" on public.company_policies;
create policy "Managers write policies" on public.company_policies for all to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI reads only" on public.company_policies;
    create policy "AI reads only" on public.company_policies as restrictive for all to authenticated
      using (true) with check (public.rr_mcp_key_id() is null);
  end if;
end $$;

-- Acknowledgements: your own, or all for managers. Added through rr_policy_acknowledge only.
grant select on public.policy_acknowledgements to authenticated;
drop policy if exists "Own or managers read" on public.policy_acknowledgements;
create policy "Own or managers read" on public.policy_acknowledgements for select to authenticated
  using (user_id = public.rr_current_user_id() or public.rr_is_manager_or_admin());

------------------------------------------------------------
-- 7. Storage: hr-self-service (renewal scans)
--    Path: <tenant id>/<employee id>/<file>. Employees add to their own folder;
--    they and managers read it. Nobody overwrites or deletes from the app.
------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Supabase Storage here: skipping the hr-self-service bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('hr-self-service', 'hr-self-service', false, 10485760,
          array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
  on conflict (id) do update set public = false, file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

  drop policy if exists "HR self-service: add own" on storage.objects;
  create policy "HR self-service: add own" on storage.objects for insert to authenticated
    with check (
      bucket_id = 'hr-self-service'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and split_part(name, '/', 2) = coalesce(public.rr_my_employee_id()::text, '-')
    );
  drop policy if exists "HR self-service: read own or HR" on storage.objects;
  create policy "HR self-service: read own or HR" on storage.objects for select to authenticated
    using (
      bucket_id = 'hr-self-service'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and (split_part(name, '/', 2) = coalesce(public.rr_my_employee_id()::text, '-')
           or public.rr_is_manager_or_admin())
    );
end $$;

------------------------------------------------------------
-- 8. Leave decisions: ownership and self-approval checks
------------------------------------------------------------
create or replace function public.rr_hr_leave_decide(
  p_id uuid,
  p_decision text,
  p_note text default ''
)
returns public.hr_leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.hr_leave_requests;
  next_status text;
begin
  if p_decision not in ('approve', 'reject', 'cancel') then
    raise exception 'Invalid leave decision';
  end if;

  select * into r from public.hr_leave_requests where id = p_id for update;
  if not found then
    raise exception 'Leave request not found';
  end if;
  if r.tenant_id is distinct from public.rr_my_tenant_id() then
    raise exception 'Wrong tenant';
  end if;

  if p_decision = 'cancel' then
    perform public.rr_ss_guard(false);
    if not (public.rr_is_manager_or_admin() or r.employee_id = public.rr_my_employee_id()) then
      raise exception 'You can only cancel your own leave' using errcode = '42501';
    end if;
    -- An employee may cancel approved leave that has not started yet.
    if r.status = 'approved' and not public.rr_is_manager_or_admin() and r.starts_on <= current_date then
      raise exception 'Leave that has started can only be changed by HR' using errcode = '22023';
    end if;
    if r.status not in ('pending', 'approved') then
      raise exception 'Only pending or approved leave can be cancelled';
    end if;
  else
    perform public.rr_ss_approver_guard(r.employee_id);
    if r.status <> 'pending' then
      raise exception 'Only pending leave can be decided';
    end if;
  end if;

  next_status := case p_decision
    when 'approve' then 'approved'
    when 'reject' then 'rejected'
    else 'canceled'
  end;

  update public.hr_leave_requests
    set status = next_status,
        decision_note = left(coalesce(p_note, ''), 1000),
        decided_by = public.rr_current_user_id(),
        decided_at = now(),
        updated_at = now()
    where id = p_id
    returning * into r;
  return r;
end;
$$;
revoke all on function public.rr_hr_leave_decide(uuid, text, text) from public, anon;
grant execute on function public.rr_hr_leave_decide(uuid, text, text) to authenticated;

------------------------------------------------------------
-- 9. My Space reads and writes
------------------------------------------------------------

-- My profile: job details and my own settings. No pay, no bank, no ID numbers.
create or replace function public.rr_my_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(false);
  e public.hr_employees;
  mgr text;
begin
  if me is null then
    return null;
  end if;
  select * into e from public.hr_employees where id = me;
  select m.full_name into mgr from public.hr_employees m where m.id = e.reports_to_id and m.deleted_at is null;
  return jsonb_build_object(
    'employee_id', e.id,
    'employee_code', e.employee_code,
    'full_name', e.full_name,
    'email', e.email,
    'job_title', e.job_title,
    'department', e.department,
    'employment_status', e.employment_status,
    'start_date', e.start_date,
    'contract_type', e.contract_type,
    'reports_to_id', e.reports_to_id,
    'reports_to_name', coalesce(mgr, ''),
    'holiday_region', e.holiday_region,
    'birthday', e.birthday,
    'birthday_private', e.birthday_private
  );
end;
$$;

create or replace function public.rr_my_profile_update(
  p_holiday_region text default null,
  p_birthday date default null,
  p_birthday_private boolean default null,
  p_clear_birthday boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(true);
begin
  if p_holiday_region is not null and (length(btrim(p_holiday_region)) not between 1 and 40) then
    raise exception 'Pick a holiday region' using errcode = '22023';
  end if;
  if p_birthday is not null and (p_birthday > current_date or p_birthday < date '1900-01-01') then
    raise exception 'Check the birthday' using errcode = '22023';
  end if;
  update public.hr_employees
     set holiday_region = coalesce(nullif(btrim(p_holiday_region), ''), holiday_region),
         birthday = case when p_clear_birthday then null else coalesce(p_birthday, birthday) end,
         birthday_private = coalesce(p_birthday_private, birthday_private),
         updated_at = now()
   where id = me;
  return public.rr_my_profile();
end;
$$;

-- Leave balances for a year: allocated (employee row, else company default),
-- taken (approved), pending, remaining. Lieu = approved overtime taken as leave.
create or replace function public.rr_leave_balances_for(p_employee uuid, p_year int)
returns table (leave_type text, allocated numeric, taken numeric, pending numeric, remaining numeric)
language sql
stable
security definer
set search_path = public
as $$
  with e as (
    select h.id, h.tenant_id from public.hr_employees h where h.id = p_employee
  ),
  types(leave_type, ord) as (values ('annual', 1), ('sick', 2), ('lieu', 3), ('unpaid', 4), ('other', 5)),
  alloc as (
    select t.leave_type, t.ord,
      case when t.leave_type = 'lieu' then
        coalesce((select sum(o.lieu_days) from public.hr_overtime_requests o
                  where o.employee_id = p_employee and o.status = 'approved' and o.compensation = 'leave'
                    and extract(year from o.work_date) = p_year), 0)
      else coalesce(
        (select a.allocated_days from public.hr_leave_allowances a
          where a.employee_id = p_employee and a.leave_year = p_year and a.leave_type = t.leave_type),
        (select d.days_per_year from public.hr_leave_type_defaults d, e
          where d.tenant_id = e.tenant_id and d.leave_type = t.leave_type), 0)
      end as allocated
    from types t
  ),
  used as (
    select r.leave_type,
      sum(r.days) filter (where r.status = 'approved') as taken,
      sum(r.days) filter (where r.status = 'pending') as pending
    from public.hr_leave_requests r
    where r.employee_id = p_employee and extract(year from r.starts_on) = p_year
    group by r.leave_type
  )
  select a.leave_type, a.allocated, coalesce(u.taken, 0), coalesce(u.pending, 0),
         a.allocated - coalesce(u.taken, 0)
  from alloc a left join used u on u.leave_type = a.leave_type
  where exists (select 1 from e)
  order by a.ord
$$;
revoke all on function public.rr_leave_balances_for(uuid, int) from public, anon, authenticated;

create or replace function public.rr_my_leave_balances(p_year int default null)
returns table (leave_type text, allocated numeric, taken numeric, pending numeric, remaining numeric)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(false);
begin
  if me is null then
    return;
  end if;
  return query select * from public.rr_leave_balances_for(me, coalesce(p_year, extract(year from current_date)::int));
end;
$$;

-- HR view of anyone's balances (managers and admins).
create or replace function public.rr_hr_leave_balances(p_employee uuid, p_year int default null)
returns table (leave_type text, allocated numeric, taken numeric, pending numeric, remaining numeric)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_is_manager_or_admin() or not public.rr_aal2_ok() then
    raise exception 'Only managers or admins' using errcode = '42501';
  end if;
  if not exists (select 1 from public.hr_employees where id = p_employee and tenant_id = public.rr_my_tenant_id()) then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  return query select * from public.rr_leave_balances_for(p_employee, coalesce(p_year, extract(year from current_date)::int));
end;
$$;

create or replace function public.rr_my_leave_request(
  p_leave_type text,
  p_starts_on date,
  p_ends_on date,
  p_days numeric,
  p_reason text default ''
)
returns public.hr_leave_requests
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(true);
  r public.hr_leave_requests;
  bal numeric;
begin
  if p_leave_type not in ('annual', 'sick', 'unpaid', 'other', 'lieu') then
    raise exception 'Pick a leave type' using errcode = '22023';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'Check the dates' using errcode = '22023';
  end if;
  if p_days is null or p_days <= 0 or p_days > (p_ends_on - p_starts_on + 1) then
    raise exception 'Days must be above zero and fit the dates' using errcode = '22023';
  end if;
  if p_starts_on < current_date - 60 then
    raise exception 'Ask HR to record leave from more than 60 days ago' using errcode = '22023';
  end if;
  if exists (select 1 from public.hr_leave_requests x
             where x.employee_id = me and x.status in ('pending', 'approved')
               and x.starts_on <= p_ends_on and x.ends_on >= p_starts_on) then
    raise exception 'You already have leave on some of these days' using errcode = '23505';
  end if;
  if p_leave_type = 'lieu' then
    select b.remaining into bal from public.rr_leave_balances_for(me, extract(year from p_starts_on)::int) b
      where b.leave_type = 'lieu';
    if coalesce(bal, 0) < p_days then
      raise exception 'Not enough leave in lieu (% days left)', coalesce(bal, 0) using errcode = '22023';
    end if;
  end if;
  insert into public.hr_leave_requests (tenant_id, employee_id, leave_type, starts_on, ends_on, days, status, reason, requested_by)
  values (public.rr_my_tenant_id(), me, p_leave_type, p_starts_on, p_ends_on, round(p_days, 2), 'pending',
          left(btrim(coalesce(p_reason, '')), 1000), public.rr_current_user_id())
  returning * into r;
  return r;
end;
$$;

-- Who's away between two dates: names and dates only. The leave type (sick
-- leave is private) is shown to managers and admins only.
create or replace function public.rr_team_away(p_from date, p_to date)
returns table (employee_id uuid, full_name text, department text, starts_on date, ends_on date, leave_type text, status text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  hr boolean := public.rr_is_manager_or_admin();
begin
  perform public.rr_ss_guard(false);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Pick a date range of up to 400 days' using errcode = '22023';
  end if;
  return query
    select e.id, e.full_name, e.department, r.starts_on, r.ends_on,
           case when hr or e.id = public.rr_my_employee_id() then r.leave_type else 'away' end,
           r.status
    from public.hr_leave_requests r
    join public.hr_employees e on e.id = r.employee_id
    where r.tenant_id = public.rr_my_tenant_id() and e.deleted_at is null
      and r.status = 'approved' and r.starts_on <= p_to and r.ends_on >= p_from
    order by r.starts_on, e.full_name;
end;
$$;

-- Company directory and org chart: names, roles, team, manager, who is away
-- today, birthday (day and month) only when the person shares it.
create or replace function public.rr_company_directory()
returns table (employee_id uuid, full_name text, job_title text, department text, email text,
               reports_to_id uuid, away_today boolean, away_until date, birthday_day_month text, is_me boolean)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(false);
begin
  return query
    select e.id, e.full_name, e.job_title, e.department, e.email, e.reports_to_id,
      exists (select 1 from public.hr_leave_requests r where r.employee_id = e.id and r.status = 'approved'
              and current_date between r.starts_on and r.ends_on),
      (select max(r.ends_on) from public.hr_leave_requests r where r.employee_id = e.id and r.status = 'approved'
              and current_date between r.starts_on and r.ends_on),
      case when e.birthday is not null and not e.birthday_private then to_char(e.birthday, 'DD Mon') else '' end,
      e.id = me
    from public.hr_employees e
    where e.tenant_id = public.rr_my_tenant_id() and e.deleted_at is null and e.employment_status <> 'exited'
    order by e.department, e.full_name;
end;
$$;

-- My documents: type, title, dates, the last 4 characters of the number only.
create or replace function public.rr_my_documents()
returns table (id uuid, doc_type text, title text, number_hint text, issued_on date, expires_on date,
               days_left int, renewal_status text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(false);
begin
  if me is null then
    return;
  end if;
  return query
    select d.id, d.doc_type, d.title,
      case when length(d.doc_number) > 4 then repeat('*', 4) || right(d.doc_number, 4) else '' end,
      d.issued_on, d.expires_on,
      case when d.expires_on is null then null else (d.expires_on - current_date)::int end,
      coalesce((select rn.status from public.hr_document_renewals rn where rn.document_id = d.id
                order by rn.created_at desc limit 1), '')
    from public.hr_employee_documents d
    where d.employee_id = me
    order by d.expires_on nulls last, d.doc_type;
end;
$$;

create or replace function public.rr_my_document_renewal(
  p_document_id uuid,
  p_doc_type text,
  p_new_expires_on date,
  p_file_path text,
  p_file_name text,
  p_note text default ''
)
returns public.hr_document_renewals
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(true);
  tenant uuid := public.rr_my_tenant_id();
  dt text := coalesce(nullif(p_doc_type, ''), 'other');
  r public.hr_document_renewals;
begin
  if p_document_id is not null then
    select d.doc_type into dt from public.hr_employee_documents d where d.id = p_document_id and d.employee_id = me;
    if not found then
      raise exception 'That document is not in your file' using errcode = '42501';
    end if;
  end if;
  if p_file_path is null or split_part(p_file_path, '/', 1) <> tenant::text or split_part(p_file_path, '/', 2) <> me::text then
    raise exception 'Upload the scan to your own folder first' using errcode = '22023';
  end if;
  if p_new_expires_on is not null and p_new_expires_on < current_date then
    raise exception 'The new expiry date has already passed' using errcode = '22023';
  end if;
  insert into public.hr_document_renewals (tenant_id, employee_id, document_id, doc_type, new_expires_on, file_path, file_name, note)
  values (tenant, me, p_document_id, dt, p_new_expires_on, p_file_path, left(coalesce(p_file_name, ''), 200),
          left(btrim(coalesce(p_note, '')), 1000))
  returning * into r;
  return r;
end;
$$;

-- HR decides a renewal. Approve with a document: the expiry date moves to the new one.
create or replace function public.rr_hr_renewal_decide(p_id uuid, p_decision text, p_note text default '')
returns public.hr_document_renewals
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  r public.hr_document_renewals;
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  select * into r from public.hr_document_renewals where id = p_id and tenant_id = public.rr_my_tenant_id() for update;
  if not found then
    raise exception 'Renewal not found' using errcode = 'P0002';
  end if;
  perform public.rr_ss_approver_guard(r.employee_id);
  if r.status <> 'pending' then
    raise exception 'Only pending renewals can be decided' using errcode = '22023';
  end if;
  if p_decision = 'approve' and r.document_id is not null and r.new_expires_on is not null then
    update public.hr_employee_documents
       set expires_on = r.new_expires_on, updated_at = now()
     where id = r.document_id and employee_id = r.employee_id
       and (issued_on is null or issued_on <= r.new_expires_on);
  end if;
  update public.hr_document_renewals
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         decision_note = left(coalesce(p_note, ''), 1000),
         decided_by = public.rr_current_user_id(), decided_at = now(), updated_at = now()
   where id = p_id
  returning * into r;
  return r;
end;
$$;

-- My payslips: finalised runs only (approved or paid). My own line, nothing else.
create or replace function public.rr_my_payslips()
returns table (run_id uuid, period_yyyy_mm text, run_status text, currency text,
               basic numeric, allowances numeric, deductions numeric, net numeric,
               overtime_hours numeric, overtime_amount numeric,
               employee_code text, full_name text, job_title text, department text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(false);
begin
  if me is null then
    return;
  end if;
  return query
    with l as (
      select pl.*, case when pl.pay_enc is not null then public.rr_fle_decrypt(pl.pay_enc)::jsonb end as pay
      from public.payroll_lines pl where pl.employee_id = me
    )
    select r.id, r.period_yyyy_mm, r.status, coalesce(nullif(r.currency, ''), 'AED'),
      coalesce((l.pay->>'basic')::numeric, l.basic_aed),
      coalesce((l.pay->>'allowances')::numeric, l.allowances_aed),
      coalesce((l.pay->>'deductions')::numeric, l.deductions_aed),
      coalesce((l.pay->>'net')::numeric, l.net_aed),
      coalesce((select sum(o.hours) from public.hr_overtime_requests o where o.employee_id = me and o.status = 'approved'
                and o.compensation = 'pay' and to_char(o.work_date, 'YYYY-MM') = r.period_yyyy_mm), 0),
      coalesce((select sum(o.amount) from public.hr_overtime_requests o where o.employee_id = me and o.status = 'approved'
                and o.compensation = 'pay' and to_char(o.work_date, 'YYYY-MM') = r.period_yyyy_mm), 0),
      e.employee_code, e.full_name, e.job_title, e.department
    from l
    join public.payroll_runs r on r.id = l.run_id
    join public.hr_employees e on e.id = l.employee_id
    where r.tenant_id = public.rr_my_tenant_id() and r.status in ('approved', 'paid')
    order by r.period_yyyy_mm desc;
end;
$$;

-- Overtime: ask, cancel, decide.
create or replace function public.rr_my_overtime_request(p_work_date date, p_hours numeric, p_compensation text, p_reason text default '')
returns public.hr_overtime_requests
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(true);
  r public.hr_overtime_requests;
begin
  if p_compensation not in ('pay', 'leave') then
    raise exception 'Pick Pay or Leave in lieu' using errcode = '22023';
  end if;
  if p_work_date is null or p_work_date > current_date + 31 or p_work_date < current_date - 62 then
    raise exception 'The date must be within the last two months' using errcode = '22023';
  end if;
  if p_hours is null or p_hours <= 0 or p_hours > 16 then
    raise exception 'Hours must be between 0 and 16' using errcode = '22023';
  end if;
  insert into public.hr_overtime_requests (tenant_id, employee_id, work_date, hours, compensation, reason, requested_by)
  values (public.rr_my_tenant_id(), me, p_work_date, round(p_hours, 2), p_compensation,
          left(btrim(coalesce(p_reason, '')), 1000), public.rr_current_user_id())
  returning * into r;
  return r;
end;
$$;

create or replace function public.rr_hr_overtime_decide(p_id uuid, p_decision text, p_note text default '', p_rate_multiplier numeric default null)
returns public.hr_overtime_requests
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  r public.hr_overtime_requests;
  e public.hr_employees;
  basic numeric;
  mult numeric;
  amt numeric := 0;
  days numeric := 0;
begin
  if p_decision not in ('approve', 'reject', 'cancel') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  select * into r from public.hr_overtime_requests where id = p_id and tenant_id = public.rr_my_tenant_id() for update;
  if not found then
    raise exception 'Overtime request not found' using errcode = 'P0002';
  end if;
  if p_decision = 'cancel' then
    perform public.rr_ss_guard(false);
    if r.employee_id is distinct from public.rr_my_employee_id() and not public.rr_is_manager_or_admin() then
      raise exception 'You can only cancel your own request' using errcode = '42501';
    end if;
    if r.status <> 'pending' then
      raise exception 'Only pending requests can be cancelled' using errcode = '22023';
    end if;
    update public.hr_overtime_requests set status = 'canceled', decided_at = now(), updated_at = now()
     where id = p_id returning * into r;
    return r;
  end if;

  perform public.rr_ss_approver_guard(r.employee_id);
  if r.status <> 'pending' then
    raise exception 'Only pending requests can be decided' using errcode = '22023';
  end if;
  if p_decision = 'approve' then
    mult := coalesce(p_rate_multiplier, r.rate_multiplier, 1.25);
    if mult < 1 or mult > 3 then
      raise exception 'Rate must be between 1 and 3 times the hourly wage' using errcode = '22023';
    end if;
    if r.compensation = 'pay' then
      select * into e from public.hr_employees where id = r.employee_id;
      basic := coalesce(public.rr_payroll_salary_of(e), 0);
      -- Hourly basic wage = monthly basic / 30 days / 8 hours.
      amt := public.rr_money_round(basic / 30 / 8 * mult * r.hours, 'AED');
    else
      days := round(r.hours / 8, 2);
    end if;
  end if;
  update public.hr_overtime_requests
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         rate_multiplier = coalesce(mult, rate_multiplier),
         amount = amt, lieu_days = days,
         decision_note = left(coalesce(p_note, ''), 1000),
         decided_by = public.rr_current_user_id(), decided_at = now(), updated_at = now()
   where id = p_id
  returning * into r;
  return r;
end;
$$;

-- Payroll: Calculate adds approved Pay overtime for the run's month to allowances.
-- Same as the A1 version (20261320120000) plus the overtime line.
create or replace function public.rr_payroll_generate_lines(p_run uuid)
returns int
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  r public.payroll_runs := public.rr_payroll_run_for_write(p_run);
  e public.hr_employees;
  cur text := coalesce(nullif(r.currency, ''), 'AED');
  basic numeric;
  allowances numeric;
  overtime numeric;
  net numeric;
  n int := 0;
begin
  for e in
    select * from public.hr_employees h
    where h.tenant_id = r.tenant_id and h.employment_status = 'active' and h.deleted_at is null
    order by h.full_name
  loop
    basic := public.rr_money_round(coalesce(public.rr_payroll_salary_of(e), 0), cur);
    select coalesce(sum(o.amount), 0) into overtime from public.hr_overtime_requests o
      where o.employee_id = e.id and o.status = 'approved' and o.compensation = 'pay'
        and to_char(o.work_date, 'YYYY-MM') = r.period_yyyy_mm;
    allowances := public.rr_money_round(coalesce(e.allowances_aed, 0) + overtime, cur);
    net := public.rr_payroll_net(basic, allowances, 0, cur);
    insert into public.payroll_lines as pl
      (tenant_id, run_id, employee_id, basic_aed, allowances_aed, deductions_aed, net_aed, gratuity_accrual_aed, wps_ready)
    values (
      r.tenant_id, r.id, e.id, basic, allowances, 0, net,
      public.rr_payroll_gratuity_draft(basic, e.start_date, current_date, cur),
      public.rr_payroll_iban_present(e) and coalesce(e.labour_card_no, '') <> '' and coalesce(e.bank_routing_code, '') <> '' and net > 0)
    on conflict (run_id, employee_id) do update
      set basic_aed = excluded.basic_aed,
          allowances_aed = excluded.allowances_aed,
          deductions_aed = excluded.deductions_aed,
          net_aed = excluded.net_aed,
          gratuity_accrual_aed = excluded.gratuity_accrual_aed,
          wps_ready = excluded.wps_ready;
    update public.hr_overtime_requests o set payroll_run_id = r.id
      where o.employee_id = e.id and o.status = 'approved' and o.compensation = 'pay'
        and to_char(o.work_date, 'YYYY-MM') = r.period_yyyy_mm;
    n := n + 1;
  end loop;
  update public.payroll_runs set updated_at = now() where id = r.id;
  return n;
end;
$$;
revoke all on function public.rr_payroll_generate_lines(uuid) from public, anon;
grant execute on function public.rr_payroll_generate_lines(uuid) to authenticated;

-- Policies: acknowledge the current version.
create or replace function public.rr_policy_acknowledge(p_policy_id uuid)
returns public.policy_acknowledgements
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_ss_guard(false);
  p public.company_policies;
  a public.policy_acknowledgements;
begin
  select * into p from public.company_policies
    where id = p_policy_id and tenant_id = public.rr_my_tenant_id() and deleted_at is null and active;
  if not found then
    raise exception 'Policy not found' using errcode = 'P0002';
  end if;
  insert into public.policy_acknowledgements (tenant_id, policy_id, policy_version, user_id, employee_id)
  values (p.tenant_id, p.id, p.version, public.rr_current_user_id(), me)
  on conflict (policy_id, policy_version, user_id) do update set acknowledged_at = policy_acknowledgements.acknowledged_at
  returning * into a;
  return a;
end;
$$;

------------------------------------------------------------
-- 10. Grants
------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.rr_my_profile()',
    'public.rr_my_profile_update(text, date, boolean, boolean)',
    'public.rr_my_leave_balances(int)',
    'public.rr_hr_leave_balances(uuid, int)',
    'public.rr_my_leave_request(text, date, date, numeric, text)',
    'public.rr_team_away(date, date)',
    'public.rr_company_directory()',
    'public.rr_my_documents()',
    'public.rr_my_document_renewal(uuid, text, date, text, text, text)',
    'public.rr_hr_renewal_decide(uuid, text, text)',
    'public.rr_my_payslips()',
    'public.rr_my_overtime_request(date, numeric, text, text)',
    'public.rr_hr_overtime_decide(uuid, text, text, numeric)',
    'public.rr_policy_acknowledge(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

comment on table public.hr_overtime_requests is 'Phase 3A: overtime requests (Pay feeds payroll Calculate, Leave adds to leave in lieu).';
comment on table public.hr_document_renewals is 'Phase 3A: renewal scans employees upload from My Space for HR approval.';
comment on table public.company_policies is 'Phase 3A: coded company policies (HR-001 ...) with versions.';
comment on table public.policy_acknowledgements is 'Phase 3A: who read and acknowledged which policy version, when.';

notify pgrst, 'reload schema';

-- Older blanket migrations (20260926090000_security_rls and friends) give every
-- public table "Staff full access" and "Viewers read" when they are re-run.
-- These tables hold one person's own records, so drop those broad policies
-- again here; re-run this file after re-running any of the older ones.
do $$
declare t text;
begin
  foreach t in array array['hr_leave_type_defaults','hr_leave_allowances','hr_overtime_requests','hr_document_renewals','company_policies','policy_acknowledgements'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
  end loop;
end $$;
