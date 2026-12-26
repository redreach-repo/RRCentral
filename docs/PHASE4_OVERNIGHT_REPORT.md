# HighMast Phase 4 (next level): overnight report

Branch: `feat/highmast-phase-4-complete` (from main at 0f53f12, Visual Pass 3 merged).
One commit per sub-phase. Nothing merged, nothing deployed, no SQL run on live.

## Status

| Part | Status | Commit |
| --- | --- | --- |
| 4A Mobile-first and installable PWA | Done | see git log |
| 4B BYOK AI vault and Copilot | Done | see git log |
| 4C WhatsApp Cloud API, alerts, briefing | Done | see git log |
| 4D Telegram command bot | Done | see git log |
| 4E Integrations Hub, presets, demo, onboarding | Done | see git log |
| 4F Global tax and e-invoicing engine | Done | see git log |

## Morning summary

All six parts (4A to 4F) are built, tested and committed, one commit each, on `feat/highmast-phase-4-complete`.
One draft PR against main. Nothing merged, nothing deployed, no SQL run on live.

Final checks (from `app/`): typecheck, lint, 2233 unit tests in 400 files, build, bundle key scan, em-dash check,
secret scan of the diff: all green. Local Postgres: every migration applied twice (idempotent) and the full SQL
module suite passes, including the new Phase 4 tests (4B, 4C 17 checks, 4D 23, 4E 10, 4F 29). Deno: `deno check` on
every new function, 8 Phase 4 function tests pass. Screenshots at 390, 768 and 1440 px (no phone overflow) are in
the project files under `rr-central/highmast/phase-4/`.

Migrations to run, in order (staging first):
1. `20261366090000_ai_byok_vault.sql` (4B)
2. `20261367090000_whatsapp_cloud.sql` (4C)
3. `20261368090000_telegram_bot.sql` (4D)
4. `20261369090000_tax_einvoicing.sql` (4F)
5. `20261369090100_country_tax_profiles_seed.sql` (4F, the 196 countries)
Optional, demo projects only: `supabase/seed/demo/gcc_group_seed.sql` (needs `set app.demo_seed = 'yes';`).

Edge Functions to deploy (Actions, Deploy Edge Functions): `ai-provider-manage`, `ai-copilot`, `integration-manage`,
`whatsapp-webhook`, `whatsapp-cloud-send`, `morning-briefing`, `telegram-webhook`, and `highmast-mcp` (new read
tool `get_morning_briefing`).

Secrets: new `HM_SECRET_BOX_KEY` (32 random bytes, base64) for sealing tenant keys; `MCP_JWT_SECRET` already exists
and is reused by Telegram. Optional: `HIGHMAST_APP_URL`, `META_GRAPH_VERSION`.

Set-up in the app after deploy: Settings > AI (own key), Settings > WhatsApp (Meta number and webhook), Settings >
Telegram (BotFather token, then Test and register webhook), Settings > Tax and e-invoicing (home country, ASP in
sandbox and dry run).

Not finished or left as follow-ups:
- Live per-line US sales tax quotes from Stripe Tax, Avalara or TaxJar (connection test only today; the engine uses
  the state rate Finance sets).
- E-invoice XML is not digitally signed in the app; ZATCA stamping, NIC IRN and BIR accreditation are the provider's.
- Payment gateway keys per tenant (the Integrations card links to System check).
- Screenshots were taken in local mode, so admin-only cards and live data are not shown.

## Verification checklist

Run after every part, from `app/`: `npm ci && npm run typecheck && npm run lint && npm test && npm run build && npm run scan:bundle -- dist && npm run check:em-dashes`,
plus a scan of every changed file for U+2014 (comments included) and a scan of the diff for key shapes
(Stripe, Anthropic, OpenAI, Google, Slack, Meta, Telegram).

---

## 4A Mobile-first perfection and installable PWA

What was already there (kept): manifest, icons, apple-touch icons, `viewport-fit=cover`,
`apple-mobile-web-app-capable`, a minimal service worker that never touches API traffic,
the phone shell (bottom bar, safe areas, translucent bar with a solid fallback for
`prefers-reduced-transparency`).

