-- HR people list, HR CSV export and payroll lines read through the database
-- (Phase 1A, docs/REMAINING.md A1 items 4 and 5).
--
-- Why: fle.enforce.hr blanks the plain salary and IBAN columns, and a later
-- fle.enforce.payroll would blank the plain payroll amounts. The People page,
-- its CSV export and the payroll page read those plain columns today. These
-- functions read the encrypted copies instead, so enforcement can be turned on.
--
--   rr_hr_people_masked()            masked salary and IBAN for every employee in
--                                    the company (manager or admin). Nothing logged:
--                                    masks only.
--   rr_hr_people_pay(p_reason)       plain basic salary and IBAN for every employee
--                                    (manager or admin), for "Show pay" and the CSV
--                                    export. Rate limited with the reveal limit and
--                                    one fle_access_log entry per call (field
--                                    hr.people_pay, row "all").
--   rr_payroll_lines_read(p_run)     one payroll run's lines with amounts taken from
--                                    pay_enc when present, plus the employee's code,
--                                    name, IBAN, labour card and routing code for the
--                                    WPS file (manager or admin). One fle_access_log
--                                    entry per call (field payroll.run).
--
-- Payroll blanking is NOT turned on here. See docs/modules/field-level-encryption.md
-- ("Payroll amounts") for the steps once the payroll page uses rr_payroll_lines_read
-- everywhere on live.
--
-- Run AFTER 20261320120000 and 20261320130000 (A1). The app falls back to its
-- old reads while these functions are missing, so the order on live is safe.
-- Changes to existing data: none. Safe to re-run.
--
-- To reverse:
--   drop function if exists public.rr_hr_people_masked();
--   drop function if exists public.rr_hr_people_pay(text);
--   drop function if exists public.rr_payroll_lines_read(uuid);

begin;

do $$
begin
  if to_regprocedure('public.rr_fle_reveal(text, uuid, text)') is null then
    raise exception 'Run 20261320130000_a1_field_encryption_reveal.sql first';
  end if;
end;
$$;

create or replace function public.rr_hr_people_masked()
returns table (employee_id uuid, basic_salary text, iban text, has_salary boolean, has_iban boolean, encrypted boolean)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_is_manager_or_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
    select e.id,
      case when e.basic_salary_enc is not null or e.basic_salary_aed is not null then '•••' else '' end,
      case when e.iban_enc is not null then public.rr_fle_mask(public.rr_fle_decrypt(e.iban_enc), 'iban')
           else coalesce(public.rr_fle_mask(nullif(e.iban, ''), 'iban'), '') end,
      e.basic_salary_enc is not null or e.basic_salary_aed is not null,
      e.iban_enc is not null or coalesce(e.iban, '') <> '',
      e.basic_salary_enc is not null or e.iban_enc is not null
    from public.hr_employees e
    where e.tenant_id = public.rr_my_tenant_id();
end;
$$;
revoke all on function public.rr_hr_people_masked() from public, anon;
grant execute on function public.rr_hr_people_masked() to authenticated;

create or replace function public.rr_hr_people_pay(p_reason text default '')
returns table (employee_id uuid, basic_salary_aed numeric, iban text, outcome text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  lim int := coalesce(nullif((select s.value from public.app_settings s where s.key = 'fle.reveal_limit_per_10min'), '')::int, 20);
  result text;
begin
  if not public.rr_is_member() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if not public.rr_fle_can_read('hr.basic_salary') then
    result := 'denied';
  elsif not public.rr_rate_limit_hit('fle.reveal:' || coalesce(public.rr_current_user_id()::text, 'anon'), greatest(lim, 1), 600) then
    result := 'rate_limited';
  else
    result := 'revealed';
  end if;

  insert into public.fle_access_log (tenant_id, field_key, row_id, actor_email, actor_user_id, outcome, reason)
  values (tenant, 'hr.people_pay', 'all', coalesce(public.rr_current_email(), ''), public.rr_current_user_id(),
          result, left(coalesce(p_reason, ''), 200));

  if result <> 'revealed' then
    return query select null::uuid, null::numeric, null::text, result;
    return;
  end if;

  return query
    select e.id,
      coalesce(public.rr_fle_decrypt(e.basic_salary_enc)::numeric, e.basic_salary_aed),
      coalesce(public.rr_fle_decrypt(e.iban_enc), nullif(e.iban, ''), ''),
      result
    from public.hr_employees e
    where e.tenant_id = tenant;
end;
$$;
revoke all on function public.rr_hr_people_pay(text) from public, anon;
grant execute on function public.rr_hr_people_pay(text) to authenticated;

create or replace function public.rr_payroll_lines_read(p_run uuid)
returns table (
  id uuid, run_id uuid, employee_id uuid,
  basic_aed numeric, allowances_aed numeric, deductions_aed numeric, net_aed numeric, gratuity_accrual_aed numeric,
  wps_ready boolean, created_at timestamptz,
  employee_code text, full_name text, iban text, labour_card_no text, bank_routing_code text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
begin
  if not public.rr_fle_can_read('payroll.line') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.payroll_runs r where r.id = p_run and r.tenant_id = tenant) then
    raise exception 'Payroll run not found' using errcode = 'P0002';
  end if;

  insert into public.fle_access_log (tenant_id, field_key, row_id, actor_email, actor_user_id, outcome, reason)
  values (tenant, 'payroll.run', p_run::text, coalesce(public.rr_current_email(), ''), public.rr_current_user_id(),
          'revealed', '');

  return query
    with l as (
      select pl.*, case when pl.pay_enc is not null then public.rr_fle_decrypt(pl.pay_enc)::jsonb end as pay
      from public.payroll_lines pl
      where pl.run_id = p_run and pl.tenant_id = tenant
    )
    select l.id, l.run_id, l.employee_id,
      coalesce((l.pay->>'basic')::numeric, l.basic_aed),
      coalesce((l.pay->>'allowances')::numeric, l.allowances_aed),
      coalesce((l.pay->>'deductions')::numeric, l.deductions_aed),
      coalesce((l.pay->>'net')::numeric, l.net_aed),
      coalesce((l.pay->>'gratuity')::numeric, l.gratuity_accrual_aed),
      l.wps_ready, l.created_at,
      e.employee_code, e.full_name,
      coalesce(public.rr_fle_decrypt(e.iban_enc), nullif(e.iban, ''), ''),
      e.labour_card_no, e.bank_routing_code
    from l
    join public.hr_employees e on e.id = l.employee_id
    order by l.created_at, e.full_name;
end;
$$;
revoke all on function public.rr_payroll_lines_read(uuid) from public, anon;
grant execute on function public.rr_payroll_lines_read(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
