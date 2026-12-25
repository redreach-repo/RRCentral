-- HighMast Phase 3C: weekly timesheets, hourly cost rates, cost rollups.
--
-- Timesheets sit on the existing time_entries table (hours per account, per
-- day). New:
--   time_entries.deal_kind / deal_id   optional link to a company, AI CRM or CTRM deal
--                                      (prospecting time), time_entries.project_id
--   timesheets                         one row per person per week (Monday):
--                                      draft -> submitted -> approved, or rejected (editable again)
--   rr_time_entries_week_lock          hours of a submitted or approved week cannot be
--                                      added, changed or removed (managers and admins can)
--   hr_employees.hourly_cost_rate_enc  encrypted like salary (field-level encryption when
--                                      its key is set up; until then the plain column
--                                      hourly_cost_rate, as salary does). Managers and admins only.
--   rr_prospecting_cost_per_deal       staff time x cost rate + approved and paid claims
--                                      linked to the deal, by Open / Won / Lost
--   rr_client_delivery_margin          invoiced revenue (less VAT on the invoice lines,
--                                      credit notes negative) minus delivery cost (time on
--                                      the client's account not linked to a deal x cost
--                                      rate, plus project cost lines, which include paid claims)
--
-- Needs: 20261364090000_expense_claims. Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop trigger if exists rr_time_entries_week_lock on public.time_entries;
--   drop table if exists public.timesheets;
--   alter table public.time_entries drop column if exists deal_kind, drop column if exists deal_id, drop column if exists project_id;
--   alter table public.hr_employees drop column if exists hourly_cost_rate, drop column if exists hourly_cost_rate_enc;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.expense_claims') is null then
    raise exception 'Run 20261364090000_expense_claims.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Time entry links
------------------------------------------------------------
alter table public.time_entries add column if not exists deal_kind text;
alter table public.time_entries add column if not exists deal_id uuid;
alter table public.time_entries add column if not exists project_id uuid references public.delivery_projects (id) on delete set null;
do $$
begin
  alter table public.time_entries drop constraint if exists time_entries_deal_link;
  alter table public.time_entries add constraint time_entries_deal_link check (
    (deal_kind is null and deal_id is null)
    or (deal_kind in ('company', 'ai_crm', 'ctrm_next') and deal_id is not null)
  );
end $$;
create index if not exists time_entries_deal_idx on public.time_entries (deal_kind, deal_id) where deal_id is not null;
create index if not exists time_entries_user_date_idx on public.time_entries (user_id, date);
comment on column public.time_entries.deal_id is 'Prospecting time: the deal this time was spent on (deal_kind says which pipeline).';

------------------------------------------------------------
-- 2. Timesheets
------------------------------------------------------------
create table if not exists public.timesheets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  user_id uuid not null references public.app_users (id) on delete cascade,
  employee_id uuid references public.hr_employees (id) on delete set null,
  week_start date not null check (extract(isodow from week_start) = 1),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  total_hours numeric(6, 2) not null default 0,
  submitted_at timestamptz,
  decided_by uuid references public.app_users (id) on delete set null,
  decided_at timestamptz,
  decision_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id, week_start)
);
create index if not exists timesheets_tenant_idx on public.timesheets (tenant_id, status, week_start desc);

alter table public.timesheets enable row level security;
revoke all on public.timesheets from anon, authenticated;
grant select on public.timesheets to authenticated;
drop policy if exists "Tenant isolation" on public.timesheets;
create policy "Tenant isolation" on public.timesheets as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Own or managers read" on public.timesheets;
create policy "Own or managers read" on public.timesheets for select to authenticated
  using (user_id = public.rr_current_user_id() or public.rr_is_manager_or_admin());
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never reads" on public.timesheets;
    create policy "AI never reads" on public.timesheets as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
  end if;
end $$;

