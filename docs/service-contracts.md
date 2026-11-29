# Service contracts and month-end invoices

Consultancy, marketing and outsourced work agreements with clients, and the
invoices raised against them each month (Alfred, 29 Nov 2026).

## One time setup

1. Run `supabase/migrations/20261343090000_service_contracts.sql` and then
   `20261344090000_service_contract_details.sql` in the
   Supabase SQL editor (project file `supabase-sql/service-contracts.sql`).
   Safe to run again. No Edge Function deploy is needed; the site redeploys
   from main.
2. **Finance > Service contracts** shows the page. Until the SQL is run it says
   "not set up yet", and invoices save exactly as before.

## Day to day

1. **New contract**: pick the client record (legal name, address and TRN come
   from it), then the contract number (e.g. FZC-CA-2026-0001, never reused),
   the date the contract is dated, type (consultancy, marketing, outsourced
   work, other), title, the client's licence / registration number, both
   signatories and signing dates, start date, optional end date, how often it
   is invoiced (month, quarter, year), an optional fixed fee per invoice before
   VAT, currency, VAT (standard or none), division, payment terms and days to
   the due date, the invoice line wording and a link to the signed PDF.
2. **Month end**: the "To invoice for <month>" card lists each active contract
   that bills that month and has no invoice for it yet. Press **Raise invoice**.
3. The invoice form opens with the contract picked and the billing period
   (1 to 30 Nov 2026). Client, division, currency, payment terms and VAT are
   filled in, the description reads "Services under Consultancy Agreement
   FZC-CA-2026-0001 dated 2 November 2026", and one line ("<wording>, November
   2026", fixed fee) is added.
   Check it and save as usual (Save, or Save & assign ref for the RR number).
4. Any invoice can also be linked by hand: on **Invoices > New invoice** type
   the client, then pick one of their active contracts and the billing period.
   If a period starting that day already has an invoice, the form warns;
   saving a second one (extra work) is allowed.

Coming next: nominated personnel per contract (one invoice line per person),
the due date on the PDF, signed PDF upload, locked finalised invoices with
credit notes, and a service history PDF per person.

Nothing is raised or sent automatically.

## Rules

- Quarterly and yearly contracts bill in their start month and every 3rd / 12th
  month after; the period runs to the end of the 3rd / 12th month.
- A cancelled or archived invoice does not count; the contract shows up as
  still to invoice.
- On hold, draft, ended, cancelled and archived contracts are not in the month
  end list. Archive keeps the contract and its invoice links.
- Access is the same as invoices: admin, manager and Sales add and change,
  viewers read, staff see nothing. Sales users locked to their own clients only
  see contracts of their clients (own or granted by an admin). Deleting for
  good is admin / manager only. The AI connector can read, never write.
- Merging duplicate clients moves their contracts to the client kept; undoing
  the merge moves them back.
- The older AI CRM package contracts (accounts, automatic billing) are separate
  and unchanged.
