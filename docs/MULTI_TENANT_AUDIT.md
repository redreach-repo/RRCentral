# Multi-tenant audit and gated signup (December 2026)

HighMast now serves more than one company. Red Reach Middle East FZE stays the
platform workspace: `tenants.is_platform_admin = true` (one row only, enforced
by a unique index), never a company-name check. Platform admin =
`rr_is_platform_admin()` = an admin of that workspace.

## Isolation rules

* Every table carries `tenant_id` and the restrictive "Tenant isolation"
  policy. `20261375090000_multi_tenant_hardening.sql` adds both to any table
  that was still missing them (catch-up block) and the guard test
  `tests/modules/rls_catalog_guard_test.sql` keeps it that way.
* New rows take `rr_default_tenant_id()`: the signed in member's workspace,
  the platform workspace for service jobs. The old default (the Red Reach id
  literal on every column) wrote new companies' rows into Red Reach.
* `rr_my_tenant_id()` returns nothing for a suspended workspace, so its members
  lose every read and write at once.
* Settings are per workspace: `app_settings` primary key is `(tenant_id, key)`.
  Field-encryption switches (`fle.*`) can only be set by the platform.
  `rr_app_secret_for(tenant, key)` reads one workspace's secret.
* Per-workspace unique numbers and names: accounts, agreement and NDA template
  versions, clause library, vendors, domains, SLA policies.
* Storage: generated PDFs of other workspaces live under `<tenant_id>/...` and
  `rr_generated_pdf_tenant_ok` checks the prefix; logos go to the private
  `tenant-branding` bucket under `<tenant_id>/`.
* Edge Functions: service-role jobs wrap the client in `scopedDb(sb, tenant)`
  (`_shared/tenantScope.ts`), which adds `tenant_id = ...` to every select,
  update and delete. Red Reach only connectors (Google Drive, Gmail, Microsoft
  365, Zoho proxy, Stripe pay links, HubSpot, digest, watchdog...) refuse
  other workspaces. Public token pages (client portal, quote accept, legal
  sign, field handover) scope to the token's own workspace.
* `manage-auth-user` only resets people of the caller's own workspace.
* AI Copilot reads with the caller's own session, so RLS limits its context
  to the caller's workspace; it uses that workspace's own AI key.

## Moved from code to workspace settings

| Was hardcoded | Now |
| --- | --- |
| Red Reach Middle East FZE (company and legal name fallbacks on PDFs, emails, portal, NDA, agreements, reports, receipts) | `companyName` / `accountName` (empty for a new workspace until set in onboarding) |
| Red Reach logo | `logoStoragePath` (private bucket) or `logoUrl`; monogram for other workspaces with none |
| TRN 104605407600003 | `trn` (seeded only for the Red Reach workspace) |
| info@redreach.ae | `email`, `emailReplyTo` |
| Umm Al Quwain address | `address` |
| Phone | `phone` |
| Divisions RR Threads, Wanders, Marketing, Connect, Care, Trading | Red Reach only; other workspaces use `divisions` (JSON) or one division named after the company |
| Login only for @redreach.ae | any email that is a member of a workspace; Red Reach workspace still requires @redreach.ae for its own staff |
| "Red Reach" sender names in emails (legal sign, receipts, payment reminders) | the workspace's company name, else "HighMast" |

Red Reach's own public website (`site/`, `shop/`, `legal/`) and Red Reach only
modules (CTRM commission, support desk AI prompts) keep their wording.

## Signup flow

1. `/register-interest` (also `/request-access`): public form to
   `tenant-signup` (honeypot, fill time, 5 per hour per IP, 3 per day per
   email). Row in `tenant_signup_requests`, alert to platform admins.
2. `/platform/tenant-requests` (platform admins): Approve and provision
   (`rr_platform_approve_signup`: tenant, company, neutral brand kit, clean
   settings, single-use 7 day invite stored as SHA-256), Request more info,
   Decline, Active companies (names and counts only), Suspend, new setup link.
3. `/setup/<token>`: create login, company details and logo, preset, invite
   teammates, then Settings, Import data (or skip).

## Import data

Settings, Import data: clients, contacts, products, open deals. Excel and CSV
are read in the browser (`lib/importer`), paste from any spreadsheet, or PDFs
and photos read by the workspace's own AI provider (`ai-copilot` hidden
workflows `import_map` and `import_extract`). Duplicate check on email, phone
and exact company name (SKU for products), skip or update, row level errors
and an error CSV.