Built:
- Phone bar is now Home, Sales Desk, Approvals, My Space, More (`app/src/lib/mobileShell.ts`).
  Tabs a person cannot open (role, Sales lock, hidden pages) are left out, so Staff see Home,
  Approvals, My Space, More. The follow-up reminder badge moved from My Day to Sales Desk.
- Quick-action "+" button (56px, thumb zone, inline end so it mirrors in Arabic) opening a bottom
  sheet: Snap and log expense, Scan business card, Quick timesheet, Add lead, New quote,
  Request leave, Ask AI. Filtered by role and page access.
- Approvals and tasks inbox at `/inbox` (also in the sidebar under Home): pending leave,
  submitted expense claims, money approvals (quotes and payments over the limit), contracts with
  comments or ready to send, and pending AI drafts. Oldest first. Approve and Reject always open a
  confirmation (a note is required to reject); decisions go through the same database functions
  as before (`rr_hr_leave_decide`, claim decide, `approval_requests`, `rr_ai_proposal_decide`).
  Contracts are Open only, because countersigning needs a signature.
- Card views on phones without rewriting every page: the shell labels every table in the main
  area with its column headings (`app/src/lib/mobileCards.ts`), and `app/src/styles/mobile.css`
  lays each row out as a card under 768px (title first, money and dates right aligned and tabular,
  status pill, actions in a row of 44px buttons). Opt out with `data-hm-cards="off"` or
  `data-no-cards`. Tablets and desktop keep the tables unchanged.
- `MobileCardList` component (cards plus a slide-up preview sheet) for phone-first pages, used by
  the inbox.
- Forms: every field is at least 16px on phones (stops iOS zoom), buttons and tabs at least 44px,
  `[data-submit-bar]` / `.hm-sticky-submit` footers stick above the keyboard and home indicator.
- Camera: `CameraCaptureButton` (`accept="image/*" capture="environment"`) on HR documents (Vault
  renewals source). Expense claim receipts already had camera capture. Business cards go through the
  Copilot scanner (4B).
- Offline banner: quiet, dismissible, says changes will not save, shows "Back online" briefly.
- Manifest: shortcuts (Approvals, New quote, Expense claim, My Space), `display_override`, categories.

Checks: zero horizontal overflow on 14 routes at 375, 390 and 430px in light and dark (140 page
loads, before and after). Screenshots at 390, 768 and 1440 in light and dark, before and after:
`/mnt/project-files/rr-central/highmast/phase-4/4a/` (`cards-quotations-390-*.png` shows the table
to card change).

Decisions:
- "Approvals" is the phone tab label (the brief says Approvals/Tasks); the page is "Approvals and tasks".
- The "+" button floats above the bar instead of replacing a tab, so the five tabs stay as briefed.
- Generic card layer instead of hand-written phone views on 11 large pages (Quotes alone is 3,000
  lines): one tested layer covers every list now and any list added later.

---

## 4B Plug-in AI (BYOK vault) and in-app HighMast AI Copilot

Built:
- `tenant_ai_providers` (migration `20261366090000_ai_byok_vault.sql`): OpenAI, Anthropic, Google Gemini,
  xAI Grok, OpenRouter, Custom OpenAI-compatible. Key sealed with AES-256-GCM before it reaches the
  database (`hmgcm:v1:` format, check constraint refuses anything else), tied to the tenant and
  purpose by additional data so a sealed key cannot be copied to another tenant. Admins read
  metadata only: the encrypted column has no SELECT grant at all, and nothing but the
  `ai-provider-manage` Edge Function (service role) can write. Only the last 4 characters are shown.
- `tenant_ai_usage_logs`: who, which channel (app, telegram, whatsapp, mcp, system), feature,
  provider, model, tokens, estimated cost, latency, success. People read their own rows, admins read
  all. Monthly token cap per provider is enforced before every call (`429 cap_reached`).
