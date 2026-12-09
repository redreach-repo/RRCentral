# Apple Shortcuts / Siri — HighMast Business Assistant

JSON API for Alfred’s **Business Assistant** Shortcut: HighMast CRM reads, commercial drafts, and irreversible money/document steps only after spoken confirmation. AI wording stays on-device (Apple Intelligence). Do **not** wire ChatGPT at runtime. CTRM Next and WorshipHub excluded.

**Full commercial API specification** (endpoints, fields, errors, auth investigation, migration notes, prompt): keep a copy in the Project store doc `highmast-shortcuts-commercial-api.md` for this run, and treat this file as the in-repo operator guide.

**Status:** Propose/confirm + commercial extensions in flight. **No production deploy until Alfred explicitly approves.** Apply `20261354090000_shortcuts_confirmations.sql` before irreversible confirms (filename is valid Cursor migration band `202613…`, not calendar month 13 — do not rename if applied).

---

## 1. Base URL

```
https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/apple-shortcuts
```

Secret: existing `MCP_JWT_SECRET`. `verify_jwt = false` — auth is the hashed `hmk_` key via `rr_mcp_resolve_key` (same as `highmast-mcp`).

---

## 2. Authentication

| Header | Value |
|--------|--------|
| `Authorization` | `Bearer hmk_…` (AI connector key — **not** Supabase anon JWT) |
| `Accept` | `application/json` |

**401 unauthorized** usually means: missing Bearer, wrong shape, revoked key, or Shortcut not sending the header. Prefer a **narrow** Shortcuts write key (sales+finance; operations for delivery notes). Do not put Grok Bot “Admin (everything)” on the phone.

Rate limit: 60/min. Audit: `shortcuts.*`.

---

## 3. GET routes

| Path | Purpose |
|------|---------|
| `/` `/health` | Public health |
| `/briefing` | Daily briefing |
| `/customers?q=` `?id=` | Customer lookup |
| `/customers/billing?id=` `?q=` | TRN, address, payment/delivery terms |
| `/payments?overdue_only=` | Outstanding invoices |
| `/quotations?pending_only=` | Quotations |
| `/follow-ups?days_ahead=` | Follow-ups |
| `/performance?year=` | Division revenue (+ GP if permitted) |
| `/documents?type=&q=&reference=&from=&to=` | Document search |
| `/products?q=&division_code=` | Product catalogue / list prices |
| `/customers/lookup?email=&phone=` | Customer by email / phone (normalised) |
| `/quotations/{id}/pdf?format=pdf` | Quote PDF file (fresh when the renderer is set) |
| `/pdf/quote` `/pdf/invoice` `/pdf/delivery-note` | 1-hour signed PDFs from `generated-pdfs` |
| `/pdf/receipt?invoice_id=` | Receipt metadata + HighMast URL (app-rendered; not in bucket) |
| `/actions` | Write catalog |

PDFs require a prior HighMast **Download PDF** so a file exists in storage. Never permanent public URLs.

---

## 4. Writes — always ask Alfred

`POST /actions/propose` → `needs_input` or `needs_confirmation` + `speak` + `confirmation_id` (TTL **3 minutes**) → `POST /actions/confirm` `{ confirmation_id, confirm: true|false }`.

### Actions

| Action | Access | Irreversible |
|--------|--------|--------------|
| `create_customer` | sales | no |
| `create_lead`, `add_timeline_note`, `create_follow_up` | standard | no |
| `create_quote`, `update_quote` | sales | no |
| `finalize_quote`, `mark_quote_sent` | sales | yes |
| `create_invoice`, `update_invoice` | finance | no |
| `finalize_invoice`, `convert_quote_to_invoice`, `record_payment`, `create_credit_note` | finance | yes |
| `create_delivery_note` | operations | no (draft) |
| `finalize_delivery_note` | operations | yes |

**Credit notes:** HighMast has no CN draft — confirm creates the credit note immediately via `rr_mcp_credit_note`.

