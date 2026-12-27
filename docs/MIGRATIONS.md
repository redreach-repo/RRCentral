# Migrations log

Milestone migration notes. Each entry: what moved, dry-run results, rollback.

## M0

No database migrations. Documentation and `brand-assets/` only.

## M1 — `20261213120000_platform_tenancy.sql`

**What**
- Creates `tenants`, `companies`, `business_units`, `brand_kits`, `event_outbox`
- Seeds Red Reach Middle East FZE as tenant `a0000000-0000-4000-8000-000000000001` with company + seven business units
- Adds nullable-then-defaulted `tenant_id` to every other public table (backfill = Red Reach)
- Adds `app_users.tenant_id`
- Helpers: `rr_my_tenant_id()`, `rr_same_tenant(uuid)`
- RESTRICTIVE policy `Tenant isolation` on all stamped tables (AND with existing staff policies)
- Platform table RLS for members/admins of own tenant only

**Dry-run / tests**
- Apply via `bash supabase/tests/run.sh` (migrations twice + `rls_test.sql` + `tenant_isolation_test.sql`)
- Tenant suite creates demo tenant B and asserts Red Reach admin cannot read B rows and B cannot forge inserts into A

**Rollback**
- Forward-only preferred. Emergency: drop restrictive policies named `Tenant isolation`, drop helpers, drop new tables, drop `tenant_id` columns (destructive — ask before production rollback).
- Does not rewrite historical permissive policies; removing RESTRICTIVE policies restores pre-M1 visibility within a single tenant.

**Risks**
- Any code path that inserts rows with an explicit foreign `tenant_id` will fail RLS (intended).
- Deploy migration before or with the app release that selects `app_users.tenant_id` (client falls back if column missing).

## M2 — `20261213140000_customization_layer.sql`

**What**
- `numbering_sequences` seeded from existing invoice/quotation/DN/account refs
- `rr_allocate_reference(doc_type, division_code, prefix)` — atomic, tenant-scoped; quotes+invoices share one RR counter
- `custom_field_definitions` / `custom_field_values` / `saved_views` (foundation tables + RLS)
- Restrictive tenant isolation on new tables

**Dry-run / tests**
- `bash supabase/tests/run.sh` includes `numbering_test.sql`

**Rollback**
- Forward-only preferred. Drop new tables/function only after confirming no production allocates depend on them; app falls back to client-side `generateReference`.

## M2 — `20261213150000_custom_field_seeds.sql`

**What**
- Seeds three account custom fields for Red Reach (preferred carrier, billing notes, NDA on file)

**Rollback**
- Delete those definition rows by `field_key` if needed; values cascade.

## M2 — `20261213160000_saved_views_seeds.sql`

**What**
- Seeds shared Accounts saved views (All / RR Threads / Unassigned)

**Rollback**
- Delete by `module_id = 'accounts'` and those names.

## M2 — `20261213170000_pipelines_workflows.sql`

**What**
- `pipelines` / `pipeline_stages` seeded for CRM, AI CRM sales, CTRM Next
- `workflow_definitions` / `workflow_runs` foundation + sample `crm_won_approval`
- RLS + restrictive tenant isolation

**Dry-run / tests**
- `bash supabase/tests/run.sh` includes `pipelines_test.sql`

**Rollback**
- Forward-only preferred. Drop new tables after confirming Settings/CRM no longer read them; CRM falls back to hardcoded `PIPELINE_STAGES`.

## M2 — `20261213180000_crm_quote_custom_field_seeds.sql`

**What**
- Seeds CRM custom fields (lead source detail, decision maker, competitor)
- Seeds quotation custom fields (site visit required, installation notes)

**Rollback**
- Delete those definition rows by `object_type` + `field_key`; values cascade.

## M2 — `20261213190000_crm_quote_saved_views_seeds.sql`

**What**
- Seeds shared CRM views (My Day, All deals, Board, Unassigned)
- Seeds shared Quotations views (All / Drafts / Sent / Awarded)

**Rollback**
- Delete by `module_id` in (`crm`,`quotations`) and those names.

## M1 — `20261216120000_event_outbox_claim.sql`

**What**
- `rr_claim_event_outbox(limit)` — FOR UPDATE SKIP LOCKED claim + 10-minute lease recovery for `event_outbox`
- Service-role only; used by the `event-outbox` Edge Function

**Dry-run / tests**
- Unit: `app/src/lib/eventOutboxWorker.test.ts`
- Edge auth: `supabase/tests/functions/public_functions_test.ts`

**Rollback**
- `drop function public.rr_claim_event_outbox(int);`


## M6–M12 — `20261217120000_feature_slices_m6_m12.sql`

