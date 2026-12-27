# Phase 1B: account trust, One-Link client portal, Project Room, alerts

Requested by Alfred on 27 Dec 2026. Branch `claude/project-thread-tllgok`.

## What to do after merging (in this order)

1. **SQL** (Supabase, SQL Editor, from the copy page), in order:
   `20261373090000_account_trust.sql`, then `20261373090100_client_links_project_room.sql`,
   then `20261373090200_alert_router.sql`. All three are safe to run again.
2. **Secrets** (Supabase, Edge Functions, Secrets):
   - `CLIENT_LINK_SECRET`: a long random value, at least 32 characters. Changing it ends every client link already sent.
   - `ALERT_CRON_SECRET`: a long random value, used by the schedule in step 4.
   - Optional `ALERT_WA_TEMPLATE` (approved Meta template with one body value, the alert text) and `ALERT_WA_TEMPLATE_LANG` (default `en`). Without a template, WhatsApp alerts are marked skipped and nothing else breaks.
   - Optional `HIGHMAST_APP_URL` (default `https://highmast.redreach.ae`), used for links in alerts.
3. **Deploy** with the Actions workflow "Deploy Edge Functions": `client-link`, `alert-router`, and `manage-auth-user` (changed).
4. **Schedule the alert worker** (SQL Editor, replace the secret):

```sql
select cron.unschedule('rr-alert-router')
  where exists (select 1 from cron.job where jobname = 'rr-alert-router');
select cron.schedule(
  'rr-alert-router',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/alert-router',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'PASTE_ALERT_CRON_SECRET'),
    body := '{}'::jsonb
  );
  $$
);
```

Admins and managers can also press "Send queued alerts now" in Settings, Alerts.

## 1. Enterprise account trust

- **Two step sign in (TOTP, Supabase MFA)**: anyone can set up an authenticator in Settings, Security (QR code or key, then a 6 digit code), and remove it. Admins choose which roles must use it (`tenant_security_settings.two_step_roles`, default admin, Finance and managers, Sales). "Finance" is the manager role; there is no separate finance role. Saving needs an admin who has passed two step sign in, and is audited.
- **Signed-in devices**: list of your sessions (`rr_my_sessions`), sign out one device, all other devices, or everywhere. Each is written to the audit log.
- **Instant offboarding / revoke access** (Settings, Users): one action that turns off the person's company access, stops WhatsApp and Telegram sending (WhatsApp `can_send` off, personal numbers off, Telegram links deleted), signs out every session, revokes AI keys (or hands over through the existing leaver steps if a person is picked), blocks sign-in at Supabase Auth, and writes one `OFFBOARD` audit row with the reason. It refuses self, other companies and the last admin. "Restore access" reverses the block.
- **Audit and compliance log** (Settings and admin, "Audit and compliance"): read-only view of the append-only `audit_log` table (the table is named `audit_log`, not `audit_logs`). Groups: quotes, PO approvals, financial vouchers, e-signatures, role changes, WhatsApp/Telegram permissions, security and offboarding. Filters by person, action and date range; CSV export (with a plain summary column); "Check nothing was changed" runs the hash chain check.

## 2. Client portal, Project Room, alerts

- **One-Link client portal** (`/share#t=...`): links are HMAC-SHA256 signed tokens (`hm1.<payload>.<signature>`) holding the link id, company, client, project and expiry; up to 180 days. Every request re-checks the stored link row: wrong signature or a link that does not match its company, client or project returns **403**; expired or revoked returns **410**. Data is read only for that company, client and project (non-draft quotes, the project's milestone invoices, milestones, updates and files marked "show to client", photos via 10 minute signed URLs). The token sits after `#` so it is never sent to the web server, and the page sets `noindex` and `no-referrer`.
- **Approve and e-sign**: name, optional title and email, typed signature and an agree box. Records signer name, IP, user agent, time and a SHA-256 of the quote in `client_portal_signatures` and an `ESIGN` row in `audit_log`; the quote moves to Accepted. A quote can be signed once.
- **Project Room** (Projects, open a project): client, main quote and site; tabs for Drawings and BOQ (with revision), Site photos (date taken required, grouped by day), Milestones (each linked to its quote and invoice), Updates (progress %, show to client) and Client link (make, copy, send on WhatsApp, see opens, revoke). Files go to the private `project-room` bucket under `<company>/<project>/`.
- **Alerts**: each person picks in-app, WhatsApp, Telegram or email for quote approvals, new client messages and overdue invoices (Settings, Alerts). In-app alerts show at the top of Approvals. One delivery row per person, event and channel (unique key), so the same alert never fires twice; a send that hangs is marked failed, never resent. Sales are never sent overdue invoice or client message alerts.

## 3. Verification (27 Dec 2026)

- `npm run typecheck`, `npm run lint` (0 errors), `npm test` (2,327 tests), `npm run build`: pass.
- SQL suite (all migrations applied twice, every module test, RLS catalog guard): pass. New tests: `account_trust_test` (35 checks), `client_links_project_room_test` (18), `alert_router_test` (19).
- `deno check` on the three functions and `client_link_token_test.ts` (6 tests): pass. Covers tampered token 403, other company/client/project 403, expired or revoked 410.
- 3 sizes (390x844, 768x1024, 1440x900): Project Room (5 tabs) and the client page (3 sections, approve form, 403 and 410 pages) have no sideways scroll and every control is at least 44px tall at all three sizes. Settings, Audit log, Projects and Approvals have no sideways scroll at any size and pass 44px on phone and tablet. On a desktop with a mouse, some older controls on those pages stay 38 to 40px (the Phase 1A rule makes them 44px only on touch screens and narrow windows).
- Screenshots: `/mnt/project-files/rr-central/highmast/phase-1b/`.

## Known limits

- The client page shows quotes and invoices as summaries; full PDFs are still sent from the existing document links.
- Typed signature only on the client page (drawn signatures remain on the agreement signing page).
