# HighMast Field Handover

One phone-first engine for **samples**, **delivery notes** and **returns / pickups**: the client signs on the phone screen, photos are compressed on the phone and go straight to private Supabase Storage, drivers get a single-use Drop-Off Link, and the client gets an interactive signed receipt by email or WhatsApp.

## Zero Vercel impact

- Photos and signatures upload **from the browser straight to the private `handover-media` bucket**. Staff use their own session; drivers use one-time signed upload URLs. Nothing goes through Vercel.
- Receipts are **branded HTML emails** sent by the `field-handover` Edge Function through HighMast's existing email backend, which is **Zoho Mail** (`_shared/zohoMail.ts`). There is no Resend in this codebase. No PDF renderer is called: the emailed link opens the signed receipt web page, which has **Print / Save as PDF** (the browser's own).

## Owed setup (Alfred)

1. **SQL**: run `supabase/migrations/20261374090000_field_handover.sql` on the live database (copy page, or the SQL editor). Safe to run twice.
2. **Deploy** with the Actions workflow *Deploy Edge Functions*: `field-handover` (new) and `alert-router` (now also scans overdue samples).
3. **Zoho Mail** must be connected (Settings) for receipt emails. Without it, WhatsApp and Copy link still work.
4. Optional Supabase secret `HIGHMAST_APP_URL` if the app is not at `https://highmast.redreach.ae` (used in links the server makes).
5. Optional app setting `handoverAutoEmail = no` stops the automatic receipt email after a driver drop-off.

## What was added

| Area | Where |
| --- | --- |
| SQL: samples, items, auto status, SMP codes, handover tokens (hashed), DN columns, private bucket + policies, alerts | `supabase/migrations/20261374090000_field_handover.sql` |
| DB tests (39 checks: rollups, overdue, held not nagging, RLS by role, token single use + expiry, path checks, client action) | `supabase/tests/modules/field_handover_test.sql` |
| Server: receipt email, receipt link, AI helpers, driver view/upload/submit, receipt page, client action | `supabase/functions/field-handover/` |
| Shared logic (status, overdue, money on the street, WhatsApp texts, tokens, receipt email HTML, held adjustment) | `app/src/lib/handover/fieldHandover.ts` + tests |
| Phone helpers: compression, IndexedDB retry, GPS, storage, save | `app/src/lib/handover/*.ts` |
| Signature pad, Hand Phone to Client lock screen, photo capture, steppers, bottom action bar, sheets, banner, My Day panel, badge | `app/src/components/handover/` |
| Samples tracker `/samples` | `app/src/pages/SamplesPage.tsx` |
| Deliver and Sign `/field/deliver/:id` | `app/src/pages/DeliverSignPage.tsx` |
| Public Drop-Off `/dropoff#t=` and Magic Receipt `/receipt#t=` | `DropOffPage.tsx`, `MagicReceiptPage.tsx` |
| Wiring | `App.tsx`, `nav.ts` (Samples under Delivery), `DeliveryNoteRowActions` (Deliver & Sign), `DeliveryNotesPage` + `InvoicesPage` (held-sample banner), `QuotationsPage` + `InvoicesPage` (`?fromSample=`), `CrmPage` (My Day panel, Samples out badge), `ClientPage` (Samples out badge), `alert-router`, `zohoMail.ts` (HTML + CC) |

Create Delivery Note from an approved quotation and from a Client PO already existed (Quotations `?dn=1`, Client PO Deliveries). Delivery notes made that way get **Deliver & Sign** from the row actions.

## Links

- **Driver Drop-Off Link**: single use, 48 hours. Only its SHA-256 is stored. Used or expired links show a clear message (HTTP 410).
- **Client receipt link**: 90 days, can be opened many times. For samples still out, it shows **Approve & Request Quote** and **Ready for Pickup**, which alert admins, managers and the salesperson.

## iPhone field test checklist

1. Add HighMast to the Home Screen (Share, Add to Home Screen) and open it from the icon.
2. Samples: tap **+ Log Sample**, pick a client chip, add 2 items with the steppers, snap a photo (check it uploads fast on 4G).
3. **Hand Phone to Client**: rotate to landscape and back while signing; the strokes stay. Try the back swipe: it stays locked. Exit needs a 1.5 s press.
4. Turn on Airplane mode just before **Confirm & Sign**: you get *Connection lost - Retry Save*. Turn it off, tap Retry: saved without signing again.
5. **Email Receipt** with CC on: check the email on the phone (images, button) and open the receipt; tap **Print / Save as PDF**.
6. **Save & Share Drop-Off Link** to WhatsApp, open it in Safari logged out: no prices; photo, name, sign, submit. Open the link again: *already used*.
7. On the receipt link tap **Ready for Pickup**: the alert reaches you (Telegram / WhatsApp / email per your alert settings).
8. Open the sample, set Held 1, Returned the rest, save: status Held for Order, no overdue nag.
9. New delivery note for the same client: the held-sample banner appears; **Deduct from this delivery**.
10. Delivery notes, row **Deliver & Sign**: sign, then **Create Invoice** opens the invoice prefilled.
11. My Day (CRM): an overdue sample shows with **Sales Check-in** and **Pickup Reminder** WhatsApp buttons.
