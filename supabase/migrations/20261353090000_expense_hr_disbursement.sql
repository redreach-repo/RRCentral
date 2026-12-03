-- Staff disbursements on expenses linked to HR people.
--
-- Ad-hoc money paid to Jacob, Alfred, Saji (and future staff) is recorded as an
-- expense with category "Staff disbursement" and optional hr_employee_id.
-- The employee must be in HR > People. Removing an HR employee clears the link;
-- the expense row stays.
--
-- Changes to existing data: none. Safe to re-run.
-- Run after HR (20261217120000) and expenses soft-delete.

set client_min_messages = warning;

alter table public.expenses
  add column if not exists hr_employee_id uuid references public.hr_employees (id) on delete set null;

create index if not exists expenses_hr_employee_id_idx
  on public.expenses (hr_employee_id)
  where hr_employee_id is not null;

comment on column public.expenses.hr_employee_id is
  'HR employee paid by a staff disbursement expense. Null for ordinary vendor spend.';
