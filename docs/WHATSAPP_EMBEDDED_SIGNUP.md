# WhatsApp: several numbers, Embedded Signup and Coexistence

This upgrades the Phase 4C WhatsApp Business Cloud API from "one number per
workspace, pasted by hand" to:

- several WhatsApp Business numbers per workspace (Red Reach today, any other
  tenant later), each one either a **company number** or a **personal number**
  (a person's own WhatsApp Business number);
- a one click **Connect WhatsApp** button (Meta Embedded Signup v4) instead of
  pasting tokens;
- **Coexistence**: a number that is already used in the WhatsApp Business app
  keeps working on the phone, and chats sync both ways into HighMast;
- the old manual form, kept under **Advanced / Manual credentials**, so Meta's
  test number still works before App Review finishes.

The old support ticket functions (`whatsapp-in`, `whatsapp-send`) are not part
of this and are unchanged.

## What changed

| Part | File |
| --- | --- |
| Database | `supabase/migrations/20261370090000_whatsapp_multi_account.sql` |
| Webhook parser (echoes, contacts, history, account updates) | `app/src/lib/phase4/whatsappCloud.ts` (bundled into `supabase/functions/_shared/phase4.bundle.js`) |
| Connect, list, rename, members, test, disconnect, sync | `supabase/functions/integration-manage/whatsapp.ts` |
| One app level webhook, routed by phone number id | `supabase/functions/whatsapp-webhook/index.ts` |
| Send from the thread's own number | `supabase/functions/whatsapp-cloud-send/index.ts` |
| Connect button (Facebook JS SDK) | `app/src/components/whatsapp/ConnectWhatsAppButton.tsx` |
| Settings | `app/src/pages/phase4/WhatsAppSettingsPage.tsx` |
| Inbox and client page panel | `app/src/pages/phase4/WhatsAppInboxPage.tsx`, `app/src/components/whatsapp/WhatsAppPanel.tsx` |
| Tests | `supabase/tests/modules/whatsapp_multi_account_test.sql`, `app/src/lib/phase4/whatsappEvents.test.ts`, `supabase/tests/functions/phase4_functions_test.ts` |

## Who sees and does what

| | Company number | Personal number |
| --- | --- | --- |
| Connect | Admins | Its owner (any member who is not a viewer) |
| Read chats | Admins; all staff when nobody is assigned; otherwise only the people assigned | Its owner; admins only if the owner turns on "Let admins read these chats" |
| Send | Admins; assigned people with "Can send"; all staff when nobody is assigned | Only its owner |
| Rename, test, disconnect | Admins | Its owner |
| Viewers | Nothing | Nothing |

The database enforces this (`rr_wa_can_read_account`, `rr_wa_can_use_account`),
so the inbox, the client page and the send function all follow the same rule.
Tokens, app secrets, verify tokens and registration PINs are sealed with
`HM_SECRET_BOX_KEY` and have no read grant for anyone signed in, admins included.
The AI connector reads none of it. Nothing is ever sent automatically.

Decisions worth knowing:

- **A personal number goes with its owner.** `owner_user_id` uses
  `on delete cascade`: deleting a person deletes their personal number row
  (company numbers have no owner, so they are never touched). Their messages
  are kept with no number attached and only admins can read them. People are
  normally deactivated, not deleted, and a deactivated person reads nothing.
- **Disconnect keeps the row.** Disconnecting deletes the sealed token (and app
  secret, verify token and PIN) but keeps the number and its conversations, so
  history stays readable and the number can be reconnected.
- **One number, one workspace.** `phone_number_id` stays globally unique. A
  number connected in another workspace is refused with "This WhatsApp number is
  already connected to another workspace".
- **History does not flood timelines.** Imported history is stored with
  `is_history = true` and the timeline trigger skips it. The 24 hour reply
  window uses each message's original time, so old history never opens it.

## Settings owed (Alfred, after merge)

### SQL

Run `supabase/migrations/20261370090000_whatsapp_multi_account.sql` on live
(copy page). Safe to run twice. Existing rows become a manual company number
and their Cloud API messages are linked to it.

### Edge Function secrets (Supabase, Edge Functions, Secrets)

| Secret | What |
| --- | --- |
| `META_APP_ID` | The Red Reach Meta app id (4313895672234549) |
| `META_APP_SECRET` | The Meta app secret. Signs every Tech Provider webhook and exchanges the signup code |
| `META_WEBHOOK_VERIFY_TOKEN` | Any long random text. Paste the same text in the Meta app webhook settings |
| `HM_SECRET_BOX_KEY` | Already set |
| `META_GRAPH_VERSION` | Optional, default `v23.0` |

### GitHub Pages build variables (public, not secret)

GitHub, the repository, Settings, Secrets and variables, Actions, **Variables**
tab (not Secrets; the Pages build reads them in `.github/workflows/pages.yml`):
`VITE_META_APP_ID` (4313895672234549) and
`VITE_META_EMBEDDED_SIGNUP_CONFIG_ID` (the Facebook Login for Business
configuration id). Optional `VITE_META_GRAPH_VERSION`. Without the first two,
the Connect button is hidden and the page says "Embedded Signup is not
configured yet"; the manual accordion still works. Re-run the Pages deploy
after adding them.

### Deploy

Actions, "Deploy Edge Functions": `integration-manage`, `whatsapp-webhook`,
`whatsapp-cloud-send`.

### Meta dashboard (developers.facebook.com, the Red Reach app)

1. App is a Tech Provider; Business Verification and App Review in progress.
   Until App Review is approved, only app admins, developers and testers can
   finish Embedded Signup.
2. Facebook Login for Business, Settings: Client OAuth login, Web OAuth login,
   Enforce HTTPS, Embedded Browser OAuth Login, Use Strict Mode for redirect
   URIs, Login with the JavaScript SDK: all Yes.
3. Allowed Domains for the JavaScript SDK and Valid OAuth Redirect URIs:
   `https://highmast.redreach.ae` and `https://redreach-repo.github.io`
   (plus `http://localhost` only if Meta allows it for testing).
4. Facebook Login for Business, Configurations: create a WhatsApp Embedded
   Signup configuration (login variation for WhatsApp, token expiry as chosen,
   assets WhatsApp accounts, permissions `whatsapp_business_management` and
   `whatsapp_business_messaging`). Its id is `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID`.
5. WhatsApp, Configuration, Webhook: Callback URL
   `https://<project>.supabase.co/functions/v1/whatsapp-webhook` (no
   `?tenant=`), Verify token = `META_WEBHOOK_VERIFY_TOKEN`. Subscribe the fields
   `messages`, `account_update`, `history`, `smb_app_state_sync`,
   `smb_message_echoes`.

## How Embedded Signup works here

1. The person presses "Connect a company number" (admins) or "Connect my
   WhatsApp Business number". The browser opens Meta's popup straight from the
   click and, at the same time, asks `integration-manage` for a one time state
   (`whatsapp_signup_start`). Only its SHA-256 hash is stored, for 10 minutes,
   bound to that person and workspace.
2. Meta posts the session info (`WA_EMBEDDED_SIGNUP`: `FINISH`,
   `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, `CANCEL` or `ERROR`) from
   `https://www.facebook.com` or `https://web.facebook.com` only, and
   `FB.login` returns a code that is valid for 5 minutes.
3. `whatsapp_signup_complete` checks the state (theirs, not expired, not used,
   then marks it used), exchanges the code server to server with
   `META_APP_SECRET`, reads the number, subscribes the app to the WABA,
   registers Cloud API numbers with a server generated PIN (sealed; never for
   Coexistence numbers), stores the sealed token, and for Coexistence starts the
   contacts and history sync straight away (Meta allows each once, within 24
   hours). If Meta returned a WABA with several numbers and no number id, the
   person picks one; the token waits sealed on the signup session meanwhile.

## Manual check after merge and deploy

1. The old number still shows in Settings, WhatsApp as a Company number
   (Manual), and old conversations still appear in the inbox.
2. Advanced / Manual credentials: save Meta's test number (Phone number ID
   1428683443668093, WABA ID 1440066341130181) with its test token and app
   secret; Test connection succeeds; the old `?tenant=` webhook still verifies.
3. Connect a company number with Embedded Signup; the card shows "Embedded Signup".
4. Coexistence: connect +971 50 700 8977 from the WhatsApp Business app flow;
   the card shows "Phone app sync"; contacts and history arrive; a reply sent
   from the phone appears in HighMast as "Sent from WhatsApp Business app".
5. A second Red Reach user connects their own number; they see it under "My
   number"; other staff do not see its chats unless the owner allows admins.
6. A second tenant connects its own number and sees none of Red Reach's.
7. A reply from the inbox goes out from the thread's own business number.
8. Disconnect on the phone (Settings, Account, Business Platform) marks the
   card disconnected and keeps conversations.

## Known limits

- A number that was disconnected in one workspace stays reserved to it (the
  row is kept for its history). Moving it to another workspace needs that row
  removed first.
- Contacts that use a WhatsApp username (no phone number) can be read but not
  replied to from HighMast yet; reply from the phone app.
- Media is stored as a Meta media id (`wa-media:<id>`), as before; downloading
  media into HighMast is not part of this change.
