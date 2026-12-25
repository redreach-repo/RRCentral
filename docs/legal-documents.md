# Contracts vault & NDA e-sign

RR Central stores NDAs (and later other contracts) per CRM company, generates
them from a lawyer-approved template, sends a private sign link, and files the
signed PDF to Google Drive + Customer files automatically.

## One-time setup

1. Run `supabase/migrations/20261206120000_legal_documents.sql` in the Supabase SQL editor.
2. Deploy the edge function: **Actions → Deploy Edge Functions → `legal-sign`**.
3. Open **NDA template** in the menu, review the starter wording, send a sample PDF to your lawyer, then **Mark approved by lawyer**.
4. Connect Google Drive in Settings (same as Customer files) so signed PDFs auto-file.

## Day-to-day

1. Open a company in **CRM Pipeline** → **Contracts** tab.
2. Choose the signatory → **New NDA**.
3. **Send for signature** → copy the link and send it (WhatsApp / email).
4. Client opens `/sign#…`, reads the PDF, draws a signature, submits.
5. Status becomes **Signed**. When Drive is connected, the PDF lands in the client folder and under Customer files → **Contracts & NDAs**.

## Notes

- Sign links use the same token pattern as quote accept (hash only stored; token after `#`).
- Unsigned PDFs from an unapproved template are marked DRAFT — do not send those for real signature.
- If Drive is not connected, the signature is still stored in RR Central; you can file the PDF later.
- **Compliance:** The canvas signature is an **electronic signing record / assent capture**, not a UAE Qualified E-Signature (QES) or Advanced E-Signature under Decree-Law 46/2021. See `docs/COMPLIANCE_NOTES.md` § E-sign and `docs/M5_CONTRACTS_ESIGN.md`. Do not describe it as “same as handwritten” or “qualified”.

## Phase 2C: better signing (migration 20261360090000)

What changes for the signer (no account, works on a phone):

- They type their name and email, then **draw** a signature or **type** it in
  a script style (Script, Italic or Formal; system fonts, nothing downloaded).
- The page shows the reference, when the link stops working (Dubai time) and
  a box for a question or change before signing.
- A **comments link** (vault: **Send for comments**, only on drafts) shows
  the PDF and a comment form, and cannot be used to sign. Comments land in the
  agreement's Comments tab as counterparty comments (30 a day per document).

What is recorded when they sign: name, email, method (drawn or typed), IP,
browser, time stored in UTC and shown in Dubai time, the SHA-256 of the PDF as
sent, and the SHA-256 of the final signed PDF. Signature rows cannot be edited
or deleted from the app.

The signed PDF gets a signature page plus a **Completion Certificate** page
listing all of the above and the assent note. Staff can open **Signing record**
on a vault row and use **Check a copy** to compare any PDF with the stored
hash: a changed file will not match.

**Countersign** (managers and admins, after the counterparty signs): draw,
type or use a saved signature. A saved signature is stored encrypted
(`rr_fle_encrypt`), only for the person who saved it, only with two step sign
in, never through the AI connector, and it is never offered to external
signers. The function reads it with the service role only.

Emails: the signed copy goes to both sides through the existing Zoho Mail
function (when connected). The mailer cannot attach files, so the counterparty
gets their own link (which now opens the signed copy) and staff get the Google
Drive link. Reminders never include the link, because tokens are stored hashed
only; they ask the signer to use the link in the original message.

### Reminders

Day 3 and day 7 after sending, and 2 days before the link expires (change the
days in `agreement_settings`). Each reminder is claimed in
`legal_sign_reminders` before sending, so it never goes twice, and the outcome
(sent, failed, skipped) is logged.

Setup, after the SQL has run:

1. Supabase, Edge Functions, Secrets: add `LEGAL_SIGN_CRON_SECRET` (any long
   random value). `APP_URL` is optional (defaults to https://highmast.redreach.ae).
2. Redeploy `legal-sign` (Actions, Deploy Edge Functions, `legal-sign`).
3. SQL Editor, replace `PASTE_THE_SAME_SECRET`, run:

```sql
select cron.unschedule('rr-legal-sign-reminders')
  where exists (select 1 from cron.job where jobname = 'rr-legal-sign-reminders');
select cron.schedule(
  'rr-legal-sign-reminders',
  '0 5 * * *',
  $$
  select net.http_post(
    url := 'https://pszjylxrpvlumldtptrr.supabase.co/functions/v1/legal-sign',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'PASTE_THE_SAME_SECRET'),
    body := '{"action":"remind"}'::jsonb
  );
  $$
);
```

05:00 UTC is 09:00 in Dubai. To stop it: `select cron.unschedule('rr-legal-sign-reminders');`

Before the SQL runs, the new page still works with the old function and the
old function still works with the new page: the extra fields are ignored and
**Send for comments** says the SQL is needed.

Legal note: drawn, typed and saved signatures are electronic assent capture,
not a UAE Qualified or Advanced Electronic Signature under Federal Decree-Law
No. 46 of 2021. The TDRA QTSP scaffold in `app/src/lib/esign/` stays for later.
