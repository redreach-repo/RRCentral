# HR employee file

Everything for an employee in one place, on **HR > People**: Emirates ID,
passport, residence visa, labour card / work permit, driving licence, health
insurance, certificates, employment contract and any other work document.

## Who can see it

Managers and admins only (the same people as HR People and payroll), in their
own company. Sales, staff, viewers and the AI assistant cannot read or change
these rows. Document numbers:

* show masked (`•••• 4567`) in the list; click to show the full number;
* are never printed on invoices or quotes;
* are kept out of the audit log, so they live in one place only;
* are never put in the Google Drive file name or the daily digest.

## Using it

On an employee card, **File (n)** opens the employee file. **Add document**:
type, name (for certificates and other), number, issue and expiry date, and
either upload the file (PDF or photo, up to 15 MB) or paste a Google Drive link.
"Not on file yet" names the usual four (Emirates ID, passport, visa, labour
card) that are missing; click one to add it.

## Google Drive

Uploads go to a **private** folder at the top of the connected Google Drive:
`RR Central HR (private) / <code> <name> / <Type> exp <date> - <file>`.
It is deliberately not inside the shared `RR Central` folder, because that
folder is shared with the whole team. Share the HR folder only with HR.
Filing uses the existing `client-po-file` Edge Function (action `hr-document`),
so it needs Google Drive connected in Settings and that function deployed.

## Expiry

* Green: valid. Amber: 60 days or less. Red: 30 days or less, or expired.
* A list at the top of HR People shows every current document expiring within
  60 days or expired in the last 90 days (employees marked exited or archived
  are left out). A renewed document (a newer one of the same type with a later
  expiry) replaces the old one.
* The daily digest has a section "Employee documents to renew": on the 60, 30
  and 14 day marks, every day in the last week, the day after expiry, then
  weekly for 90 days. Names and dates only.

## Setup (after merge)

1. Run `supabase-sql/hr-employee-documents.sql` in the Supabase SQL editor
   (migration `20261350090000_hr_employee_documents.sql`). Safe to re-run.
2. Actions > Deploy Edge Functions: `client-po-file` and `daily-digest`.
3. Google Drive must be connected in Settings (it already is if client PO
   upload works).
