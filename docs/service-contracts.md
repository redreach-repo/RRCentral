# Service contracts and month-end invoices

Consultancy, marketing and outsourced work agreements with clients, and the
invoices raised against them each month (Alfred, 29 Nov 2026).

## One time setup

1. Run `supabase/migrations/20261343090000_service_contracts.sql` and then
   `20261344090000_service_contract_details.sql` in the
   Supabase SQL editor (project file `supabase-sql/service-contracts.sql`).
   Safe to run again. For nominated personnel, also run
   `20261345090000_contract_personnel.sql` (project file
   `supabase-sql/contract-personnel.sql`). No Edge Function deploy is needed;
   the site redeploys from main.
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
   filled in, and the description reads "Services under Consultancy Agreement
   FZC-CA-2026-0001 dated 2 November 2026". The lines are filled in:
   - one line per nominated person active in the period: "<full legal name>,
     <role>: <wording or "<role> services">, November 2026", at their monthly
     rate. A person who starts or leaves mid-period, or whose terms change
     mid-period, is prorated by calendar days (monthly rate x days worked /
     days in that month), and the line says so, e.g. "(29 of 30 days at AED
     15,000.00 a month)". A rate change mid-month gives two lines.
   - a line for the contract's fixed fee, when it has one (or when nobody is
     nominated).
   Every line stays editable. Changing the billing period refills the lines
   only while they are untouched; once you edit a line, it is left alone.
   The due date (invoice date + the contract's payment days) shows on the form
   and prints under Payment terms on the invoice. Amounts on the form show in
   the contract currency.
   Check it and save as usual (Save, or Save & assign ref for the RR number).
4. Any invoice can also be linked by hand: on **Invoices > New invoice** type
   the client, then pick one of their active contracts and the billing period.
   If a period starting that day already has an invoice, the form warns;
   saving a second one (extra work) is allowed.

## Nominated personnel

Press **People** on a contract to see who is nominated under it.

- **Nominate a person**: full legal name exactly as on the passport,
  nationality, passport number (managers and admins only, kept private, never
  printed), assignment start and end (blank while ongoing), and the first
  terms: job title, full-time or part-time with hours per week, monthly rate,
  currency, date of the written nomination and an optional letter reference.
- **New terms**: a change of title, basis or rate is added as new terms from a
  date. The earlier terms stay on record and end the day before. Saved terms
  are never changed, by anyone. **History** shows every set of terms.
- A manager or admin can remove the latest terms if they were a mistake; the
  ones before become current again. Older terms cannot be removed.
- **Edit** changes the name spelling, nationality, assignment end and notes.
- Access follows the contract: whoever can see the contract sees its people.
  Staff see nothing. The AI connector can read people and terms (invoices
  department) but never passports, and never writes. Passport numbers are
  not copied into the audit log.

### Linked to HR employees

Run `20261348090000_contract_personnel_hr_link.sql` once (project file
`supabase-sql/contract-personnel-hr-link.sql`).

- In **People > Nominate a person** or **Edit**, managers and admins pick the
  **HR employee** this person is. Picking one fills the name (and the job title
  on a new nomination) when those are still blank; the name stays editable,
  because it must match the passport.
- **HR > People** then shows **Client work** on each employee: client, contract
  number, role, monthly rate, dates and Active / Ended. A note at the top
  counts nominated people not linked yet.
- Only managers and admins can set, change or remove the link (HR is closed to
  everyone else). Sales can still nominate and edit people; the database
  refuses a link from them. The employee must be in the same company, and an
  employee is nominated once per contract. Removing an HR employee clears the
  link and keeps the nomination.

### What was invoiced for each employee

Run `20261349090000_line_items_personnel.sql` once (project file
`supabase-sql/line-items-personnel.sql`, also in the owed SQL bundle).

- Each invoice line the form adds for a nominated person carries that person's
  id, and keeps it when the wording is changed. Credit notes copy it from the
  line they credit. Lines saved before this get their id when the SQL runs,
  where exactly one person on the contract matches the name the line starts
  with.
- **HR > People** shows **Invoiced for their work** on each linked employee:
  month, client, invoice or credit note number and amount before VAT, with the
  total (credit notes taken off). Drafts and cancelled invoices are left out.
- The **Service history PDF** matches lines by the person's id, and by name
  only for older lines without one, so a reworded line still counts.

## Signed contract PDF

Press **Upload signed PDF** on a contract (admin, manager, Sales). The PDF is
filed in the client's Google Drive folder (RR Central / Customers / <client>)
as "Contract <number> - <file name>", and its link is saved on the contract
(Signed agreement). **Replace signed PDF** files a new copy and points the
contract at it; the old file stays in Drive. Needs Google Drive connected in
Settings and the `client-po-file` Edge Function deployed (Actions > Deploy
Edge Functions > client-po-file). PDF only, up to 15 MB. A link can still be
pasted by hand in the contract form.

## Payments and payment status

- **Record payment** on an invoice asks for the date the money arrived, the
  amount, the method and the **bank reference** (from the bank statement).
  The payment history shows it. Run `supabase-sql/payment-bank-reference.sql`
  once; until then the reference is kept in the payment notes.
- The invoice list shows **Paid**, **Partly paid**, **Overdue** (sent, not
  fully paid and past its due date) or **Pending**, with a tab for each. The
  due date is the contract's payment days for contract invoices, otherwise
  the payment terms ("Net 30", "30 days"; anything else is due on the invoice
  date, as for overdue chasing).

## Finalised invoices and credit notes

Every invoice with an RR number is final (any division, not only contract
invoices). Run `supabase-sql/invoice-lock-credit-notes.sql` once to switch
this on.

- **Edit** on a finalised invoice opens a short panel instead of the form:
  change the status (Sent, Awarded), open the PDF, or **Issue credit note**.
  It cannot be edited, cancelled or deleted, by anyone, through the app, the
  API or the AI connector. Payments, Mark paid, card links and archiving still
  work. The database gives the save that assigns the RR number 10 minutes to
  finish (lines, SKUs); after that the invoice and its lines are locked.
- **Issue credit note**: tick the invoice lines to credit and change the
  quantity or price for a part credit (e.g. days not worked), give the reason
  and the date. It is saved as a credit note with its own number
  (CN-2026-0001, never reused), a negative amount, the reason and "Credit
  note against Tax Invoice RR-... dated ...". It prints as TAX CREDIT NOTE and
  is final at once. Credits on an invoice can never add up to more than the
  invoice.
- The invoice list shows credit notes as "Credit note for RR-...", and an
  invoice credited in full as Credited. The amount to pay on an invoice is its
  total less payments and credits.
- Direct SQL in the Supabase SQL editor is not blocked, for owner fixes.

## Service history PDF (for IRCC)

On a contract, **People**, then **Service history PDF** next to the person.
It downloads one PDF with:

- the person (full legal name, nationality, assignment dates; never the
  passport number) and the contract (number, type, dated, term, client,
  licence number, address, who signed and when);
- every dated role and rate, earlier ones included;
- every tax invoice and credit note line that bills the person, read from the
  invoices themselves so it matches them exactly: number, date, service
  period, role as invoiced, amount excluding VAT, VAT, total, and the payments
  received on that invoice with their dates and bank references. Drafts and
  cancelled invoices are left out; credit notes show as negative rows;
- the signed contract as an annex, page by page, fetched from Google Drive
  (the PDF uploaded with **Upload signed PDF**). If it cannot be fetched, you
  can pick the signed PDF from your computer or make the history without it.

A line counts for the person when it starts with their full legal name and a
comma, as the invoice form writes it. If you rename a line by hand, keep the
name at the start.

Needs the `client-po-file` function deployed again (it fetches the contract
from Drive): Actions > Deploy Edge Functions > client-po-file. No SQL.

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

## Revenue chain (HighMast Phase 2D, migration 20261361090000)

Quote, agreement, signed PDF, obligations, service contract and invoices are
linked so each can show the whole chain:

| Link | Column |
|------|--------|
| Agreement to quote | `legal_documents.quotation_id` (client filled from the quote) |
| Agreement to client | `legal_documents.client_id` (existing rows: only where one client has that name) |
| Contract to agreement / quote | `service_contracts.legal_document_id` / `quotation_id` |
| Obligation to milestone invoice | `contract_obligations.invoice_id` |
| Recurring invoice to contract | `invoices.service_contract_id` (already there) |

Where to see it:

- **Quotations**: the existing Chain view now also lists the agreement,
  obligations and contract, with a row of badges (Quote, Agreement, Signed PDF,
  Obligations, Contract, Invoiced). Steps that do not apply are left out.
- **Company Contracts tab** (vault): **Chain** on each agreement. If no quote
  is linked yet, pick it there.
- **Service contracts**: **Chain** on each contract. If no agreement is linked
  yet, pick it there.
- **Client page**: new **Agreements and contracts** tab with badges per
  agreement and contract.

Inside the chain, an open obligation can be linked to its milestone invoice.

The database refuses a link to another company's quote, client, agreement,
contract or invoice. Until the SQL runs, the chain shows what it showed before
and the link pickers say the SQL is needed.