-- Hours of a submitted or approved week are locked for the person.
create or replace function public.rr_time_entries_week_lock()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  r record;
begin
  if auth.uid() is null or public.rr_is_manager_or_admin() then
    return coalesce(new, old);
  end if;
  for r in
    select x.user_id, x.date from (
      select old.user_id, old.date where tg_op in ('UPDATE', 'DELETE')
      union all
      select new.user_id, new.date where tg_op in ('INSERT', 'UPDATE')
    ) x
  loop
    if exists (select 1 from public.timesheets t
               where t.user_id = r.user_id and t.week_start = date_trunc('week', r.date)::date
                 and t.status in ('submitted', 'approved')) then
      raise exception 'That week''s timesheet is submitted. Ask your manager to send it back first.' using errcode = '42501';
    end if;
  end loop;
  if tg_op <> 'DELETE' and new.deal_id is not null then
    if (new.deal_kind = 'company' and not exists (select 1 from public.crm x where x.id = new.deal_id))
       or (new.deal_kind = 'ai_crm' and not exists (select 1 from public.sales_deals x where x.id = new.deal_id))
       or (new.deal_kind = 'ctrm_next' and not exists (select 1 from public.ctrm_deals x where x.id = new.deal_id)) then
      raise exception 'Deal not found' using errcode = '22023';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists rr_time_entries_week_lock on public.time_entries;
create trigger rr_time_entries_week_lock before insert or update or delete on public.time_entries
  for each row execute function public.rr_time_entries_week_lock();

create or replace function public.rr_timesheet_submit(p_week_start date)
returns public.timesheets
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := public.rr_current_user_id();
  wk date := date_trunc('week', p_week_start)::date;
  hours numeric;
  t public.timesheets;
begin
  perform public.rr_ss_guard(false);
  if me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if wk > current_date then
    raise exception 'You can submit a week once it has started' using errcode = '22023';
  end if;
  select coalesce(sum(e.hours), 0) into hours from public.time_entries e
    where e.user_id = me and e.date between wk and wk + 6;
  if hours <= 0 then
    raise exception 'Log some hours before you submit the week' using errcode = '22023';
  end if;
  insert into public.timesheets (tenant_id, user_id, employee_id, week_start, status, total_hours, submitted_at)
  values (public.rr_my_tenant_id(), me, public.rr_my_employee_id(), wk, 'submitted', hours, now())
  on conflict (tenant_id, user_id, week_start) do update
    set status = 'submitted', total_hours = excluded.total_hours, submitted_at = now(),
        decided_by = null, decided_at = null, updated_at = now()
    where timesheets.status in ('draft', 'rejected')
  returning * into t;
  if t.id is null then
    raise exception 'This week is already submitted or approved' using errcode = '22023';
  end if;
  return t;
end;
$$;

-- Take a submitted week back (before it is approved).
create or replace function public.rr_timesheet_withdraw(p_week_start date)
returns public.timesheets
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  t public.timesheets;
begin
  perform public.rr_ss_guard(false);
  update public.timesheets set status = 'draft', submitted_at = null, updated_at = now()
   where user_id = public.rr_current_user_id() and week_start = date_trunc('week', p_week_start)::date and status = 'submitted'
  returning * into t;
  if t.id is null then
    raise exception 'Only a submitted week can be taken back' using errcode = '22023';
  end if;
  return t;
end;
$$;

create or replace function public.rr_timesheet_decide(p_id uuid, p_decision text, p_note text default '')
returns public.timesheets
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  t public.timesheets;
  others int;
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  select * into t from public.timesheets where id = p_id and tenant_id = public.rr_my_tenant_id() for update;
  if not found then
    raise exception 'Timesheet not found' using errcode = 'P0002';
  end if;
  perform public.rr_ss_approver_guard(t.employee_id);
  if t.user_id = public.rr_current_user_id() then
    select count(*) into others from public.app_users u
      where u.tenant_id = t.tenant_id and u.active and u.role in ('admin', 'manager') and u.id <> t.user_id;
    if not public.rr_is_admin() or others > 0 then
      raise exception 'You cannot approve your own timesheet. Ask another manager.' using errcode = '42501';
    end if;
  end if;
  if t.status <> 'submitted' then
    raise exception 'Only submitted timesheets can be decided' using errcode = '22023';
  end if;
  if p_decision = 'reject' and btrim(coalesce(p_note, '')) = '' then
    raise exception 'Say what needs fixing' using errcode = '22023';
  end if;
  update public.timesheets
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         decided_by = public.rr_current_user_id(), decided_at = now(),
         decision_note = left(coalesce(p_note, ''), 1000), updated_at = now()
   where id = p_id
  returning * into t;
  return t;
