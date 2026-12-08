# Apple Shortcuts / Siri — HighMast Business Assistant

JSON API so Alfred can ask Siri (**Business Assistant** shortcut) for Red Reach CRM data and, after an explicit spoken confirmation, run commercial writes. AI wording stays on-device (Apple Intelligence). Do **not** wire ChatGPT. CTRM Next and personal-brand / WorshipHub data are excluded.

**Status:** Read routes live; write routes (propose → confirm) land in this PR. **Do not deploy to production until Alfred explicitly approves.** Apply migration `20261354090000_shortcuts_confirmations.sql` before irreversible confirms in prod.

---

## 1. Base URL

After Alfred deploys the function (GitHub → Actions → **Deploy Edge Functions** → `apple-shortcuts`):

```
https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/apple-shortcuts
```

Requires existing secret `MCP_JWT_SECRET` (same as `highmast-mcp`). No new secrets.

---

## 2. Authentication

Reuse **AI connector** keys (`hmk_…`) from **Admin → AI connector**.

| Header | Value |
|--------|--------|
| `Authorization` | `Bearer hmk_…` |

Recommended setup:

1. **Read key** — viewer/sales standard key for GETs (e.g. `Apple Shortcuts — Alfred`).
2. **Write key** (optional, separate) — admin-scope with **sales** and/or **finance** departments only. Used for quote/invoice/payment confirms. Never mint HR/payroll on the phone.
3. Store keys only in the iOS Shortcut auth header. Never commit. Revoke if the phone is lost.

Rate limit: **60 calls / minute / key**. Audit: `shortcuts.*` via `rr_mcp_log_call`.

Gross profit on `/performance` only if the key acts as **manager** or **admin**.

---

## 3. Read endpoints (GET)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/` or `/health` | Public health + route list (no auth) |
| GET | `/briefing` | Daily business briefing |
| GET | `/customers?q=` or `?id=` | Customer lookup |
| GET | `/payments?overdue_only=true` | Outstanding / overdue invoices |
| GET | `/quotations?pending_only=true` | Pending quotations |
| GET | `/follow-ups?days_ahead=7` | Follow-ups due |
| GET | `/performance?year=2026` | Division revenue (+ GP if permitted) |
| GET | `/actions` | Write action catalog + whether this key may run each |

---

## 4. Write flow (always ask Alfred)

**Nothing is written on propose.** Every mutation is:

1. Shortcut (or Apple Intelligence) gathers intent → `POST /actions/propose` with `{ "action": "…", …fields }`.
2. API returns either:
   - `needs_input: true` + `questions[]` + `speak` → Siri asks Alfred for the missing detail, then propose again; or
   - `needs_confirmation: true` + `speak` + `confirmation_id` + `preview` → **Siri asks Alfred to confirm**.
3. If Alfred says **yes** → `POST /actions/confirm` with `{ "confirmation_id": "…", "confirm": true }` within **3 minutes**.
4. If Alfred says **no** → `confirm: false` (or discard the token). Nothing is written.

Irreversible actions (`finalize_quote`, `mark_quote_sent`, `convert_quote_to_invoice`, `finalize_invoice`, `record_payment`) always use stronger wording in `speak` and require the confirmation anti-replay table (migration above). Soft CRM actions (`create_lead`, `add_timeline_note`, `create_follow_up`) still require the same propose → confirm handshake.

**Never auto-email or WhatsApp.** `mark_quote_sent` only flips status.

### Actions

| Action | Access | Irreversible |
|--------|--------|--------------|
| `create_lead` | standard key | no |
| `add_timeline_note` | standard key | no |
| `create_follow_up` | standard key | no |
| `create_quote` | admin + sales/finance | no (draft) |
| `finalize_quote` | admin + sales/finance | **yes** |
| `mark_quote_sent` | admin + sales/finance | **yes** (status) |
| `create_invoice` | admin + finance | no (draft) |
| `finalize_invoice` | admin + finance | **yes** |
| `convert_quote_to_invoice` | admin + finance | **yes** |
| `record_payment` | admin + finance | **yes** |

