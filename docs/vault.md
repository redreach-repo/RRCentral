# Vault and renewals (HighMast Phase 2E)

**Contracts, Vault and renewals** (`/vault`) puts every dated document in one
place. It reads what already exists and adds one library:

| Tab | Source | Who sees it |
|-----|--------|-------------|
| Renewals calendar | everything below with an end, expiry or review date | each row follows its own access |
| Sales collateral | `sales_collateral` (new) | admins, managers and Sales read; managers and admins add, change, archive |
| Client contracts and NDAs | `legal_documents`, `service_contracts` | staff; locked Sales only their own clients |
| Employee documents | `hr_employee_documents` | managers and admins only (unchanged) |
| Company papers | `company_documents` | admins only (unchanged) |

Renewals calendar: windows Overdue, 14, 30, 60 and 90 days and Later, with a
colour per window (red, orange, amber, green), filters by scope, and month
groups. Names and dates only: no passport, Emirates ID or other numbers.

Contract and NDA end dates: **Ends on (renewals)** on each row of the company
Contracts tab. Service contracts use their own end date. Collateral uses
**Review by**.

Sales collateral: title, category (brochure, case study, presentation, price
list, company profile, datasheet, certificate, video, other), division tags,
free tags, an https link (Google Drive), description and review date. Archived,
never deleted. The AI connector may read it, never write it.

Locked Sales (no "see company money" switch) now see only contracts and NDAs
of their own clients or ones they made, and only the links, signatures,
obligations and comments of those. Managers and admins are unchanged.

The daily digest adds **Company and client documents to renew**
(see `daily-digest.md`).

Setup after merge: run `supabase/migrations/20261362090000_document_vault.sql`,
then redeploy `daily-digest` (Actions, Deploy Edge Functions). Until then the
page works with what is there and says the SQL is needed for collateral and
end dates.
