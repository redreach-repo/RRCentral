# `apple-shortcuts`

Read-only REST JSON for Alfred’s Siri / Apple Shortcuts **Business Assistant**.

- Auth: `Authorization: Bearer hmk_…` (same AI connector keys as `highmast-mcp`)
- Never uses the service role; member JWT + RLS
- GET only — see repo root `APPLE_SHORTCUTS_INTEGRATION.md`

Deploy only after Alfred’s explicit approval (Actions → Deploy Edge Functions → `apple-shortcuts`).