- Settings > AI providers (`/settings/ai`, admins): add, test connection, rotate, revoke (with
  confirm), default provider, models for fast / reasoning / vision / audio, monthly cap, usage this month.
- Copilot drawer (Sparkles button in the top bar, Cmd/Ctrl+J, and "Ask AI" on the phone "+"):
  Morning briefing, Ask HighMast, Draft (quote, email, follow-up, agreement clause), Clause review,
  Receipt scan, Business card scan, Client dossier, Commitments. Answers cite the in-app pages they
  used; only in-app links are clickable.
- Receipt scan fills a draft expense claim (merchant, date, currency, amount, VAT, TRN check, warnings
  such as VAT not 5%) and opens the claim form: the person still saves and submits it.
  Business card scan fills a draft lead in Quick add. Nothing is saved by the AI.
- Edge Functions: `ai-provider-manage` (admin only) and `ai-copilot` (any signed-in non-viewer).
  Context is read with the caller's own session, so RLS decides what the AI can see; on top of that
  salary, IBAN, Emirates ID, passport, bank, allowance and every encrypted or secret column is
  stripped before anything goes to a provider, for every role.

Decisions:
- Encryption in the Edge Function with a new secret `HM_SECRET_BOX_KEY` (32 random bytes, base64)
  instead of pgsodium: Supabase has deprecated pgsodium for new projects, and this keeps the key out
  of the database entirely. The same box is used for WhatsApp, Telegram and tax provider secrets.
- Model names are suggestions only (editable), because model line-ups change monthly.
- The alert and briefing engine (`app/src/lib/phase4/alerts.ts`) was built here because the
  Copilot briefing needs it; 4C reuses it for proactive alerts and the MCP tool.
- Drafts hand over through one-shot session storage (cleared on read), never local storage.
- Viewers cannot use the Copilot (read-only role, and it costs the tenant tokens).

Owed: secret `HM_SECRET_BOX_KEY`, SQL `20261366090000`, deploy `ai-provider-manage` and `ai-copilot`.

---

## 4C Two-way WhatsApp Business Cloud API, Day-1 wa.me, proactive alerts and MCP briefing

Built:
- Day 1 (no Meta setup): "Send via WhatsApp" on quotes, invoices and delivery notes (existing button) and a new
  "Send via WhatsApp" next to Copy link for agreement sign links. Each share now logs a touchpoint on the client
  timeline ("WhatsApp opened to client (quotation Q-1): ...").
- `tenant_whatsapp_configs` (migration `20261367090000_whatsapp_cloud.sql`): phone_number_id, waba_id, sealed
  access_token, app_secret and webhook_verify_token (AES-256-GCM, refused by the table if not sealed), is_active,
  test status. Owner/Admin read metadata only; the sealed columns have no grant.
- `whatsapp_messages`: tenant_id, client_id, contact_phone, direction, channel (cloud_api or wa_me),
  wa_message_id (unique per tenant, so Meta retries are stored once), template_name, body_text, media, status
  queued/sent/delivered/read/failed, doc link. Trigger `rr_whatsapp_timeline` copies every message to the client
  timeline. Staff read; people can only add wa.me touchpoints for themselves; viewers and AI connector keys see nothing.
- `whatsapp-webhook` (per-tenant URL `?tenant=<id>`): GET answers Meta's challenge with the tenant's verify token;
  POST is refused without a valid `X-Hub-Signature-256` HMAC of the raw body. Stores inbound messages (matched to
  the client by mobile number) and status ticks, which never move backwards (read stays read).
- `whatsapp-cloud-send`: only after Send and Confirm send (`confirm: true`), never by the AI. Free text only inside
  the 24 hour service window, otherwise an approved template. The client must be readable by the sender (RLS).
- `integration-manage`: admin connect, test (Graph API phone number lookup), new verify token, disconnect; plus
  integration status pills for every member (used by the 4E hub). Telegram and tax providers plug in later.
