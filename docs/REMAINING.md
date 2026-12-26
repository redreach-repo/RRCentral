# Remaining work (HighMast Step A)

## A1 check: what already existed before this session (2026-11-15)

| A1 item | Already in code before A1 | Files |
|---|---|---|
| Money: exact type / shared module | No. `round2` / `roundMoney` / `money2` used float `Math.round(n*100)/100` in 4 copies | `lib/money.ts`, `lib/lineItems.ts`, `lib/currency.ts`, `lib/ledger/ledger.ts`, `lib/ledger/autoPost.ts` |
| Money: `numeric` in SQL | Mostly yes (`numeric(14,2)`); no per-currency rounding | migrations `…feature_slices_m6_m12`, `…accounting_ledger` |
| Ledger posting server side | Partly: `rr_gl_post_journal()` existed, but a browser could set `status = 'posted'` directly | `20261230120000_accounting_ledger.sql` |
| Payroll calculation server side | No: browser computed net, gratuity, WPS readiness | `lib/featureSliceStores.ts`, `lib/wpsGratuity.ts` |
| Field encryption: salary, IBAN | Yes (Vault key, `rr_hr_sensitive`, opt-in blanking) | `20261222090000_field_level_encryption.sql` |
| Field encryption: ID numbers, passports, pay lines, tokens | No | — |
| Masked by default + reveal with permission, rate limit, audit | No (manager/admin always got plain; every read logged) | — |
| Backfill with dry run + reverse | Partly (`rr_fle_reencrypt_hr`, no dry run, no reverse) | — |

## A1 result (branch `build/step-a`)

Done and tested: see `docs/RUN_STATE.md`.

## Phase 1A update (2026-12-25, branch `fix/highmast-phase-1a-step-a1`)

| Item | Status |
|---|---|
| 1. Float money outside the core path | Partly. VAT splits (`finance.ts`), PO and landed cost (`purchasing.ts`, `clientPurchaseOrders.ts`, PO page), Wanders booking money, statement CSV/XLSX and maker-checker labels now use `lib/money`. Baseline 175 → 138. CTRM commission has no float maths in the app (amounts are typed in and stored). Reports, documents, quotations page and client portal remain. |
| 2. Invoice / quote `numeric(14,2)` | Unchanged (owner-approved migration later). |
| 3. Edge Functions reading tokens | Done for every function that reads secrets from `app_settings`: the Zoho mail helper (`_shared/zohoMail.ts`, used by the daily digest, payment reminder and others) and `zoho-proxy` now read through `_shared/appSecrets.ts` → `rr_app_secret()`, with a plain fallback. Code beats the old note here: Gmail, Microsoft 365 and Google Drive never read tokens from `app_settings`; their refresh tokens live in `gmail_connection`, `m365_connection` and `drive_connection` (service role only, not covered by `fle.enforce.settings`). Encrypting those tables is a separate follow-up. |
| 4. HR People page and CSV export | Done. List shows masks (`rr_hr_people_masked`); plain salary and IBAN only after "Show pay" or for the CSV export, through `rr_hr_people_pay` (manager/admin, rate limited, logged). End of service needs "Show pay" first. Falls back to the plain columns until the SQL is applied. |
| 5. Payroll line amounts | Prepared. The payroll page reads `rr_payroll_lines_read` (amounts from `pay_enc`). Blanking is not switched on; see `docs/modules/field-level-encryption.md` "Payroll amounts". |
| 7. Journal drafts | Done. `rr_gl_create_draft` plus insert/line triggers (`20261357090000`). |

## Phase 1A cleanup (2026-12-26, branch `claude/project-thread-v6qwvt`)

| Item | Status |
|---|---|
| 1. Float money outside the core path | Done. The last 138 float rounding patterns are gone. Money (balances, invoice and quote lines, deposits and discounts, credit limits, ledger and project amounts, VAT return, Stripe minor units, AI costs in USD, client portal, reports, storefront prices) goes through `lib/money` with new edge helpers `amountText`, `decimalText`, `roundDecimal`, `diffAmount`, `toMinorUnits`, `fromMinorUnits`. Non-money values (percentages, hours, minutes, days, counts, pixels, file sizes, SVG coordinates, CSS lengths) use `lib/numberFormat.ts`, the one file the guard exempts. `FLOAT_MONEY_BASELINE` is now 0, so any new float rounding fails the test. |
| 3b. OAuth refresh tokens | Done, not switched on. Migration `20261371090000_oauth_refresh_token_encryption.sql` adds `refresh_token_enc` to `gmail_connection`, `m365_connection` and `drive_connection`, encrypts on every save with `hm_fle_key_v1`, adds `rr_oauth_refresh_token(table)` (service role only) and scope `oauth` to `rr_fle_backfill` / `rr_fle_backfill_reverse`. The plain column is blanked only when `fle.enforce.oauth` is `true`; nothing sets it. Edge Functions (`_shared/gmailCalendar.ts`, `_shared/m365MailCalendar.ts`, `_shared/googleDrive.ts` through `_shared/oauthTokens.ts`) use the plain token while it is there and fall back to the RPC when it is blank. |