### Example: propose a draft quote

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $HIGHMAST_SHORTCUTS_WRITE_KEY" \
  -H "Content-Type: application/json" \
  "$BASE/actions/propose" \
  -d '{
    "action": "create_quote",
    "client": "Mass Allied",
    "division_code": "01",
    "lines": [{"description": "Uniforms", "quantity": 10, "unit_price": 100}]
  }'
```

Response includes `speak`, `preview.estimated_totals`, and `confirmation_id`.

### Example: Alfred says yes

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $HIGHMAST_SHORTCUTS_WRITE_KEY" \
  -H "Content-Type: application/json" \
  "$BASE/actions/confirm" \
  -d '{"confirmation_id":"<token from propose>","confirm":true}'
```

---

## 5. Exact Apple Shortcuts configuration

### Reads

1. **Get Contents of URL** — Method **GET**, path e.g. `/briefing`, headers `Authorization` + `Accept: application/json`.
2. **Get Dictionary from Input** → Speak / Use Model.

| Spoken / menu choice | URL path |
|----------------------|----------|
| Daily briefing | `/briefing` |
| Find a customer | `/customers?q=` + Ask for Text |
| Outstanding payments | `/payments?overdue_only=true` |
| Pending quotes | `/quotations?pending_only=true` |
| Follow-ups | `/follow-ups?days_ahead=7` |
| Division performance | `/performance` |

### Writes (confirmation loop)

1. Build a Dictionary for the intended `action` + fields (from Ask for Input / Model).
2. **Get Contents of URL** — Method **POST**, URL `…/actions/propose`, body = that Dictionary (JSON).
3. If `needs_input` → Speak `speak`, Ask for Input, merge answers, propose again.
4. If `needs_confirmation` → Speak `speak`, **Ask for Confirmation** (“Do you want me to go ahead?”).
5. If Yes → POST `…/actions/confirm` with `confirmation_id` from step 2 and `confirm: true`.
6. Speak the result (quote number, `highmast_url`, errors). On `401`/`410`, tell Alfred the confirmation expired and to ask again.

Use **If** on HTTP status: `401` → key/confirm invalid; `403` → wrong key departments; `409` → confirmation already used; `410` → expired; `429` → rate limit; `503` → migration/not ready.

---

## 6. Copy-paste prompts for Apple Intelligence

Keep processing on-device. For writes, the model must **never** invent VAT, totals, or RR numbers — only relay API `speak` / `preview` / `result`.

**Daily briefing** (unchanged intent)

> You are Alfred’s Red Reach business assistant. Summarise this JSON briefing in under 90 seconds… Do not invent numbers.

**Write propose response**

> Read this HighMast Shortcuts JSON. If needs_input is true, ask Alfred each question in `questions` plainly. If needs_confirmation is true, read `speak` aloud and wait for his yes/no — do not claim the write already happened. Never invent totals; use `preview` only.

**Write confirm response**

> Tell Alfred what HighMast did using `result` only. Mention `highmast_url` if present. If error, say so and stop.

---

## 7. Testing instructions

### Automated

```bash
cd /path/to/rrcentral
deno test --allow-env --allow-read --allow-net \
  supabase/tests/functions/apple_shortcuts_test.ts \
  supabase/tests/functions/public_functions_test.ts
```

### After Alfred deploys (manual)

1. Apply confirmation migration; deploy `apple-shortcuts`.
2. Mint read (+ optional write) keys.
3. `curl` health → `confirmation_required: true`.
4. Smoke GET `/briefing`.
5. Propose `create_lead` → confirm false → nothing created; confirm true → lead exists.
6. Propose irreversible action without write-key departments → `403`.
7. **No production deploy without Alfred’s OK.**

### What this environment could not test

- Live production data / real Alfred keys.
- Physical iPhone Siri confirmation UX.

---

## 8. Security notes

- Writes never run on a single POST; confirmation JWT is keyed to the issuing `keyId`, TTL 3 minutes, one-shot via `shortcuts_confirmations`.
- No service-role client; member JWT + RLS + MCP restrictive policies; commercial docs go through `rr_mcp_*` RPCs.
- Excludes CTRM Next / WorshipHub; no auto email/WhatsApp.
- Prefer separate read vs write keys.
- Production deploy, migration apply, and key creation require Alfred’s explicit approval.
