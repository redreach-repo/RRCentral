-- Nominated personnel linked to HR employees (Alfred 2026-11-29).
--
-- A person nominated under a service contract (contract_personnel) can now be
-- linked to the employee record in HR (hr_employees), so HR > People shows
-- which clients and contracts each employee is deployed to.
--
-- * contract_personnel.employee_id   the HR employee; blank = not linked (an
--                                    outside person, or not linked yet).
--
-- Rules:
--   * Only managers and admins can set or change the link (HR is managers and
--     admins only, see 20261321090000). Sales and viewers keep doing what they
--     did: they can add and edit people, but cannot set or change the link.
--   * The employee must be in the same company as the contract.
--   * One employee once per contract (archived nominations do not count).
--   * The AI connector never writes personnel (already in 20261345090000).
--   * Removing an HR employee clears the link; the nomination stays.
--   * Every change is in the audit log (the audit trigger on
--     contract_personnel already covers the new column).
--
-- Changes to existing data: none (every link starts blank). Safe to re-run.
-- Run after 20261345090000_contract_personnel.sql.
--
-- To reverse:
--   drop trigger if exists rr_contract_personnel_stamp_employee on public.contract_personnel;
--   drop function if exists public.rr_contract_personnel_employee_guard();
--   drop index if exists public.contract_personnel_employee_once;
--   alter table public.contract_personnel drop column if exists employee_id;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.contract_personnel') is null then
    raise exception 'Run contract personnel (20261345090000) first.';
  end if;
  if to_regclass('public.hr_employees') is null then
    raise exception 'HR people (hr_employees) is not set up on this database.';
  end if;
end $$;

alter table public.contract_personnel
  add column if not exists employee_id uuid references public.hr_employees (id) on delete set null;

comment on column public.contract_personnel.employee_id is
  'The HR employee this nominated person is. Set by managers and admins only; blank = not linked.';

create index if not exists contract_personnel_employee_idx
  on public.contract_personnel (employee_id) where employee_id is not null;

-- One employee once per contract (archived nominations aside).
create unique index if not exists contract_personnel_employee_once
  on public.contract_personnel (contract_id, employee_id)
  where employee_id is not null and deleted_at is null;

-- Who may set the link, and that it stays inside the company. Security
-- invoker, so current_user is the caller: the app, the API and the AI
-- connector are checked; the owner in the SQL editor is not. Named so it runs
-- after rr_contract_personnel_stamp (which sets tenant_id).
create or replace function public.rr_contract_personnel_employee_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  emp_tenant uuid;
begin
  if new.employee_id is null then
    if tg_op = 'UPDATE' and old.employee_id is not null
       and current_user in ('authenticated', 'anon')
       and not public.rr_is_manager_or_admin() then
      raise exception 'Only a manager or admin can change the HR employee of a nominated person.';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.employee_id is not distinct from old.employee_id then
    return new;
  end if;
  if current_user in ('authenticated', 'anon') and not public.rr_is_manager_or_admin() then
    raise exception 'Only a manager or admin can link a nominated person to an HR employee.';
  end if;
  select e.tenant_id into emp_tenant from public.hr_employees e where e.id = new.employee_id;
  if emp_tenant is null or emp_tenant <> new.tenant_id then
    raise exception 'That HR employee was not found in this company.';
  end if;
  return new;
end $$;

revoke all on function public.rr_contract_personnel_employee_guard() from public;

drop trigger if exists rr_contract_personnel_stamp_employee on public.contract_personnel;
create trigger rr_contract_personnel_stamp_employee before insert or update on public.contract_personnel
  for each row execute function public.rr_contract_personnel_employee_guard();

notify pgrst, 'reload schema';
