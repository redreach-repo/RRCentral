# Sales see only their own clients (Sales lockdown, PRs 1 to 3)

Migration: `supabase/migrations/20261332090000_sales_own_clients.sql`
Test: `supabase/tests/modules/sales_own_clients_test.sql`
App list of switches: `app/src/lib/userPermissions.ts`

## The rule

A user with the **Sales** role reaches only their own clients and none of the
company's money. Admin, manager, staff and viewer are unchanged.

| What | A Sales user reaches |
| --- | --- |
| Accounts (Clients and contacts) | Accounts they own (`owner_user_id`) |
| Leads (My Day, `crm`) | Leads whose owner is their name or email, and unassigned leads they added |
| Clients list (`clients`) | Clients linked to their account, named like their account or lead, or added by them |
| Quotations | Quotes they made, quotes for their clients, and anyone's revision of those |
| Invoices | Invoices they made, for their clients, or made from their quote (same reference) |
| Delivery notes, document lines | Of their own quotes, invoices and Client POs |
| Client POs, PO drawdowns, uniforms | Of their clients, quotes or invoices |
| Projects (`delivery_projects`) | Projects they are added to (`delivery_project_members`) or on an account they own, read only |
| Income | Rows of their own invoices (the invoice screen keeps income in step) |
| Payments (`payment_log`, `customer_payments`) | Of their own invoices, read only |
| Expenses, vendors, supplier side, purchase orders, project costs, chasing, refunds, contract invoices, stock moves, goals, usage | Nothing |

Contracts, sales deals, CTRM deals and tickets follow `rr_can_read_account` /
`rr_can_write_account`, which now apply the same own-accounts rule to Sales.

They can still: add leads (owned by them or unassigned), add clients, make
quotes, invoices, delivery notes and Client POs for their clients, get
company-wide reference numbers. They cannot reassign or delete (unchanged).

## Per-person switches (`user_permissions`)

| Key | Opens |
| --- | --- |
| `clients.view_all` | Read every client, lead and account. No editing of others' records |
| `finance.company` | Lifts the lock: the Sales access from before this migration |
| `quotes.margin` | Not used by the screens yet (cost moves to its own table later) |
| `export.csv` | CSV download buttons |
| `ai.connector` | For the screens (PR 3): allow an AI connector key |

Only admins switch them. `granted_by` comes from the session. Every change is in
the audit log. The AI connector can never write them.

## How it is built

Restrictive RLS policies named `Sales lock (read|add|change|remove)` on each
table, ANDed with the existing ones. They only bite when
`rr_sales_locked()` is true (role `sales` and no `finance.company`). The
"which records are theirs" lists come from security-definer helpers
(`rr_sales_client_keys()`, `rr_sales_quote_ids()`, `rr_sales_doc_refs()` ...),
wrapped in `(select ...)` so each runs once per query.

## Screens (PR 2)

- Switches: Settings, Users, edit a Sales user, "Per-person switches". Saved at once.
  The app reads them at sign-in (`AuthContext`: `permissions`, `salesLocked`, `hasPermission`).
- Sidebar and search: items marked `money: true` in `modules/nav.ts` are hidden
  for locked Sales. Typing such an address shows "You do not have access to this page"
  (`pathAllowed`, applied only when the Sales lock is on).
- Home: the This month money section, receivables card and income note are hidden.
  Contract billing and recurring deduction syncs do not run for locked Sales.
- CSV: every download goes through `downloadCsv`, which checks `lib/exportPolicy.ts`.
  Sales need `export.csv`.
- Projects: locked Sales get "My projects" (projects they are on, read only, no
  budget, cost, WIP or billing). Managers and admins add and remove people on a
  project from the Projects page (`ProjectMembersPanel`).

## Safeguards (PR 3)

Migration: `supabase/migrations/20261333090000_sales_safeguards.sql`
(project file `supabase-sql/sales-safeguards.sql`).
Test: `supabase/tests/modules/sales_safeguards_test.sql`

- **CSV export log and cap**: every download calls `rr_log_export()` first
  (`lib/exportPolicy.ts`, `lib/securityLogStore.ts`). It is logged in
  `export_log`, refused ones too. Sales need `export.csv` and have a daily cap:
  app setting `salesExportDailyCap` (default 10). Managers and admins read the log.
  If the function is not on the database yet, only the local switch decides.
- **Sign in history**: the app calls `rr_record_sign_in()` once per tab, after
  two step where the role needs it. `sign_in_log` keeps a year. Admins read it.
- **Leaver button**: Settings, Users, edit a user (admins). `rr_offboard_user()`
  switches them off, hands their accounts (`owner_user_id`) and leads (`crm.owner`,
  by name or email) to the chosen person, removes their switches and project
  places, revokes their AI connector keys and ends their sign in sessions.
- **Two step sign in** is now required for Sales too (`TWO_STEP_ROLES`).

## Clients an admin opens to a Sales user

Migration: `supabase/migrations/20261342090000_sales_client_access.sql`
(project file `supabase-sql/sales-client-access.sql`).
Test: `supabase/tests/modules/sales_client_access_test.sql`

Settings, Users, edit a Sales user (admins): "Existing clients this Sales user
may work on". Each row in `sales_client_access` (user, client record) makes that
client count as theirs: the helpers `rr_sales_account_ids`,
`rr_sales_client_keys`, `rr_sales_client_ids` and `rr_sales_crm_ids` include it,
so its quotes, invoices, delivery notes, lines, Client POs, uniforms, payments,
contracts, deals and tickets open up, and they can make new documents for it.
The account record and its leads stay read only for them. A grant on a client
that is later merged follows the survivor. Switching the person off removes
their grants. Admins write; managers and the person read; audited; the AI
connector never writes it.

## Not done yet

- Supplier cost and margin on their own quotes and lines are still visible to
  them (moving cost to its own table is a later PR).
- Viewer still reads everything, including money.
- Per-person daily digest: waits for the digest setup (DIGEST_CRON_SECRET).