- Screens: Settings > WhatsApp (`/settings/whatsapp`), shared WhatsApp inbox (`/whatsapp`, sidebar under Mail,
  calendar, contacts), WhatsApp panel on the client page Timeline tab with ticks and "Draft reply with AI"
  (fills the box only).
- Alerts: 90/60/30/7-day expiries (visas, Emirates IDs, passports, labour cards, trade licences, insurance,
  service contracts, agreements), overdue invoices by balance and terms, quotes waiting over 5 days. Shown as
  "Coming up" on Approvals and tasks, in the Copilot briefing, through `morning-briefing` (read only) and the new
  read-only MCP tool `get_morning_briefing` (all departments; the member's own RLS decides what is in it).

Decisions:
- The existing `whatsapp-send` function is the ticket reply sender (global Meta secrets), so the tenant send
  function is named `whatsapp-cloud-send` to avoid breaking tickets. `whatsapp-in` stays for tickets too.
- One webhook URL per tenant (`?tenant=`), so each tenant's own app secret signs its own traffic.
- Graph API version defaults to v23.0 (override with the `META_GRAPH_VERSION` secret).
- The verify token is generated by HighMast and shown once; "New verify token" rotates it.
- Inbound media is stored as a Meta media id (`wa-media:<id>`); downloading media is a follow-up.
- "Proactive" means surfaced in the app, Copilot, MCP and Telegram `/briefing` (4D); nothing is pushed to clients.

Owed: SQL `20261367090000`; deploy `integration-manage`, `whatsapp-webhook`, `whatsapp-cloud-send`,
`morning-briefing`, `highmast-mcp`; per tenant, Meta app setup (callback URL and verify token from Settings > WhatsApp).

---

## 4D Telegram command bot

Built:
- `tenant_telegram_bots` (migration `20261368090000_telegram_bot.sql`): sealed `bot_token` and
  `webhook_secret_token`, `bot_username`, `is_active`, webhook and test status. Admins read metadata only.
- `telegram_user_links` (tenant_id, user_id, telegram_user_id, telegram_chat_id, linked_at): made only by pairing,
  never from the app. People see and remove their own link; admins see all.
- Pairing: My Space > Profile > Connect Telegram makes a 6-digit code (`rr_telegram_pair_code()`, 10 minutes,
  one a minute, stored as a SHA-256 hash with the tenant). `/start <code>` (or the t.me deep link) links the chat.
  Five wrong codes in 10 minutes locks pairing for that Telegram account.
- `telegram-webhook` (per-tenant URL): refuses any request without the right `X-Telegram-Bot-Api-Secret-Token`;
  refuses unlinked accounts (logged); private chats only. Linked commands run as that member through a 5-minute
  login token (their role and RLS, aal1, so two-step-only tables stay closed from chat).
  - Workflow 1: quote by text or voice (voice transcribed when the tenant's AI provider has an audio model) to a
    Draft quote with lines, then [Confirm and send PDF] / [Open in HighMast] / [Cancel draft]. Confirm sends a white
    A4 draft quote PDF back to the chat only.
  - Workflow 2: receipt photo to a draft expense claim (photo kept as the receipt in the person's own folder),
    then [Submit for approval] / [Edit in HighMast].
  - Workflow 3: meeting note (text or voice) to the client timeline, then [Create follow-up task].
  - Workflow 4: `/briefing`; `/approvals` for managers with [Approve] / [Reject] on leave, expense claims and quote
    approvals (no self-approval). Every action and decision is in `telegram_action_log` (member and time).
- `hm_tasks`: personal follow-up tasks, shown as "My tasks" on Approvals and tasks.
- Settings > Telegram (`/settings/telegram`): paste token (checked with getMe), Test and register webhook
  (setWebhook with the secret), Test connection (getWebhookInfo), Disconnect (deleteWebhook, unlinks everyone).
- Tests: SQL module test (23 checks); Deno tests with a mocked database and Telegram: wrong secret refused,
  unlinked account refused and logged, staff cannot approve, unknown buttons do nothing, quote PDF renders.

Decisions:
- Chat sessions are aal1 by design: approvals that need two-step sign in answer "open HighMast to decide".
- The Telegram quote stays a Draft (no RR number); issuing it and sending it to the client stay in HighMast.
  The PDF sent back is a clean white A4 draft (pdf-lib); the full letterhead PDF stays the app's Download PDF.
- Cancel draft archives the draft (`deleted_at`), it does not delete it.
- Free questions are pointed to the in-app Copilot rather than answered in chat.
- Login tokens reuse `MCP_JWT_SECRET` (already set for the AI connector).

Owed: SQL `20261368090000`; deploy `telegram-webhook` and `integration-manage`; optional secret
`HIGHMAST_APP_URL` (defaults to https://highmast.redreach.ae) for the Open in HighMast buttons.

---

## 4E Unified Integrations Hub, industry presets, demo tenant and 5-minute onboarding

Built:
- Settings > Integrations (`/settings/integrations`, also in the sidebar under Admin, Company): app-store style cards
  for AI providers, WhatsApp, Telegram, Tax rates, E-invoicing, Payment gateways and Webhooks/API, each with a
  Connected / Not configured / Needs attention pill from `integration-manage` (status only, no secrets).
- Industry presets on Settings > Modules: Trading and supply, Agency or consulting, Apparel and uniforms,
  Services and AMC, Multi-division group. A preset only pre-ticks the switches; nothing changes until Save, the
  core (Home, Sales, Documents, Finance, Clients) is never switched off, and any module can be switched back on.
- GCC multi-division demo: `supabase/seed/demo/gcc_group_seed.sql` creates "Gulf Crest Group (demo)" as its own
  `is_demo` tenant with 4 divisions, 5 clients across the UAE, KSA, Qatar, Oman and Bahrain, quotes, invoices
  (one overdue) and 3 employees (no salaries or bank details). Gated by `set app.demo_seed = 'yes'`, idempotent,
  isolated by tenant (tested). The DEMO banner now also shows inside any `is_demo` workspace on a normal build.
- Home setup checklist for admins: company details, industry preset, invite team, first client, first quote,
  plus optional AI and chat. Progress bar, dismissible (stored as a workspace setting), hides itself when done.

Decisions:
- The demo seed is a gated seed file, not a migration, so it can never land in live data by a deploy.
- Payment gateways link to System check (Stripe secrets are platform secrets today); per-tenant gateway keys are a
  follow-up that can reuse the same sealed-credential pattern.

Owed: nothing new to deploy beyond 4C/4D (`integration-manage`). Optional: run the demo seed in a demo project.

---

## 4F Global 196-country tax and e-invoicing engine

Built:
- `country_tax_profiles`: 196 countries (193 UN members, the Holy See, Palestine, Taiwan), version 1, with currency,
  tax system, standard and reduced rates, tax ID label and pattern, e-invoicing standard (PINT_AE, ZATCA_SA,
  NIC_GST_IN, PEPPOL_BIS_3, BIR_EIS_PH, UBL_2_1), export footnote and effective date. One source table in
  `app/src/lib/phase4/taxCountries.ts`; the seed migration is generated from it (`node scripts/gen-tax-seed.mjs`,
  checked in CI with `--check`).
- Tax engine (`taxEngine.ts`, decimal money, no float rounding): UAE 5%, KSA 15%, UK 20%, Philippines 12%; India
  CGST + SGST within a state and IGST between states (state from the GSTIN); Canada HST (ON, NB, NL, NS, PE), GST plus
  QST (QC) or PST/RST (BC, MB, SK), GST only elsewhere; US uses the state rate Finance sets or marks the document
  "provider required"; cross-border goods are zero-rated exports, B2B services reverse charge (UAE, KSA and India
  zero-rate all exports), with the footnote Finance or an admin can edit in Settings > Tax.
- Snapshot and locks (`20261369090000_tax_einvoicing.sql`): invoices carry `tax_country`, `tax_profile_version` and
  `tax_breakdown`. The snapshot locks with the invoice (an invoice issued before this can take its first snapshot
  once). E-invoice fields (status, UUID, timestamps, ASP log) are written only by the server. A transmitted or
  cleared invoice and its lines freeze at once (no 10-minute grace); cleared stays cleared.
- Credit notes: 1-click "Credit in full" plus a mandatory reason code (seven codes) in the existing credit note
  window; the database refuses a credit note without one and copies the original's e-invoice UUID
  (`original_einvoice_uuid`); `original_invoice_id` mirrors `credits_invoice_id`.
- XML: PINT AE v1 UBL 2.1 invoice and credit note (CustomizationID `urn:peppol:pint:billing-1@ae-1`, TIN endpoint
  `0235`, AED VAT total for other currencies, billing reference and reason on credit notes), Peppol BIS 3.0 export,
  and adapter payloads for ZATCA (UBL), India NIC IRN JSON and BIR EIS JSON.
- Pre-flight validator: TRN `^1\d{12}03$`, 10-digit TIN, Peppol ID `0235:<TIN>`, ISO 4217 currency, AED VAT total,
  VAT categories S/Z/E/O with 5% on S and exemption reasons, line, group and total rounding to the fils, credit note
  original and reason.
- Invoice page: an "XML" button next to Download PDF opens the e-invoice panel (tax breakdown, customer country,
  Download XML or JSON, Check, and Send e-invoice behind Confirm send for managers and admins). The panel shows on
  every invoice when "Show the e-invoice panel" is ticked in Settings > Tax.
- `tenant_compliance_providers`: one tax provider (Stripe Tax, Avalara, TaxJar, custom webhook) and one ASP
  (Storecove, Pagero, ClearTax, Flick, Peppol webhook) per tenant, credentials sealed (AES-256-GCM) with no column
  grant, sandbox and dry run on by default, https-only endpoints (private addresses refused), keys redacted from logs.
- Settings > Tax and e-invoicing (`/settings/tax`): home country and region, US rate, export footnote, providers,
  and the searchable 196-country table. Integrations Hub pills for Tax and E-invoicing now come from the server.

Tests: 21 unit tests (196-country seed, domestic vs export, India, Canada, US, rounding, XML, validator with valid and
invalid TRN/TIN, credit note XML, adapter formats, mocked ASP dry run, transmit, reject with key redaction, private
endpoint refusal). SQL module test `phase4f_tax_einvoicing_test.sql` (29 checks: seed, RLS, sealed credentials,
tenant isolation, snapshot lock, server-only e-invoice fields, frozen transmitted invoice and lines, credit note reason
and UUID link). Deno test for the new actions refusing anonymous callers. Older credit note tests now pass a reason code.

Decisions:
- `country_tax_profiles` is global reference data, not tenant data: read-only to every signed-in person, changed only
  by a new versioned migration. Tenant choices live in `tenant_tax_settings` (tenant isolated).
- Rates are the headline rates known at build time and labelled as a starting point; Finance checks the home country
  before go-live. Live US rates come from a connected tax provider (connection test built; per-line quoting is a
  follow-up).
- No finance role exists, so "Finance" means managers; managers and admins edit tax settings and send e-invoices;
  only admins connect providers.
- The browser builds the document it shows; the server checks it against the stored invoice (number, kind, currency,
  total, issued), checks the seller TRN against company settings, validates again and rebuilds the XML itself before
  sending. It never sends on its own: `confirm: true` from a signed-in person is required.
- XML is not digitally signed here; ZATCA stamping, NIC IRN and BIR accreditation are done by the provider.
- Credit notes made by the AI connector (`rr_mcp_credit_note`) keep the older negative-invoice style and are not
  affected by the new reason rule.

Owed:
- SQL: `20261369090000_tax_einvoicing.sql` then `20261369090100_country_tax_profiles_seed.sql`.
- Redeploy `integration-manage`.
- In the app: Settings > Tax and e-invoicing, set the home country (UAE) and connect the ASP in sandbox and dry run.