**What**
- First-slice tables: `hr_employees`, `payroll_runs`/`payroll_lines`, `marketing_campaigns`, `tenant_subscriptions`, `industry_packs`/`tenant_industry_packs`, `approval_requests`, `api_keys`, `webhook_endpoints`
- RLS + restrictive tenant isolation; new module flags default hidden when no `moduleFlags` row exists
- Seeds two industry packs

**Rollback**
- Forward-only preferred. Drop new tables only after confirming no production data.


## WPS SIF draft fields — `20261217160000_wps_sif_draft_fields.sql`

**What**
- Adds `hr_employees.labour_card_no` and `hr_employees.bank_routing_code` for SIF/CSV drafts (not bank-certified)

**Rollback**
- `alter table public.hr_employees drop column if exists labour_card_no, drop column if exists bank_routing_code;`


## Industry packs Eng/Construction — `20261224120000_industry_packs_eng_construction.sql`

**What**
- Seeds `engineering`, `construction`, `trading_import`, `events_tours` into `industry_packs` (idempotent)

**Rollback**
- `delete from industry_packs where pack_key in ('engineering','construction','trading_import','events_tours');` (only if unused by `tenant_industry_packs`)

## Public API webhook retries — `20261217170000_public_api_webhook_retries.sql`

**What**
- `webhook_endpoints.delivery_failures` / `next_retry_at`
- `webhook_delivery_attempts` audit table (admin RLS)
- Consumed by Edge `webhook-retry` (cron secret)

**Rollback**
- Drop attempts table; drop new columns on `webhook_endpoints`.

## M3a — demo seed / reset (not a schema migration)

**What**
- `supabase/seed/demo/demo_seed.sql` — Falcon Bay story (accounts, contacts, CRM, sales deal, quotes, invoices, brand kit)
- `supabase/seed/demo/demo_reset.sql` — wipe demo-prefixed rows when `tenants.is_demo`, then re-seed
- No production schema change; gated by `app.demo_seed` + empty finance tables (seed) / `is_demo` (reset)

**Future retirement**
- When a dedicated demo tenant UUID is provisioned (not the Red Reach id), stop renaming tenant `a000…001` and seed into the real demo tenant id instead.

## M7 — `20261230120000_accounting_ledger.sql`

**What**
- `gl_accounts`, `gl_journals`, `gl_journal_lines`
- Balanced post via `rr_gl_post_journal`; posted immutability triggers
- Seed starter CoA for Red Reach tenant (Unverified tax mapping)
- RLS: manager/admin + restrictive tenant isolation

**Rollback**
- Drop triggers/functions; drop three tables (destructive — ask before production).

## M6 deepen — `20261230130000_hr_leave.sql`

**What**
- `hr_leave_requests` + `rr_hr_leave_decide`
- Manager/admin RLS + tenant isolation

**Rollback**
- Drop function + table (ask before production).


## M8a — `20261230150000_country_packs.sql`

**What**
- `country_packs` catalog (AE/IN/CA seeds) + `tenant_country_packs` activations
- RLS: staff read packs; admin write activations; restrictive tenant isolation
- Rule payloads Unverified — see `docs/COMPLIANCE_NOTES.md`

**Tests**
- `supabase/tests/modules/country_packs_test.sql`

**Rollback**
- Forward-only preferred. Drop tenant activations then catalog only if unused.


## M9 — `20261230160000_purchase_orders.sql`

**What**
- `purchase_orders` / `purchase_order_lines`
- `rr_po_receive_line` security definer: receive qty, bump `products.stock_on_hand` by SKU, log `inventory_movements`
- Strip Staff full access / Viewers after policy create

**Tests**
- `supabase/tests/modules/purchase_orders_test.sql`

**Rollback**
- Drop function then tables after confirming no production rows.


## M9b — `20261230170000_project_accounting.sql`

**What**
- `delivery_projects` + `project_cost_lines` with tenant RLS

**Tests**
- `supabase/tests/modules/project_accounting_test.sql`


## M9a — `20261230180000_client_purchase_orders.sql`

**What**
- `client_purchase_orders` linked to `accounts`

**Tests**
- `supabase/tests/modules/client_purchase_orders_test.sql`


## M8 deepen — `20261230190000_payroll_exports.sql`

**What**
- `payroll_exports` audit rows for CSV/SIF draft downloads

**Rollback**
- `drop table if exists public.payroll_exports;`


## M10–M12 deepen — `20261230200000` … `20261230240000`

**What**
- Marketing consent columns + `marketing_segments` / `marketing_campaign_recipients`
- `ai_knowledge_docs` + `rr_ai_search_docs` (FTS)
- Fireflies webhook maps/events
- `business_type_packs` + `workspace_provision_requests`
- `tenant_app_identities`
- Industry pack `manifest.templates` seeds (eng/construction/trading)

