# `apple-shortcuts`

REST JSON for Alfred’s Siri / Apple Shortcuts **Business Assistant**.

- Auth: `Authorization: Bearer hmk_…` (`verify_jwt = false`; key checked via `rr_mcp_resolve_key`)
- Never uses the service role; member JWT + RLS
- **Reads:** GET (briefing, customers, billing, documents, products, PDFs, …)
- **Writes:** `POST /actions/propose` → Alfred confirms → `POST /actions/confirm`
- Confirmation anti-replay: migration `20261354090000_shortcuts_confirmations.sql`

See repo root `APPLE_SHORTCUTS_INTEGRATION.md`.

Deploy only after Alfred’s explicit approval.