end;
$$;

------------------------------------------------------------
-- 3. Hourly cost rate (managers and admins only, encrypted like salary)
------------------------------------------------------------
alter table public.hr_employees add column if not exists hourly_cost_rate numeric(12, 2);
alter table public.hr_employees add column if not exists hourly_cost_rate_enc text;
comment on column public.hr_employees.hourly_cost_rate is 'Plain cost per hour (AED) only until field-level encryption is set up; then null and hourly_cost_rate_enc holds it.';

-- Internal: the decrypted rate.
create or replace function public.rr_hr_cost_rate_of(p_employee uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  e public.hr_employees;
begin
  select * into e from public.hr_employees where id = p_employee;
  if not found then
    return null;
  end if;
  if e.hourly_cost_rate_enc is not null then
    return public.rr_fle_decrypt(e.hourly_cost_rate_enc)::numeric;
  end if;
  return e.hourly_cost_rate;
end;
$$;
revoke all on function public.rr_hr_cost_rate_of(uuid) from public, anon, authenticated;

-- Internal: the employee for an app user (link, else email), same company.
create or replace function public.rr_employee_for_user(p_user uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select e.id from public.hr_employees e
  join public.app_users u on u.id = p_user
  where e.tenant_id = u.tenant_id and e.deleted_at is null
    and (e.app_user_id = u.id or (e.app_user_id is null and e.email <> '' and lower(e.email) = lower(u.email)))
  order by (e.app_user_id is not null) desc, e.created_at
  limit 1
$$;
revoke all on function public.rr_employee_for_user(uuid) from public, anon, authenticated;

create or replace function public.rr_cost_guard()
returns void
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_sensitive_field_allowed('hr.basic_salary') then
    raise exception 'Only managers or admins (two step done) see cost rates and costs' using errcode = '42501';
  end if;
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    if public.rr_mcp_key_id() is not null then
      raise exception 'The AI connector cannot read cost rates' using errcode = '42501';
    end if;
  end if;
end;
$$;
revoke all on function public.rr_cost_guard() from public, anon, authenticated;

create or replace function public.rr_hr_cost_rate_set(p_employee uuid, p_rate numeric)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  v numeric := round(p_rate, 2);
begin
  perform public.rr_cost_guard();
  if not exists (select 1 from public.hr_employees where id = p_employee and tenant_id = tenant) then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  if p_rate is not null and (v < 0 or v > 100000) then
    raise exception 'Enter a cost per hour between 0 and 100,000' using errcode = '22023';
  end if;
  if v is not null and public.rr_fle_ready() then
    update public.hr_employees set hourly_cost_rate_enc = public.rr_fle_encrypt(v::text), hourly_cost_rate = null, updated_at = now()
     where id = p_employee;
  else
    update public.hr_employees set hourly_cost_rate = v, hourly_cost_rate_enc = null, updated_at = now()
     where id = p_employee;
  end if;
  insert into public.fle_access_log (tenant_id, field_key, row_id, actor_email, actor_user_id, outcome, reason)
  values (tenant, 'hr.hourly_cost_rate', p_employee::text, coalesce(public.rr_current_email(), ''), public.rr_current_user_id(), 'written', '');
end;
$$;

create or replace function public.rr_hr_cost_rates()
returns table (employee_id uuid, full_name text, department text, app_user_id uuid, hourly_cost_rate numeric, encrypted boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
begin
  perform public.rr_cost_guard();
  insert into public.fle_access_log (tenant_id, field_key, row_id, actor_email, actor_user_id, outcome, reason)
  values (tenant, 'hr.hourly_cost_rate', 'all', coalesce(public.rr_current_email(), ''), public.rr_current_user_id(), 'revealed', '');
  return query
    select e.id, e.full_name, e.department, e.app_user_id, public.rr_hr_cost_rate_of(e.id), e.hourly_cost_rate_enc is not null
    from public.hr_employees e
    where e.tenant_id = tenant and e.deleted_at is null and e.employment_status <> 'exited'
    order by e.full_name;
end;
$$;

------------------------------------------------------------
-- 4. Cost rollups (managers and admins)
------------------------------------------------------------
create or replace function public.rr_deal_outcome(p_kind text, p_stage text)
returns text
language sql
immutable
as $$
  select case
    when p_kind in ('ai_crm', 'ctrm_next') and p_stage = 'signed' then 'won'
    when p_kind in ('ai_crm', 'ctrm_next') and p_stage = 'lost' then 'lost'
    when p_kind = 'company' and lower(p_stage) in ('won', 'closed won', 'signed') then 'won'
    when p_kind = 'company' and lower(p_stage) in ('lost', 'closed lost') then 'lost'
    else 'open'
  end
$$;
grant execute on function public.rr_deal_outcome(text, text) to authenticated;

create or replace function public.rr_prospecting_cost_per_deal(p_from date default null, p_to date default null)
returns table (deal_kind text, deal_id uuid, deal_name text, stage text, outcome text,
               hours numeric, hours_without_rate numeric, time_cost numeric, expense_cost numeric, total_cost numeric)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  d_from date := coalesce(p_from, date '1900-01-01');
  d_to date := coalesce(p_to, date '2999-12-31');
begin
  perform public.rr_cost_guard();
  return query
    with t as (
      select te.deal_kind, te.deal_id, sum(te.hours) as hours,
        sum(te.hours) filter (where public.rr_hr_cost_rate_of(public.rr_employee_for_user(te.user_id)) is null) as no_rate,
        sum(te.hours * coalesce(public.rr_hr_cost_rate_of(public.rr_employee_for_user(te.user_id)), 0)) as cost
      from public.time_entries te
      where te.tenant_id = tenant and te.deal_id is not null and te.date between d_from and d_to
      group by te.deal_kind, te.deal_id
    ),
    x as (
      select c.deal_kind, c.deal_id, sum(c.amount_aed - c.vat_aed) as cost
      from public.expense_claims c
      where c.tenant_id = tenant and c.deal_id is not null and c.status in ('approved', 'paid') and c.deleted_at is null
        and c.claim_date between d_from and d_to
      group by c.deal_kind, c.deal_id
    ),
    k as (
      select coalesce(t.deal_kind, x.deal_kind) as deal_kind, coalesce(t.deal_id, x.deal_id) as deal_id,
             coalesce(t.hours, 0) as hours, coalesce(t.no_rate, 0) as no_rate,
             coalesce(t.cost, 0) as tcost, coalesce(x.cost, 0) as xcost
      from t full join x on x.deal_kind = t.deal_kind and x.deal_id = t.deal_id
    ),
    named as (
      select k.*,
        case k.deal_kind
          when 'company' then (select c.company_name from public.crm c where c.id = k.deal_id and c.tenant_id = tenant)
          when 'ai_crm' then (select a.name from public.sales_deals s join public.accounts a on a.id = s.account_id where s.id = k.deal_id and s.tenant_id = tenant)
          when 'ctrm_next' then (select a.name from public.ctrm_deals s join public.accounts a on a.id = s.account_id where s.id = k.deal_id and s.tenant_id = tenant)
        end as nm,
        case k.deal_kind
          when 'company' then (select c.pipeline_stage from public.crm c where c.id = k.deal_id and c.tenant_id = tenant)
          when 'ai_crm' then (select s.stage from public.sales_deals s where s.id = k.deal_id and s.tenant_id = tenant)
          when 'ctrm_next' then (select s.stage from public.ctrm_deals s where s.id = k.deal_id and s.tenant_id = tenant)
        end as st
      from k
    )
    select n.deal_kind, n.deal_id, coalesce(n.nm, ''), coalesce(n.st, ''), public.rr_deal_outcome(n.deal_kind, coalesce(n.st, '')),
           n.hours, n.no_rate, public.rr_money_round(n.tcost, 'AED'), public.rr_money_round(n.xcost, 'AED'),
           public.rr_money_round(n.tcost + n.xcost, 'AED')
    from named n
    where n.nm is not null
    order by n.tcost + n.xcost desc;
end;
$$;

create or replace function public.rr_client_delivery_margin(p_from date default null, p_to date default null)
returns table (client_id uuid, client_name text, revenue numeric, time_hours numeric, time_cost numeric,
               project_cost numeric, delivery_cost numeric, margin numeric, margin_percent numeric)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  d_from date := coalesce(p_from, date '1900-01-01');
  d_to date := coalesce(p_to, date '2999-12-31');
begin
  perform public.rr_cost_guard();
  return query
    with inv as (
      select i.client_id,
        sum((case when i.document_kind = 'credit_note' then -1 else 1 end) * (i.amount - coalesce((
          select sum(li.vat_amount) from public.line_items li
          where li.doc_type = 'Invoice' and li.reference = i.reference_number and li.tenant_id = i.tenant_id), 0))) as rev
      from public.invoices i
      where i.tenant_id = tenant and i.client_id is not null and i.deleted_at is null
        and coalesce(i.date, i.created_at::date) between d_from and d_to
        and lower(i.status) not in ('draft', 'void', 'cancelled', 'canceled')
      group by i.client_id
    ),
    acct as (
      select c.id as client_id, c.account_id from public.clients c
      where c.tenant_id = tenant and c.account_id is not null and c.deleted_at is null
    ),
    tm as (
      select a.client_id, sum(te.hours) as hours,
        sum(te.hours * coalesce(public.rr_hr_cost_rate_of(public.rr_employee_for_user(te.user_id)), 0)) as cost
      from acct a join public.time_entries te on te.account_id = a.account_id
      where te.deal_id is null and te.date between d_from and d_to
      group by a.client_id
    ),
    pc as (
      select a.client_id, sum(l.amount_aed) as cost
      from acct a
      join public.delivery_projects p on p.account_id = a.account_id and p.tenant_id = tenant
      join public.project_cost_lines l on l.project_id = p.id
      where l.cost_date between d_from and d_to
      group by a.client_id
    ),
    ids as (
      select inv.client_id from inv union select tm.client_id from tm union select pc.client_id from pc
    )
    select ids.client_id, coalesce(c.company_name, ''),
      public.rr_money_round(coalesce(inv.rev, 0), 'AED'),
      coalesce(tm.hours, 0),
      public.rr_money_round(coalesce(tm.cost, 0), 'AED'),
      public.rr_money_round(coalesce(pc.cost, 0), 'AED'),
      public.rr_money_round(coalesce(tm.cost, 0) + coalesce(pc.cost, 0), 'AED'),
      public.rr_money_round(coalesce(inv.rev, 0) - coalesce(tm.cost, 0) - coalesce(pc.cost, 0), 'AED'),
      case when coalesce(inv.rev, 0) > 0
        then round((coalesce(inv.rev, 0) - coalesce(tm.cost, 0) - coalesce(pc.cost, 0)) * 100 / inv.rev, 1) end
    from ids
    join public.clients c on c.id = ids.client_id and c.tenant_id = tenant
    left join inv on inv.client_id = ids.client_id
    left join tm on tm.client_id = ids.client_id
    left join pc on pc.client_id = ids.client_id
    order by coalesce(inv.rev, 0) desc;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.rr_timesheet_submit(date)',
    'public.rr_timesheet_withdraw(date)',
    'public.rr_timesheet_decide(uuid, text, text)',
    'public.rr_hr_cost_rate_set(uuid, numeric)',
    'public.rr_hr_cost_rates()',
    'public.rr_prospecting_cost_per_deal(date, date)',
    'public.rr_client_delivery_margin(date, date)'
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
  foreach t in array array['timesheets'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
  end loop;
end $$;
