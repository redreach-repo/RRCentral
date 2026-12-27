# Phase 1A: responsive polish, PWA readiness, security hardening (27 Dec 2026)

## 1. Three device check

Routes checked in local mode with sample data (long client names, three rows
per list) at 390x844 (phone), 768x1024 (tablet, touch) and 1440x900 (desktop):
login, Home, AI CRM, Pipeline, Quotations, Invoices, Projects, Inventory,
Ledger (accounting), Payments, Expenses, Clients, Client POs, Delivery notes,
Purchase orders, Client portal, Settings, My Space, Sales Desk, Inbox, HR
People, Payroll, Reports, Aging, Agreements, Vault, Service contracts.

| | Before | After |
| --- | --- | --- |
| Pages that scroll sideways or cut content | 0 of 81 | 0 of 81 (one 10 px overflow on the phone top bar from the bigger icons was fixed) |
| Buttons and links under 44 px, phone | 262 | 63 |
| Same, tablet | 375 | 67 |

What is left under 44 px: links inside a sentence (WCAG exempts them), table
header sort buttons on tablets (kept compact on purpose), checkboxes (their
label is the target).

Wide tables already turn into cards under 768 px (`data-hm-cards`, Phase 4A)
or scroll inside their own box; no page scrolls sideways.

Changes:
- `app/src/styles/mobile.css`: 44 px minimum on every button, tab, select and
  field on phones and any touch screen, beating inline `minHeight: 40`; icon
  only buttons also 44 px wide; toasts too.
- `app/src/components/Layout.module.css`: top bar icons, search, company picker,
  drawer close and pin stars 44 px on touch and up to 1024 px; the drawer clears
  the notch, home indicator and landscape side inset.
- `app/src/pages/DashboardPage.module.css`: "See all" links and stage chips 44 px on touch.

## 2. PWA and future native apps (Capacitor)

Already in place (Phase 4A): manifest (id, scope, standalone, maskable 192/512
icons, shortcuts), `viewport-fit=cover`, iOS install tags, safe area padding,
service worker that never caches API calls. Added: `prefer_related_applications:
false`, `launch_handler`, and tests that pinch zoom is never locked.

To wrap it later with Capacitor (iOS, Android; Huawei AppGallery takes the
Android build): `webDir: dist`, keep `base: '/'`, add the app's origin
(`capacitor://localhost`, `https://localhost`) to Supabase Auth redirect URLs,
and switch magic links / OAuth returns to a deep link. No UI rewrite is needed.

## 3. Security headers

GitHub Pages (today's host) cannot send HTTP headers. So:
- The CSP stays in a `<meta>` tag (script hashes added at build).
- New: a clickjacking guard script in `index.html` blanks the page when another
  site frames it (stands in for `X-Frame-Options: DENY` / `frame-ancestors`).
- New: `dist/_headers` is generated at build from the same CSP with
  `frame-ancestors 'none'`, HSTS (2 years, subdomains), `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP. It takes effect the
  day the site moves to Cloudflare Pages or Netlify, or Cloudflare proxies it.
  The hand written `public/_headers` is gone.
- Edge Functions: `_shared/securityHeaders.ts` exists but only 2 of 52
  functions use it (follow up, needs a redeploy of every function).

## 4. Database (RLS) audit

All migrations applied to a fresh Postgres 16 (twice), then the catalog read:
- 226 public tables: RLS on for all 226; the restrictive `Tenant isolation`
  policy on all 226.
- Signed out (anon) access: `website_inquiries` insert (contact form, bounded
  and rate limited) and `business_type_packs` read (returns nothing signed out,
  the tenant lock still applies). Nothing else.
- Views run as the caller (`security_invoker`). No public storage bucket.
- SECURITY DEFINER functions callable signed out: 8 helpers that only answer
  about the caller, plus `rr_mcp_resolve_key` (needs the SHA-256 of a 256 bit
  AI connector key; the MCP server calls it with the public key by design).
- New `supabase/tests/modules/rls_catalog_guard_test.sql` fails CI if any of
  this changes.

Gap closed: audit log rows were all stamped with the Red Reach tenant, so a
second tenant's changes were readable by Red Reach admins. Fixed in the
migration below.

## 5. Field level encryption, cron secrets, webhooks

- `hm_fle_key_v1` from Vault: `rr_fle_key`/`rr_fle_decrypt` are not callable by
  anon or signed in users. Encrypted copies exist for HR salary, IBAN, Emirates
  ID, passport and national ID numbers, hourly cost, payroll pay, app secrets,
  OAuth refresh tokens, saved signatures and tour passenger passports. Plain
  columns are blanked only after `fle.enforce.*` is turned on (owed, after the
  Vault key and backfill checks). WhatsApp, Telegram and AI provider
  credentials are sealed in the Edge Functions (AES-256-GCM, `HM_SECRET_BOX_KEY`)
  and the database refuses unsealed values.
  Gap found, not changed here: `contract_personnel_passports.passport_no` and
  `webhook_endpoints.secret` are plain text (managers / admins only by RLS).
- Cron routes: legal-sign (`LEGAL_SIGN_CRON_SECRET`), daily-digest,
  client-reports, client-updates, contract-invoices, event-outbox,
  hubspot-sync, usage-import, watchdog, webhook-retry all refuse when the secret
  is unset or wrong (fail closed).
- Inbound webhooks: Stripe (2) via Stripe's signed header (HMAC-SHA256 with
  timestamp), Meta WhatsApp (2) via `X-Hub-Signature-256` HMAC-SHA256 compared
  in constant time, Telegram via its secret token header (Telegram has no
  HMAC). Fireflies now also accepts its HMAC-SHA256 `x-hub-signature` (constant
  time); before it only took the raw secret in a header. Support email, Tee
  Tribe orders and lead intake use a shared secret header (fail closed); their
  senders cannot sign today.

## 6. Append-only audit log

`20261372090000_audit_log_append_only.sql`: no edits, deletes or truncate for
anyone (owner and service role included), per tenant hash chain with
`rr_audit_log_verify()`, and audit triggers on POs, approval requests (PO and
payment approvals), GL journals and lines (financial vouchers), client POs,
payroll runs, agreements, sign links and signatures. Quotes, invoices,
payments, expenses and supplier advances were already audited.

## 7. Secrets

- Repo (tracked files) and all 1,347 commits of history: no Supabase JWT, no
  `sb_secret_`, Stripe live, AWS, Google, GitHub, Slack, Anthropic or private
  key. Only fake test fixtures.
- Built site: `npm run scan:bundle -- dist` finds no service_role key. The
  build itself refuses a service_role or `sb_secret_` key.
