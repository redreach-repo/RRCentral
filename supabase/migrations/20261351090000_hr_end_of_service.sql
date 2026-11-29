-- End of service (Alfred 2026-11-29): what HR needs on the employee to work
-- out days worked and the end of service gratuity.
--
-- * hr_employees.contract_type  'limited' (fixed term, every contract under
--                               the UAE 2021 law) or 'unlimited' (an old
--                               contract not yet converted). Default limited.
-- * hr_employees.exit_reason    why they left: resignation, termination,
--                               end_of_contract, gross_misconduct (Article 44),
--                               retirement, death_or_disability; '' while employed.
-- The last working day is the existing hr_employees.end_date.
--
-- Access is unchanged: hr_employees is managers and admins only
-- (20261321090000_hr_payroll_manager_only.sql). The gratuity itself is worked
-- out in the app (app/src/lib/endOfService.ts) from the start date, last
-- working day, basic salary, approved unpaid leave and absent days.
--
-- Changes to existing data: none (new columns get their defaults). Safe to re-run.
-- Run after the HR SQL (20261217120000 + 20261321090000).
--
-- To reverse:
--   alter table public.hr_employees drop column if exists contract_type;
--   alter table public.hr_employees drop column if exists exit_reason;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.hr_employees') is null then
    raise exception 'Run the HR SQL (20261217120000_feature_slices_m6_m12) first.';
  end if;
end $$;

alter table public.hr_employees add column if not exists contract_type text not null default 'limited';
alter table public.hr_employees add column if not exists exit_reason text not null default '';

alter table public.hr_employees drop constraint if exists hr_employees_contract_type_check;
alter table public.hr_employees add constraint hr_employees_contract_type_check
  check (contract_type in ('limited', 'unlimited'));
alter table public.hr_employees drop constraint if exists hr_employees_exit_reason_check;
alter table public.hr_employees add constraint hr_employees_exit_reason_check
  check (exit_reason in ('', 'resignation', 'termination', 'end_of_contract', 'gross_misconduct', 'retirement', 'death_or_disability'));

comment on column public.hr_employees.contract_type is
  'limited (fixed term) or unlimited (old contract not yet converted). Used for end of service notes.';
comment on column public.hr_employees.exit_reason is
  'Why the employee left (blank while employed). Used for the end of service calculation.';

notify pgrst, 'reload schema';
