# Apple Shortcuts / Siri — HighMast Business Assistant

Read-only JSON API so Alfred can ask Siri (existing **Business Assistant** shortcut) for Red Reach CRM data without opening HighMast. AI wording stays on-device (Apple Intelligence). Do **not** wire ChatGPT. CTRM Next and personal-brand / WorshipHub data are excluded from responses.

**Status:** Implemented in this PR as Edge Function `apple-shortcuts`. **Not deployed to production until Alfred explicitly approves.**

---

## 1. Base URL

After Alfred deploys the function (GitHub → Actions → **Deploy Edge Functions** → `apple-shortcuts`):

```
https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/apple-shortcuts
```

(Use the project URL shown under Admin → AI connector if it differs.)

Requires existing secret `MCP_JWT_SECRET` (same as `highmast-mcp`). No new secrets.

---

## 2. Authentication

Reuse **AI connector** keys (`hmk_…`) from **Admin → AI connector**.

| Header | Value |
|--------|--------|
| `Authorization` | `Bearer hmk_…` |

Recommended setup for Alfred:

1. Settings → Users: ensure a dedicated active member exists (e.g. `shortcuts@redreach.ae`), role **viewer** or **sales**.
2. Admin → AI connector → New key, name `Apple Shortcuts — Alfred`, acts as that member.
3. Copy the key **once**. Store it only in the iOS Shortcut “Get Contents of URL” auth header (or iOS Shortcuts “Ask Each Time” / password field). Never commit it. Never put it in a shared Shortcut Gallery link.
4. Revoke immediately if the phone is lost or the Shortcut is shared by mistake.

Rate limit: **60 calls / minute / key** (same as MCP). Over limit → `429` + `Retry-After`.  
Audit: each route logs `MCP_CALL` with tool name `shortcuts.*`.

Gross profit on `/performance` appears only if the key acts as **manager** or **admin**. Standard MCP keys cannot be manager; admin-scope keys can — only mint one if Alfred wants profit figures on the phone.

---

## 3. Endpoints

All routes are **GET** and return `application/json`.

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/` or `/health` | Public health + route list (no auth) |
| GET | `/briefing` | Daily business briefing |
| GET | `/customers?q=` or `?id=` | Customer lookup |
| GET | `/payments?overdue_only=true` | Outstanding / overdue invoices |
| GET | `/quotations?pending_only=true` | Pending quotations |
| GET | `/follow-ups?days_ahead=7` | Follow-ups due |
| GET | `/performance?year=2026` | Division revenue (+ GP if permitted) |

### Example: briefing

```bash
curl -sS \
  -H "Authorization: Bearer $HIGHMAST_SHORTCUTS_KEY" \
  "$BASE/briefing" | jq .
```

Sample shape:

```json
{
  "as_of": "2026-12-08T11:00:00.000Z",
  "exclusions": { "ctrm_next": true, "worship_church": true, "personal_brand_default": true },
  "overdue_invoices": { "count": 3, "total_by_currency": { "AED": 12000 }, "top": [] },
  "pending_quotations": { "count": 5, "top": [] },
  "follow_ups": { "due_within_days": 7, "count": 4, "due_today_or_overdue": 1, "top": [] },
  "upcoming_deadlines": { "within_days": 7, "top": [] },
  "open_opportunities": { "company_crm": 12, "ai_crm": 4, "note": "CTRM Next opportunities are excluded." }
}
```

### Example: customer lookup

```bash
curl -sS -H "Authorization: Bearer $HIGHMAST_SHORTCUTS_KEY" \
  "$BASE/customers?q=Mass%20Allied"
```

### Example: outstanding payments

```bash
curl -sS -H "Authorization: Bearer $HIGHMAST_SHORTCUTS_KEY" \
  "$BASE/payments?overdue_only=true&limit=20"
```

### Example: performance by division

```bash
curl -sS -H "Authorization: Bearer $HIGHMAST_SHORTCUTS_KEY" \
  "$BASE/performance?year=2026"
