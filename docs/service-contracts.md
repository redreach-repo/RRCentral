# Service contracts and month-end invoices

Consultancy, marketing and outsourced work agreements with clients, and the
invoices raised against them each month (Alfred, 29 Nov 2026).

## One time setup

1. Run `supabase/migrations/20261343090000_service_contracts.sql` in the
   Supabase SQL editor (project file `supabase-sql/service-contracts.sql`).
   Safe to run again. No Edge Function deploy is needed; the site redeploys
   from main.
2. **Finance > Service contracts** shows the page. Until the SQL is run it says
   "not set up yet", and invoices save exactly as before.

## Day to day

1. **New contract**: pick the client record, give it a title, type
   (consultancy, marketing, outsourced work, other), start date, optional end
   date, how often it is invoiced (month, quarter, year), the fee per invoice
   before VAT, VAT (standard or none), division, payment terms, the invoice line
   wording and a link to the signed agreement in Google Drive.
2. **Month end**: the "To invoice for <month>" card lists each active contract
   that bills that month and has no invoice for it yet. Press **Raise invoice**.
3. The invoice form opens with the contract picked: client, division, payment
   terms, VAT and one line ("<wording> for November 2026", fee) are filled in.
   Check it and save as usual (Save, or Save & assign ref for the RR number).
4. Any invoice can also be linked by hand: on **Invoices > New invoice** pick
   **Service contract** and the **Service month**. If that month already has an
   invoice, the form warns; saving a second one (extra work) is allowed.

Nothing is raised or sent automatically.

## Rules

- Quarterly and yearly contracts bill in their start month and every 3rd / 12th
  month after; the line reads "November 2026 to January 2027".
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
