# Agreements (HighMast Phase 2A and 2B)

Structured agreements on top of the NDA vault (`legal_documents`), the Clause
library (`contract_clauses`) and obligations. Menu: **Operations > Contracts >
Agreements** (`/agreements`), and **New agreement** in a company's CRM
Contracts tab.

## Types and numbers

| Type | Code | Example |
|------|------|---------|
| NDA | NDA | HM-NDA-2026-0001 |
| MSA / Service agreement | MSA | HM-MSA-2026-0001 |
| Introducer | IA | HM-IA-2026-0001 |
| Partnership | PA | HM-PA-2026-0001 |
| Consultancy | CA | HM-CA-2026-0001 |
| Employment | EA | HM-EA-2026-0001 |

- One counter per company, type and year (`legal_number_sequences`), given by
  the database when the agreement is saved. Every version keeps the number.
- The prefix is a setting per company (`agreement_settings.number_prefix`,
  default **HM**). Admins change it at the bottom of the Agreements page.
  Service contracts already carry typed numbers such as FZC-CA-2026-0001; if the
  prefix is set to FZC, numbers already used there are skipped.
- Introducer agreements store the commission percent and basis: first year,
  full duration, or selected years (for example years 1 and 2).
- Consultancy and employment agreements can be linked to an HR person
  (managers and admins see the list; nothing about pay is copied).

## Wording

New agreements start with every active clause made for the type (Clause
library, "Agreement types" ticks; none ticked = every type). On the agreement:

- **Add clause** from the library, move clauses up or down, remove them.
- **Rebuild wording** writes numbered clauses (`## 1. Title`) with the
  parties, dates and commission filled in.
- **Preview** and **Download PDF** (DRAFT banner until the agreement is final).
- The wording box can be edited by hand while the agreement is a draft or out
  for comments. Unfilled placeholders are listed and block **Mark final**.

## Lifecycle

Draft -> Send for comments -> Final -> Sent for signature -> Signed.

- **Comments** tab: threaded comments and amendment requests per version,
  with Resolve and Reopen. Staff comments are always signed as the person.
- **Final** fixes the wording (the database refuses changes). Reopen as draft
  to change it.
- **Send for signature** makes a private sign link (token hashed at rest, as
  before) that expires after the link days in settings (default 30).
- **Resend as new version** copies the agreement as the next version, voids
  every older version that was not signed (their links are turned off), makes
  it final and sends the new link. The Versions tab shows Voided.
- **Signed** agreements are locked; changes need **New version**.

The canvas signature is an electronic assent capture, not a UAE Qualified or
Advanced Electronic Signature under Decree-Law 46/2021.

## Setup

1. Run `supabase/migrations/20261359090000_agreements_lifecycle.sql` (staging
   first). Existing vault rows get a number and version 1; nothing else
   changes. Until then the Agreements page explains what to run and the NDA
   vault keeps working.
2. No function deploy is needed for this part.

## Access

Admin, manager and Sales (the same people as the NDA vault today), in their own
company only (restrictive tenant isolation added to the vault tables too).
Number settings: admins change, staff read. The AI connector can read
agreements but cannot comment, change settings or start versions.
