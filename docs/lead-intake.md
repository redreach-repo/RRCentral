# Lead intake

One door for new leads: the website contact form, WhatsApp click to chat
links and the AI CRM landing page all go through the `lead-intake` Edge
Function. The rules are in `app/src/lib/leadIntake.ts` (bundled into the
function).

## What happens to a lead

1. The function checks the caller: a server sends the shared
   `LEAD_INTAKE_SECRET` in the `x-lead-secret` header; a browser form first
   asks for a form token (`GET ?form_token=1`) and sends it back with the
   lead. Tokens are good from 3 seconds to 2 hours after they were issued.
   A hidden `website` field that people never fill in catches form bots.
   Browser posts also need a Cloudflare Turnstile pass (see CAPTCHA below).
   lead-intake is the only way in: signed-out visitors have no INSERT on
   `website_inquiries` (migration 20261375090500), and the contact form has
   no direct-insert fallback; if lead-intake refuses, the visitor gets the
   email link.
2. Rate limit (browser posts): 5 per sender in ten minutes, then a global
   breaker of 30 a minute. The sender is checked first, and a sender over its
   own limit never counts towards the global one, so one caller cannot block
   the form for everyone. Counters are the atomic `rr_rate_limit_hit`
   buckets, not row counts. The sender is `cf-connecting-ip` (else the last
   `X-Forwarded-For` entry, which the proxy appends; the first one is
   whatever the browser sent), kept only as a one way hash. WhatsApp clicks
   have their own buckets (20 per sender in ten minutes, 120 a minute). If
   the check cannot run, the post is refused (429). `created_at` is always
   the database clock (migration 20261375090400); a submitted date is ignored.
3. Matching: phone first, then email.
   - AI CRM landing page leads (`pipeline: ai_crm`) match AI CRM account
     contacts. No match: a new AI CRM account (status prospect) and contact.
     The account gets an AI CRM deal at Lead unless it already has an open one.
   - Everything else matches CRM rows (row phones and email, and the
     contacts inside the row). No match: a new CRM Lead. A match gets the
     message added to its notes.
4. Owner: always the same person, or taking turns (round robin), set under
   **Packages and rates → New leads: who gets them**.
5. Every lead is kept in `website_inquiries` with its channel, source and UTM
   values, and shows under **New leads** on the dashboard (7 days) and in the
   daily digest (last day).

## Sending a lead from the landing page (server side)

```
POST https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/lead-intake
x-lead-secret: <LEAD_INTAKE_SECRET>
Content-Type: application/json

{ "name": "Sara", "company": "Clinic LLC", "email": "sara@clinic.ae", "phone": "0501234567",
  "message": "Interested in the AI CRM", "channel": "landing_page", "pipeline": "ai_crm",
  "utm_source": "google", "utm_medium": "cpc", "utm_campaign": "ai-crm-q4",
  "page_url": "https://..." }
```

## WhatsApp click to chat links

Use this link instead of `wa.me` on ads and pages:

```
https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/lead-intake?wa=1&text=Hi%20Red%20Reach&utm_source=instagram&utm_campaign=q4
```

It counts the click with its UTM values and opens WhatsApp on the number set
under **New leads: who gets them** (default 971507008977). A click is not a
lead, because the person has not said who they are yet.

## Setup

1. SQL: run "Wave 3: Lead intake" from the SQL copy page.
2. Secret: Supabase → Edge Functions → Secrets → add `LEAD_INTAKE_SECRET`
   (any long random text; the landing page needs the same value).
3. Deploy: GitHub → Actions → Deploy Edge Functions → Run workflow →
   `lead-intake`.
4. Settings: Packages and rates → New leads: who gets them.

## CAPTCHA (Cloudflare Turnstile)

Chosen by Alfred on 2026-12-28. The check runs in lead-intake only; the
secret stays in Supabase secrets and only the site key reaches the browser
(in the `GET ?form_token=1` answer, so turning it on needs no site rebuild).

`LEAD_CAPTCHA_PROVIDER` must be set on purpose:

| Value | What happens to browser posts |
|---|---|
| `turnstile` (with `LEAD_CAPTCHA_SITE_KEY` and `LEAD_CAPTCHA_SECRET`) | the form shows the widget; a missing, rejected or unverifiable token is refused (403) |
| `none` | no CAPTCHA (form token, honeypot and limits still apply) |
| not set, or anything else | refused (503) and logged, so there is no silent bypass |

Server posts with `x-lead-secret` are not asked for a CAPTCHA.

### Turning it on (not done yet; needs Alfred)

1. Cloudflare dashboard → Turnstile → Add widget. Mode: Managed. Hostnames:
   every site that shows the contact form: `highmast.redreach.ae`,
   `redreach-repo.github.io`, plus `redreach.ae` / `www.redreach.ae` if the
   form is embedded there. Copy the Site key and the Secret key.
2. Supabase → Edge Functions → Secrets: `LEAD_CAPTCHA_PROVIDER=turnstile`,
   `LEAD_CAPTCHA_SITE_KEY=<site key>`, `LEAD_CAPTCHA_SECRET=<secret key>`.
3. Deploy `lead-intake` (Actions → Deploy Edge Functions), then publish the
   site build from the same PR (the form widget and the CSP host
   `https://challenges.cloudflare.com`).
4. Run SQL `20261375090400_website_inquiry_server_clock`, then, once the new
   function and site are live, `20261375090500_website_inquiry_revoke_anon_insert`.
5. Check: open the contact page, the widget shows, a test enquiry arrives
   under New leads.

Without step 2, a deployed lead-intake refuses website form posts (visitors
see the email link). Set `LEAD_CAPTCHA_PROVIDER=none` only as a deliberate,
temporary choice.