**Edge**
- `hm-ai-gateway`, `fireflies-webhook`, `hm-provision-workspace` (`verify_jwt = false` + in-function guards)

**Tests**
- `supabase/tests/modules/marketing_test.sql`, `ai_retrieval_test.sql`, `app_identity_test.sql`, `industry_packs_templates_test.sql`


## M13 — `20261301120000` … `20261301140000`

**What**
- `dsr_requests`, `retention_runs`, `rr_retention_run`, `rr_dsr_anonymize_contact`, soft-delete columns on accounts/contacts
- `rate_limit_buckets` + `rr_rate_limit_hit` (service_role)
- Unique `(tenant_id, source_type, source_id)` on non-void GL journals for auto-post drafts

**Tests**
- `dsr_retention_test.sql`, `rate_limit_test.sql`



## Post-M13 deepen — `20261302120000` … `20261302130000`

**What**
- PO `landed_cost_aed` + `landed_unit_cost`; receive allocates freight into product unit_cost
- Project `retention_pct`, `billed_to_date_aed`, `wip_aed` + `rr_project_refresh_wip`

**Tests**
- Extended `purchase_orders_test.sql`, `project_accounting_test.sql`


## M11/M12 leftovers — `20261303120000` … `20261303140000`

**What**
- Industry packs: logistics seed + events_tours templates
- `accounts.credit_limit_aed` / `credit_hold`
- `project_billing_schedules` + `rr_project_mark_milestone_billed`

**Tests**
- Extended industry/project tests; `trading_credit_limits_test.sql`

## A1 — `20261320120000_a1_money_server_payroll_ledger.sql`, `20261320130000_a1_field_encryption_reveal.sql`

**What**
- Money helpers `rr_currency_decimals`, `rr_money_round`; payroll functions and net-recompute trigger; journals posted only through `rr_gl_post_journal`.
- `payroll_lines` amount columns widen `numeric(14,2)` → `numeric(18,3)` (no value changes).
- Encrypted columns: `hr_employees.emirates_id_enc|passport_no_enc|national_id_enc` (+ `national_id_type`), `wanders_passengers.passport_number_enc`, `payroll_lines.pay_enc`, `app_settings.value_enc`; `fle_access_log.reason|actor_user_id`; wider outcome check.
- Functions: `rr_hr_masked`, `rr_fle_reveal`, `rr_hr_set_identity`, `rr_app_secret` (service role), `rr_fle_backfill`, `rr_fle_backfill_reverse`; audit redaction for HR, payroll and passenger fields.

