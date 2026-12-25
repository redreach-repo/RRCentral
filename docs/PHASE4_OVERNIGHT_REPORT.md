# HighMast Phase 4 (next level): overnight report

Branch: `feat/highmast-phase-4-complete` (from main at 0f53f12, Visual Pass 3 merged).
One commit per sub-phase. Nothing merged, nothing deployed, no SQL run on live.

## Status

| Part | Status | Commit |
| --- | --- | --- |
| 4A Mobile-first and installable PWA | Done | see git log |
| 4B BYOK AI vault and Copilot | In progress | |
| 4C WhatsApp Cloud API, alerts, briefing | Not started | |
| 4D Telegram command bot | Not started | |
| 4E Integrations Hub, presets, demo, onboarding | Not started | |
| 4F Global tax and e-invoicing engine | Not started | |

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
