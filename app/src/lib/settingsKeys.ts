/**
 * app_settings is unique per (tenant_id, key) since the multi-tenant SQL
 * (20261375090000). Upserts name both columns; tenant_id itself is filled in by
 * the database (the signed in member's own workspace), never by the browser.
 */
export const APP_SETTINGS_CONFLICT = 'tenant_id,key'
