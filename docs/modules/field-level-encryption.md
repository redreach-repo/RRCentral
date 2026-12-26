Status: built and tested (draft)
Owner: Claude
PR: see the PR titled "Field-level encryption" (draft)
Stubbed / unverified: tested on local Postgres 16 with a stand-in for Supabase Vault, not on Supabase itself; Cursor's HR and Payroll pages still read the plain columns (they must switch to rr_hr_sensitive() before enforcement is turned on); OAuth tokens in app_settings and webhook secrets are NOT encrypted yet (every Edge Function that reads them would need changing); payroll_lines amounts are not covered.

# Field-level encryption

> **A1 update (2026-11-15):** ID numbers, passenger passports, payroll amounts and token settings are covered too; values are masked by default and revealed only through `rr_fle_reveal()` (permission, rate limit, audit). See `docs/MIGRATIONS.md` (A1) and `docs/DECISIONS.md` D11–D13.

## How it works
- AES-256 (`pgp_sym_encrypt` from pgcrypto, in the `extensions` schema as Supabase ships it).
- The key lives in **Supabase Vault** as a secret named `hm_fle_key_v1` (later `_v2`, …). It is never in a table, the repo, the browser or this chat.
- Stored values look like `fle:v1:<base64>`. The version lets keys rotate.
- On every save of `hr_employees`, salary and IBAN are encrypted into `basic_salary_enc` / `iban_enc`.
- The app reads them only through `rr_hr_sensitive(employee_id)`: **plain for manager and admin, masked for everyone else** (`AE•• •••• 3456`, salary hidden). Every read is logged in `fle_access_log` (admins can see it).
- App users cannot call the encrypt, decrypt or key functions.
- **Enforcement switch:** app setting `fle.enforce.hr = true` makes the database blank the plain `basic_salary_aed` and `iban` columns after encrypting. Until then the plain columns stay so Cursor's pages keep working. With enforcement on and no key, saves are refused rather than stored in plain text.

## Setup for Alfred (nothing applied yet)
1. Merge #414, #419 (permissions), then this.
2. Supabase → Project Settings → Vault → **New secret**: name `hm_fle_key_v1`, value = a long random string (at least 32 characters; a password manager can make one). Keep a copy in your password manager: **if the key is lost, encrypted salaries and IBANs cannot be recovered.**
3. SQL copy page: run `20261222090000_field_level_encryption.sql`.
4. Encrypt existing rows: `select public.rr_fle_reencrypt_hr();`
5. When Cursor's HR/Payroll pages read through `rr_hr_sensitive()`, turn on enforcement: `insert into app_settings (key, value) values ('fle.enforce.hr', 'true') on conflict (key) do update set value = 'true';` then run step 4 again to blank the plain columns.

## Rotating the key
Add Vault secret `hm_fle_key_v2`, set `app_settings.fle.key_version = 2`, run `select public.rr_fle_reencrypt_hr();`. Keep v1 in Vault until that finishes.

## Decisions for Alfred
- Who holds the master copy of the key and how often to rotate it (spec "Needs Alfred").
- Whether managers (not only admins) should see salaries in plain text. Today: manager and admin.

## For Cursor
- Read salary/IBAN with `getHrSensitive(id)` from `app/src/lib/fieldEncryption/fieldEncryption.ts` instead of the table columns.
- `hr_employees` has `unique (tenant_id, employee_code)` with default `''`, so a second employee without a code fails to save. Consider a partial unique index `where employee_code <> ''`.

## Tests
`supabase/tests/modules/field_encryption_test.sql` (26 checks): no-key behaviour, enforcement refusal, round trip, wrong key fails, short key refused, internals not callable by app users, plain vs masked per role, other tenant and stranger refused, access log, backfill, unrelated edits keep the salary, rotation to v2. `app/src/lib/fieldEncryption/fieldEncryption.test.ts`.

## Payroll amounts (Phase 1A, prepared, not switched on)

The payroll page now reads lines through `rr_payroll_lines_read(run)` (migration `20261357100000`), which takes the amounts from the encrypted `pay_enc` copy. The plain columns (`basic_aed`, `allowances_aed`, `deductions_aed`, `net_aed`, `gratuity_accrual_aed`) are still written and read by the payroll maths functions, so they are NOT blanked yet.

Steps before blanking (a later, owner-approved migration):
1. A1 SQL and `20261357100000` applied on staging, then live; Vault key set; `select * from rr_fle_backfill('payroll', false);`.
2. Change `rr_payroll_generate_lines`, `rr_payroll_update_line` and `rr_payroll_run_totals` to compute from and return `pay_enc` values.
3. Add `fle.enforce.payroll` to the `rr_payroll_lines_fle` trigger: zero the plain amounts after encrypting.
4. Check the payroll page, WPS file and totals on staging, then set `fle.enforce.payroll = true` on live.

## Show pay on HR People (Phase 1A)

Salary and IBAN are masked on the People list. "Show pay" and "Export CSV" call `rr_hr_people_pay(reason)`: manager or admin only, counted against `fle.reveal_limit_per_10min` (default 20), and logged once in `fle_access_log` as `hr.people_pay`. With `fle.enforce.hr` on, the edit form leaves salary and IBAN empty with "Saved, hidden. Type to change" unless pay is shown; saving an empty box keeps the stored encrypted value.

## OAuth refresh tokens (Phase 1A cleanup, prepared, not switched on)

Gmail, Microsoft 365 and Google Drive refresh tokens live in `gmail_connection`, `m365_connection` and `drive_connection`, not in `app_settings`, so `fle.enforce.settings` never covered them. Migration `20261371090000` gives them their own area: an encrypted copy in `refresh_token_enc`, flag `fle.enforce.oauth`, reader `rr_oauth_refresh_token(table)` and backfill scope `oauth`. Edge Functions read through `supabase/functions/_shared/oauthTokens.ts`. Rollout and undo steps: docs/REMAINING.md "Live rollout checklist: OAuth token encryption".