**Delivery notes:** Draft from finalized quote (qty only); finalize allocates `DN-…` via `rr_allocate_reference`.

**Lines:** `{ "description", "quantity", "unit_price", "discount_percent?" }`.

---

## 4b. Quote shortcut (customer → quote → PDF), added 2026-12-09

Simple routes for the "make a quote from my phone" Shortcut. Same auth, same propose → confirm rule.

| Step | Request | Returns |
|------|---------|---------|
| Look up | `GET /customers/lookup?email=…&phone=…` | `found`, `customer` (`customer_id`), `matches[]` |
| Propose customer | `POST /customers/propose {name, company, phone, email}` | existing customer (no `confirmation_id`) **or** `confirmation_id` + `preview` |
| Propose quote | `POST /quotations/propose {customer_id, item_description, quantity, unit_rate, vat_excluded}` | `confirmation_id` + `preview.totals` (subtotal, VAT, total) |
| Confirm | `POST /confirm {confirmation_id}` (send `confirm:false` to decline) | `quotation_id` or `customer_id` |
| PDF | `GET /quotations/{quotation_id}/pdf?format=pdf` | the PDF file (without `format`: JSON with a 1 hour `signed_url`) |

- Customer propose looks up email and phone (last 9 digits, so `+971 50…`, `050…`, `00971 50…` match) **before** anything else and returns the existing customer instead of a duplicate. Confirm checks again.
- `vat_excluded` true (default): unit rate is before VAT, 5% is added. false: the rate already includes VAT and VAT is taken out of it. `vat_percent` overrides 5. `items: [{description, quantity, unit_rate}]` for more than one item. `finalize: true` also issues the RR number on confirm (irreversible).
- PDF: with `RENDER_PDF_URL` set (the AI connector renderer) the PDF is made fresh, so a brand-new quote has one at once. Draft quotes get a PDF under their `Q-…` draft number.
- **Cost price** is never sent or returned: any field named like `cost`, `margin`, `markup` is dropped from requests (`ignored_fields` says which) and removed from every response.
- **Test mode:** header `X-Shortcuts-Test: true`, or a key switched to *Test: on* in Admin → AI connector (a test key cannot switch it off). Only `create_customer` and `create_quote` run; they save to `shortcuts_sandbox_records`, never to clients or quotations. Test quotes get numbers like `TEST-Q-1A2B3C` and a plain PDF stamped TEST. A test proposal cannot be confirmed live (409), and the other way round.
- SQL: `20261355090000_shortcuts_quote_api.sql` (also needs `20261354090000_shortcuts_confirmations.sql`).

---

## 5. Shortcut wiring (summary)

**Reads:** Get Contents of URL (GET) → Dictionary → Speak / Use Model. Branch on HTTP status before the model.

**Writes:** Build action dictionary → POST propose → if needs_input ask → if needs_confirmation Ask for Confirmation → POST confirm. On 410, propose again.

---

## 6. Architecture limits (do not fake)

- Payment receipt PDF is app-only; Shortcuts returns HighMast `/document/receipt/:id`.
- No server “authorised price” lock — catalogue prices are guidance.
- No auto email/WhatsApp.

---

## 7. Deploy (Alfred)

1. Apply confirmation migration if needed.  
2. Deploy Edge Function `apple-shortcuts`.  
3. Mint narrow keys.  
4. Smoke health + briefing + propose/confirm decline.  
5. No live finance mutation in tests.

---

## 8. Apple Intelligence prompt

> You are Alfred’s Red Reach HighMast assistant on device. Use only API JSON. Never invent money, VAT, RR/DN numbers, or TRNs. Never claim email was sent. For writes: propose → ask Alfred → confirm only after yes. Irreversible steps need clear confirmation. 401 means the Shortcut must send `Authorization: Bearer hmk_…`. PDF links expire in one hour; receipt PDFs open in HighMast.
