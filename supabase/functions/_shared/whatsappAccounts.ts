// WhatsApp multi number helpers shared by integration-manage, whatsapp-webhook
// and whatsapp-cloud-send: the Graph base URL, the masked metadata columns,
// error scrubbing and Meta app settings. Nothing here returns a secret.

/** Graph API base, e.g. https://graph.facebook.com/v23.0 (META_GRAPH_VERSION, default v23.0). */
export const GRAPH = () => `https://graph.facebook.com/${(Deno.env.get("META_GRAPH_VERSION") || "v23.0").replace(/[^v0-9.]/g, "")}`

/** Every non secret column of tenant_whatsapp_configs (the sealed ones are never selected for a reply). */
export const WA_ACCOUNT_META = [
  "id", "tenant_id", "phone_number_id", "waba_id", "display_phone", "token_last4", "is_active", "last_tested_at",
  "last_test_status", "last_test_message", "last_webhook_at", "created_by", "created_at", "updated_at",
  "scope", "owner_user_id", "connection_method", "onboarding_type", "is_on_biz_app", "platform_type",
  "meta_business_id", "verified_name", "label", "admin_visibility", "contacts_sync_requested_at",
  "history_sync_requested_at", "history_sync_progress", "history_shared", "sync_deadline_at", "status",
  "disconnected_at", "disconnection_reason", "token_expires_at",
].join(", ")

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const META_ID = /^[0-9]{5,30}$/

/** Disconnect reason written when a person disconnects in HighMast (not Meta). */
export const LOCAL_DISCONNECT = "Disconnected in HighMast"

/** Removes anything token shaped from a message before it is stored or returned. */
export function scrub(msg: string): string {
  return String(msg || "")
    .replace(/EAA[A-Za-z0-9]{10,}/g, "[token]")
    .replace(/[0-9]{8,10}:[A-Za-z0-9_-]{30,}/g, "[token]")
    .replace(/(access_token|client_secret|code|pin)=[^&\s]+/gi, "$1=[hidden]")
    .slice(0, 300)
}

export function functionsBase(): string {
  return `${(Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "")}/functions/v1`
}

/** Meta app settings for Embedded Signup and the app level webhook. Null when not configured. */
export function metaApp(): { appId: string; appSecret: string } | null {
  const appId = (Deno.env.get("META_APP_ID") || "").trim()
  const appSecret = (Deno.env.get("META_APP_SECRET") || "").trim()
  if (!/^[0-9]{5,30}$/.test(appId) || !appSecret) return null
  return { appId, appSecret }
}

export type GraphResult = { ok: boolean; status: number; body: Record<string, unknown>; error: string; code: number }

/** One Graph API call with a bearer token. The token never appears in the result. */
export async function graph(path: string, token: string, init: { method?: string; body?: Record<string, unknown> } = {}): Promise<GraphResult> {
  try {
    const r = await fetch(`${GRAPH()}/${path.replace(/^\//, "")}`, {
      method: init.method || "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20000),
    })
    const body = (await r.json().catch(() => ({}))) as Record<string, unknown>
    const err = (body.error || {}) as Record<string, unknown>
    return {
      ok: r.ok,
      status: r.status,
      body,
      error: r.ok ? "" : scrub(String(err.error_user_msg || err.message || `Meta answered ${r.status}`)),
      code: Number(err.code || 0),
    }
  } catch (e) {
    return { ok: false, status: 0, body: {}, error: scrub(e instanceof Error ? e.message : "Could not reach Meta"), code: 0 }
  }
}

// Shapes returned by parseWebhookEvents (app/src/lib/phase4/whatsappCloud.ts,
// bundled as JavaScript, so the types are restated here for the Deno checker).
type WaStatusName = "queued" | "sent" | "delivered" | "read" | "failed"
export type WaWebhookEventsT = {
  messages: { waMessageId: string; from: string; fromUserId: string; name: string; phoneNumberId: string; type: string; text: string; mediaId: string; timestamp: string }[]
  statuses: { waMessageId: string; status: WaStatusName; recipient: string; timestamp: string; error: string; errorCode: number; phoneNumberId: string }[]
  echoes: { phoneNumberId: string; waMessageId: string; kind: "message" | "edit" | "revoke"; originalMessageId: string; from: string; to: string; toUserId: string; type: string; text: string; mediaId: string; timestamp: string }[]
  contacts: { phoneNumberId: string; phoneNumber: string; userId: string; fullName: string; firstName: string; username: string; removed: boolean; timestamp: string }[]
  history: {
    phoneNumberId: string
    displayPhone: string
    phase: string
    chunkOrder: number
    progress: number
    declined: boolean
    messages: { waMessageId: string; direction: "inbound" | "outbound"; contactPhone: string; contactUserId: string; type: string; text: string; mediaId: string; status: WaStatusName; timestamp: string }[]
  }[]
  accountUpdates: { wabaId: string; event: string; ownerBusinessId: string; reason: string; initiatedBy: string }[]
  errors: { phoneNumberId: string; code: number; title: string }[]
}