**Apply (Alfred, via the SQL copy page; never from a laptop CLI)**
1. Only after the HR/payroll permission question (#419) is settled. Apply on a development project first.
2. Run both files in order. They are safe to re-run.
3. If the Vault key `hm_fle_key_v1` exists: dry run `select * from rr_fle_backfill('hr');` (and `'wanders'`, `'payroll'`, `'settings'`), check the counts, then run each with `false`.
4. Do not set `fle.enforce.*` until the pages and Edge Functions listed in `docs/REMAINING.md` read through the new functions.

**Rollback**
- Plain values: `select * from rr_fle_backfill_reverse('hr', false);` (also `'wanders'`, `'settings'`) after setting the matching `fle.enforce.*` to `false`.
- The new columns and functions can stay; nothing reads them unless called. Retiring them later would be a separate, approved drop.

**Tests:** `supabase/tests/modules/a1_money_server_test.sql`, `supabase/tests/modules/a1_field_encryption_reveal_test.sql` (local Postgres 16 with a Vault stub; not run on Supabase).

## Phase 1A — `20261357090000_gl_journal_draft_checks.sql`, `20261357100000_a1_hr_payroll_server_reads.sql`

**What**
- Ledger drafts (live-safe, needs only the ledger tables already on live): `rr_gl_journal_insert_checks` (new journals start as draft, no posted_by/posted_at, created_by set by the database), `rr_gl_line_checks` (lines only on draft journals, same company, active postable accounts, one side above zero), `rr_gl_create_draft(...)` (header + lines in one call, balanced, J-YYYY-NNNN numbered by the database). Service role and the SQL editor are not checked, like `rr_gl_posting_guard`.
- HR and payroll reads (needs A1): `rr_hr_people_masked()`, `rr_hr_people_pay(reason)` (rate limited, one `fle_access_log` row per call), `rr_payroll_lines_read(run)` (amounts from `pay_enc`, one log row per call).

**Apply (Alfred, via the SQL copy page)**
1. `20261357090000` can go on live straight away (the app falls back to the old two inserts until it is there).
2. `20261357100000` only after the two A1 files. It stops with a clear message if A1 is missing. Staging first.

**Rollback:** drop the triggers and functions listed at the top of each file. No data changes.

**Tests:** `supabase/tests/modules/phase1a_server_reads_test.sql` (23 checks).

## Phase 1B + 1C — `20261358090000_a2_security_settings_maker_checker.sql`

**What**
- `tenant_security_settings` (RLS on, tenant isolation): maker-checker (off), credit note limit (5000), sensitive field scope (`manager_admin`), `require_aal2` (on). Change only with `rr_security_settings_update()` (admin, aal2). Maker-checker cannot be switched on with fewer than two active managers or admins, and pauses itself if the team drops below two.
- Two step in the database: `rr_session_aal()`, `rr_aal2_ok()` and a RESTRICTIVE "Two step sign in" policy on HR, payroll, ledger, field access log, API key and webhook tables. Staff, viewers, service role and AI connector key sessions are not affected.
- Field permissions: `rr_sensitive_field_allowed(field)`; when A1 is applied, `rr_fle_can_read()` is replaced to use it.
- Maker-checker triggers: `approval_requests` (requester and decider set by the database, no self-approval, decided requests are final), `payroll_runs` (approved/paid), `payment_log` (negative amounts), `invoices` (credit notes at or above the limit; skipped with a notice until `20261347090000` is applied).

**Apply:** safe on live as it is. Maker-checker stays off until an admin switches it on in Settings. The two step check matches what the app already asks for. Re-run after `20261347090000` if credit notes were not there yet, and after A1 to pick up field permissions.

**Tests:** `supabase/tests/modules/phase1bc_security_settings_test.sql` (29 checks). Test logins now carry `aal2`; `pg_temp.login_aal1()` tests password-only sessions.

## Phase 1A cleanup: `20261371090000_oauth_refresh_token_encryption.sql`

**What**
- `refresh_token_enc` on `gmail_connection`, `m365_connection` and `drive_connection` (only the tables that exist), plus a save trigger `rr_fle_oauth_connection` that keeps an encrypted copy (`hm_fle_key_v1`) of every non-empty refresh token.
- The plain token is blanked only when `app_settings` `fle.enforce.oauth` is `true`. The migration never sets it. With enforcement on and no Vault key, saving a plain token is refused instead of stored.
- `rr_oauth_refresh_token(table)` for Edge Functions (service role only).
- `rr_fle_backfill('oauth', dry_run)` and `rr_fle_backfill_reverse('oauth', dry_run)`. Admins may dry run; the real run and the reverse are service role only. The reverse refuses while enforcement is on.
- The tables stay service role only (`revoke all ... from anon, authenticated` again).

**Apply:** needs the A1 encryption files (on live since 2026-12-25) and the Vault key. Safe to re-run; no data changes until the backfill. Steps: docs/REMAINING.md "Live rollout checklist: OAuth token encryption".

**Rollback:** reverse with enforcement off, then drop the trigger on each table and the `refresh_token_enc` columns (commands at the top of the file).

**Tests:** `supabase/tests/modules/oauth_refresh_token_encryption_test.sql` (34 checks), `supabase/tests/functions/oauth_tokens_test.ts` (5 tests).

## Phase 1A security: `20261372090000_audit_log_append_only.sql`

**What**
- `audit_log` is append only: BEFORE UPDATE/DELETE and BEFORE TRUNCATE triggers refuse every change, for the table owner and the service role too. `update, delete, truncate` are revoked from anon, authenticated and service_role.
- Tamper evidence: `chain_seq`, `prev_hash`, `row_hash` (sha256 of the previous hash and the row). `select * from rr_audit_log_verify();` (admins: own tenant; service role: pass a tenant id) reports the first missing or changed row.
- New rows take the tenant of the record they describe (before this every row got the Red Reach default tenant, so another tenant's changes landed in Red Reach's log).
- `rr_audit_prune` still deletes rows older than the keep window (now at least 1 year), flagged for its own transaction.
- Audit triggers added on purchase_orders, purchase_order_lines, approval_requests, gl_journals, gl_journal_lines, client_purchase_orders, payroll_runs, legal_documents, legal_sign_links, legal_signatures (only those that exist). Signature images, signed PDFs and sign link token hashes are left out of the log.

**Apply:** no dependencies beyond the audit log itself. Safe to re-run; no data changes (old rows keep a null chain).

**Rollback:** drop the three triggers and the functions (commands at the top of the file).

**Tests:** `supabase/tests/modules/audit_log_append_only_test.sql` (13 checks), `supabase/tests/modules/rls_catalog_guard_test.sql` (8 checks on every table, policy, grant and function).
