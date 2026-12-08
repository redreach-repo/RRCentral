# `apple-shortcuts`

REST JSON for Alfred’s Siri / Apple Shortcuts **Business Assistant**.

- Auth: `Authorization: Bearer hmk_…` (same AI connector keys as `highmast-mcp`)
- Never uses the service role; member JWT + RLS
- **Reads:** GET routes
- **Writes:** two-stage only — `POST /actions/propose` → Siri asks Alfred → `POST /actions/confirm`
- Irreversible actions (finalize, pay, convert) need confirmation anti-replay migration `20261354090000_shortcuts_confirmations.sql`

See repo root `APPLE_SHORTCUTS_INTEGRATION.md`.

Deploy only after Alfred’s explicit approval (Actions → Deploy Edge Functions → `apple-shortcuts`). Apply the confirmation migration before enabling irreversible writes in production.
