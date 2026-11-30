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

# Days worked and end of service

Each card on **HR > People** shows days worked and the end of service
gratuity "if leaving today" (or at the recorded last working day).
**End of service** opens the working: pick a last working day, the reason for
leaving and the contract type to see a what-if, then **Record leaving date**
saves the date and reason and marks the person exited.

## Country

Settings > Company > **Registered country**. Blank or `AE` uses the UAE rules
below (Alfred confirmed 2026-11-29: UAE mainland or an ordinary free zone).
Any other country shows no figure until its rules are added. DIFC and ADGM
have their own employment laws and are not covered.

## UAE rule (Federal Decree-Law 33 of 2021, Article 51)

* No gratuity with less than one year of service.
* 21 days' basic wage for each of the first five years, 30 days for each year
  after; part years pro rata (service days / 365).
* Days of unpaid absence do not count: approved unpaid leave (HR > Leave) and
  days marked absent (HR > Attendance), each date once.
* Capped at two years' basic wage (24 x monthly basic).
* Last basic wage only; allowances are not included.
* Resignation and termination pay the same under the 2021 law; the reason and
  contract type are recorded and drive the notes below.

## Assumptions shown for HR or legal to confirm

* Daily wage = basic / 30 (MOHRE calculator). Basic x 12 / 365 gives about
  1.4% less.
* Dismissal without notice (Article 44) does not remove gratuity under the
  2021 law; confirm before paying or withholding.
* Unlimited contracts had to be converted to fixed term; check service runs
  from the original start date.
* Not included: unused leave, notice pay, last salary, ticket, deductions.

Rules and tests: `app/src/lib/endOfService.ts`, `endOfService.test.ts`.

## Setup (after merge)

Run `supabase-sql/hr-end-of-service.sql` (migration
`20261351090000_hr_end_of_service.sql`). No deploy needed. Until it is run the
figures still show, but the reason and contract type are not saved.
