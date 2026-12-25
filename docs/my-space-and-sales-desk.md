# My Space, expense claims, timesheets and Sales Desk (HighMast Phase 3)

Phase 3 adds employee self-service, expense claims, weekly timesheets with
cost roll-ups, and a daily Sales Desk. Every screen stays hidden or shows a
"waiting for its database update" note until its SQL is on the database, so
the app works against the live database before the migrations run.

## Migrations (run in this order, after the Phase 1 and Phase 2 SQL)

| File | What it adds |
|---|---|
| `20261363090000_my_space_self_service.sql` | `rr_my_*` self-service functions, leave allowances and balances, leave in lieu, overtime requests (feeds payroll), document renewals, company policies and acknowledgements, storage bucket `hr-self-service`, safer `rr_hr_leave_decide` |
| `20261364090000_expense_claims.sql` | `expense_claims`, storage bucket `expense-receipts`, account 2200 Employee claims payable, approve / reject / mark paid with ledger posting |
| `20261365090000_timesheets_cost_rollups.sql` | `timesheets` (weekly submit and approve), deal and project links on `time_entries`, encrypted hourly cost rates, prospecting cost per deal, client delivery margin |

No Edge Function is needed for the screens. The AI connector tool
`sales_desk_summary` needs `highmast-mcp` redeployed.

## Who sees what

* **My Space** (`/my-space`, everyone). Reads go through `SECURITY DEFINER`
  functions that only return the signed in person's own employee record
  (matched by `hr_employees.app_user_id`, else by email). Document numbers are
  masked to the last four characters. The directory shows name, job title,
  department, work email, manager, whether someone is away today, and a
  birthday only when the person has switched birthday privacy off. Nobody
  sees another person's salary, bank details or ID numbers here.
* **Team calendar and Who's away card**: approved leave only. Managers see the
  leave type; everyone else sees "Away".
* **Payslips**: only from payroll runs that are approved or paid. Built as a
  PDF in the browser; the PDF library loads only when someone opens payslips.
* **Team requests** (`/hr/requests`, managers and admins). All decisions run in
  database functions that need two step sign in and stop a person deciding
  their own request (an admin may, only when there is no other manager or admin).
* **Cost rates**: encrypted with the field encryption key when it is set up,
  readable only with the `hr.basic_salary` sensitive field permission, and
  every view and change is written to `fle_access_log`.
* **The AI connector** cannot read any of the new HR tables, cannot approve
  leave, overtime, claims or timesheets, and has no write tool for them.

## Leave

* Allowances per employee, year and type. Without one, the company default in
  `hr_leave_type_defaults` applies (seeded: annual 30, sick 90, unpaid 0, other 0).
* Balance = allocated minus taken (approved), with pending shown separately.
* Leave in lieu = approved overtime taken as leave (hours / 8 days) minus lieu
  leave taken.
* Request, then manager approval. The employee can cancel a pending request, or
  an approved one before it starts.

## Overtime

* Employee asks for pay or leave in lieu.
* Pay: basic salary / 30 / 8 x rate (default 1.25) x hours, rounded with the
  database money rounding. It is added to that month's payroll allowances when
  the run's lines are generated and is linked to the run.

## Expense claims

1. Employee adds a claim with a receipt (photo or PDF, up to 10 MB), amount,
   VAT, currency (and rate to AED), date, category and what it is charged to:
   overhead, a deal (company pipeline, AI CRM or CTRM Next) or a project.
2. Manager approves or rejects (a reason is required to reject).
   Approval posts Dr 6000 expense (net) and VAT, Cr 2200 Employee claims payable.
3. Manager or admin marks it paid with a reference and optional proof. That
   posts Dr 2200, Cr 1100 Bank, adds an "Employee claim" row to Expenses and,
   for project claims, a project cost line. With maker-checker on, the person
   who approved cannot also mark it paid.
   If the chart of accounts is missing an account, the claim still moves on and
   `ledger_note` says what was skipped.

AI reading of receipts is not switched on: claims are entered by hand.

## Timesheets and margins

* Week grid (Monday to Sunday) over `time_entries`. Submitting locks the week;
  the employee can withdraw until a manager decides. Managers cannot approve
  their own week.
* Prospecting cost per deal = hours on the deal x the person's cost rate, plus
  approved or paid claims on the deal (net of VAT), grouped as open, won or lost.
* Client delivery margin = invoiced revenue before VAT (credit notes negative,
  drafts and void invoices left out) minus delivery time at cost rates and
  project cost lines.

## Sales Desk

`/sales-desk` (Sales and up) shows today's outreach against the daily cap from
outreach settings, the funnel for all three pipelines, follow-ups due, stale
deals (open, no activity for over 90 days), the Day 4 and Day 10 outreach
follow-up queues, quotes and invoices to chase, and for managers the
prospecting cost by outcome. It is read only: follow-up emails are still
written and approved on Prospect outreach.

## Signatures

The saved signature in My Profile is for countersigning inside HighMast. It
records electronic assent. It is not a UAE qualified or advanced electronic
signature under Decree-Law 46/2021.