### Live rollout checklist: OAuth token encryption

Run each step in the Supabase SQL editor (service role) unless it says otherwise. Stop at the first step that does not give the expected answer.

1. **Vault key is there.** `select public.rr_fle_ready();` must return `true`. If it is `false`, add the Vault secret `hm_fle_key_v1` first (docs/modules/field-level-encryption.md "Setup") and do not continue.
2. **Apply the migration.** Paste `supabase/migrations/20261371090000_oauth_refresh_token_encryption.sql` from the SQL copy page. It is safe to re-run and changes no data.
3. **Deploy the Edge Functions** with the Actions workflow "Deploy Edge Functions": `google-drive`, `client-po-file`, `gmail-calendar`, `m365-mail-calendar` (the last two only if they are deployed today). Order with step 2 does not matter: the new code uses the plain token whenever it is set.
4. **Dry run.** `select * from public.rr_fle_backfill('oauth');` shows `rows_total` (connected services, at most 3) and `rows_needing_encryption`. `rows_changed` must be 0.
5. **Backfill.** `select * from public.rr_fle_backfill('oauth', false);` `rows_changed` should equal the dry run's `rows_needing_encryption`. Run step 4 again: `rows_needing_encryption` must now be 0.
6. **Check the copies.** `select public.rr_oauth_refresh_token('drive_connection') is not null;` (and the same for `gmail_connection` / `m365_connection` if connected) must be `true`. Never select the token itself into a screen or a ticket.
7. **Test with plain still on.** In the app: open a client and file a document to Google Drive (or Settings, Google Drive, Test), and send a test mail if Gmail or Microsoft 365 is connected. Both should work as before.
8. **Only when Alfred says so: enforce.** `insert into public.app_settings (key, value) values ('fle.enforce.oauth', 'true') on conflict (key) do update set value = 'true';` then `select * from public.rr_fle_backfill('oauth', false);` to blank the plain copies. Repeat step 7. A raw `select refresh_token from public.drive_connection;` must now return an empty string.
9. **Undo if anything breaks.** `update public.app_settings set value = 'false' where key = 'fle.enforce.oauth';` then `select * from public.rr_fle_backfill_reverse('oauth');` (dry run) and `select * from public.rr_fle_backfill_reverse('oauth', false);` to put the plain tokens back. The functions work again with the plain tokens straight away.

## A1 not done (carry forward)

1. **Float money outside the core path.** Done 2026-12-26 (baseline 0, see Phase 1A cleanup). Original note: 175 float rounding patterns remain in other files (reports, CTRM commission, Wanders booking money, expenses page, PO pages, CSVs, some are percentages). `app/src/lib/money/floatGuard.test.ts` stops the count growing; lower `FLOAT_MONEY_BASELINE` as files move to `lib/money`. Commission and PO maths are the next to convert.
2. **Invoice / quote amounts in SQL are `numeric(14,2)`.** Fine for AED; a KWD invoice would lose the third decimal in the database. Widening those columns touches views and is left for an owner-approved migration.
3. **Edge Functions still read OAuth tokens from `app_settings.value`.** Done: Zoho through `rr_app_secret` (Phase 1A, 2026-12-25); Gmail, Microsoft 365 and Google Drive tokens live in their `*_connection` tables and are encrypted by `20261371090000` (2026-12-26). Original note: They must switch to `rr_app_secret(key)` before `fle.enforce.settings` is turned on (Gmail, M365, Google Drive, Zoho functions).
4. **HR people page and CSV export still read plain salary / IBAN columns.** Turning on `fle.enforce.hr` needs those to read through `rr_hr_masked` / `rr_fle_reveal`. Masked exports are A2 (field permissions).
5. **Payroll line amounts stay readable in their plain columns** (an encrypted copy is kept in `pay_enc`). Blanking them needs the payroll page to read through server functions; A2 field permissions decide who sees them.
6. **HR / payroll table permissions.** Fixed by `20261321090000_hr_payroll_manager_only.sql` (manager and admin only on `hr_employees`, `payroll_runs`, `payroll_lines`, `hr_attendance_days`). The new server functions check roles, but direct table access is A2's record and field rules.
7. **Journal drafts are still created from the browser** (posting is enforced in the database; drafts are checked when posted).
8. **Not run on Supabase itself.** Everything is tested on local Postgres 16 with a Vault stub.