```

Sales/viewer keys get `"gross_profit": null` and `"gross_profit_visible": false`.

---

## 4. Exact Apple Shortcuts configuration

1. Open the existing **Business Assistant** shortcut (or duplicate it).
2. Add / keep actions of type **Get Contents of URL**:
   - Method: **GET**
   - URL: `https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/apple-shortcuts/briefing` (swap path for other intents)
   - Headers:
     - `Authorization` = `Bearer hmk_…` (your key)
     - `Accept` = `application/json`
3. Add **Get Dictionary from Input** (the JSON body).
4. Optionally **Get Values for** keys such as `overdue_invoices`, `follow_ups`, then **Speak Text** / hand to Apple Intelligence.

Suggested menu (Choose from Menu) mapping:

| Spoken / menu choice | URL path |
|----------------------|----------|
| Daily briefing | `/briefing` |
| Find a customer | `/customers?q=` + Ask for Text |
| Outstanding payments | `/payments?overdue_only=true` |
| Pending quotes | `/quotations?pending_only=true` |
| Follow-ups | `/follow-ups?days_ahead=7` |
| Division performance | `/performance` |

Use **If** on HTTP status: `401` → “Key invalid or revoked”; `429` → “Too many requests, try again shortly.”

---

## 5. Copy-paste prompts for Apple Intelligence

Paste into the Shortcut’s “Use Model” / Apple Intelligence step after the JSON is in Dictionary form. Keep processing on-device.

**Daily briefing**

> You are Alfred’s Red Reach business assistant. Summarise this JSON briefing in under 90 seconds of speech: overdue invoices (count + top amounts), pending quotations, follow-ups due today or overdue, and upcoming deadlines. Ignore any CTRM or church/WorshipHub fields if present. Do not invent numbers. End with the single most urgent action.

**Customer lookup**

> From this HighMast customer JSON, tell me who they are, status, key contacts, and the latest activity in two short sentences. If `found` is false, say the customer was not found or is outside Red Reach business data.

**Outstanding payments**

> List unpaid or overdue invoices from this JSON: client, reference, amount, currency, days overdue. Lead with the largest overdue balance. No payment advice beyond “chase” wording.

**Pending quotations**

> Summarise pending quotations: client, reference, status, amount, validity. Flag anything expiring within 7 days.

**Follow-ups**

> List follow-ups due or overdue: name, pipeline (company or AI CRM only), next action, due date. Prioritise overdue. Never mention CTRM Next.

**Division performance**

> Summarise revenue by Red Reach division from this JSON. If gross_profit is null, say profit figures are hidden for this key. Do not estimate profit.

---

## 6. Testing instructions

### Automated (this PR)

```bash
cd /path/to/rrcentral
deno test --allow-env --allow-read --allow-net \
  supabase/tests/functions/apple_shortcuts_test.ts \
  supabase/tests/functions/public_functions_test.ts
```

Covers: no service role, no mutations, CTRM/HR tables not queried, filter rules, auth refusals, GET-only, briefing exclusions, GP hidden for sales.

### After Alfred deploys (manual)

1. Create the Shortcuts AI connector key.
2. `curl` health (no auth) → `ok: true`.
3. `curl` `/briefing` with key → JSON briefing; confirm no `ctrm_next` deal lists.
4. `curl` `/customers?q=…` with a known RR client.
5. Revoke the key → `/briefing` returns `401`.
6. Wire one Get Contents of URL action in Shortcuts and run on device.

### What this environment could not test

- Live Supabase production data / real Alfred key (no production deploy; no key minted).
- Actual iOS Shortcuts / Siri utterance on a physical iPhone.
- Apple Intelligence phrasing quality on device.

---

## 7. Security notes (short)

- Read-only: POST/PATCH/DELETE → `405`.
- No service-role client; member JWT + RLS + MCP restrictive policies.
- Excludes CTRM Next pipelines and WorshipHub / `ctrm_prospect` accounts by default.
- Prefer a dedicated key, not the Grok Bot sales key (MCP write tools share the same key space on `highmast-mcp`).
- Production deploy and key creation require Alfred’s explicit approval.
