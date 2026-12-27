// Every Edge Function with verify_jwt = false in supabase/config.toml must
// check its caller itself. Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/
//
// 1. Static: each such function is listed in GUARDS below and its code holds
//    that guard. A new public function without an entry here fails CI.
// 2. Behaviour: the functions are loaded with Deno.serve stubbed out and
//    called with no secret, a wrong secret or no signature. They must refuse.
import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
const read = (path: string) => Deno.readTextFile(new URL(path, ROOT))

/** How each public function checks its caller, and the code that proves it. */
const GUARDS: Record<string, { kind: string; pattern: RegExp }> = {
  "usage-import": { kind: "cron secret or manager JWT", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*rr_is_manager_or_admin/ },
  "daily-digest": { kind: "cron secret or manager JWT", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*rr_is_manager_or_admin/ },
  "watchdog": { kind: "cron secret or manager JWT", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*rr_is_manager_or_admin/ },
  "contract-invoices": { kind: "cron secret or manager JWT", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*rr_is_manager_or_admin/ },
  "client-portal": { kind: "hashed link token", pattern: /isPortalToken\(token\)[\s\S]*token_hash[\s\S]*portalAccessState/ },
  "outreach-unsubscribe": { kind: "hashed link token (hash checked in the database)", pattern: /isUnsubscribeToken\(token\)[\s\S]*rr_outreach_unsubscribe/ },
  "quote-accept": { kind: "hashed link token", pattern: /isAcceptToken\(token\)[\s\S]*token_hash[\s\S]*acceptLinkState/ },
  "legal-sign": { kind: "hashed link token", pattern: /isLegalSignToken\(token\)[\s\S]*token_hash[\s\S]*legalSignLinkState/ },
  "ai-assist": { kind: "signed in user (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)/ },
  "whatsapp-in": { kind: "Meta signature", pattern: /if \(!appSecret\)[\s\S]*validSignature\(raw, req\.headers\.get\("x-hub-signature-256"\)/ },
  "whatsapp-send": { kind: "signed in user (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)/ },
  "fireflies-fetch": { kind: "signed in user (JWT read in code) who can write the account", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_can_write_account/ },
  "mail-inbox": { kind: "signed state from Zoho, signed in admin, manager or sales (JWT read in code) for the rest", pattern: /readState\(app\.clientSecret[\s\S]*if \(!state\)[\s\S]*mailboxBelongsTo\(email[\s\S]*auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_staff[\s\S]*Your role cannot use Mail/ },
  "client-po-file": { kind: "signed in admin, manager or sales (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_staff[\s\S]*Your role cannot add client POs/ },
  "invoice-pay-link": { kind: "signed in team member (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_staff/ },
  "stripe-invoice-webhook": { kind: "Stripe signature", pattern: /if \(!webhookSecret[\s\S]*constructEventAsync\(raw, signature, webhookSecret/ },
  "saas-checkout": { kind: "signed in admin (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_admin/ },
  "saas-billing-webhook": { kind: "Stripe signature", pattern: /if \(!webhookSecret[\s\S]*constructEventAsync\(raw, signature, webhookSecret/ },
  "create-checkout-session": { kind: "allowed origin and public key", pattern: /allowedOrigins\(\)\.includes\(origin\)[\s\S]*shopKeyOk\(/ },
  "support-email-in": { kind: "shared secret", pattern: /if \(!expected\)[\s\S]*provided !== expected/ },
  "teetribe-order-sync": { kind: "shared secret", pattern: /if \(!expected \|\| provided !== expected\)/ },
  "bootstrap-admin": { kind: "shared secret", pattern: /x-bootstrap-secret[\s\S]*Forbidden/ },
  "manage-auth-user": { kind: "admin JWT", pattern: /admin\.auth\.getUser\(jwt\)/ },
  "zoho-proxy": { kind: "team member JWT", pattern: /admin\.auth\.getUser\(jwt\)[\s\S]*member\?\.active/ },
  "google-drive": { kind: "signed state from Google, team member JWT for the rest", pattern: /readState\(app\.clientSecret[\s\S]*if \(!state\)[\s\S]*role !== "admin"[\s\S]*auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_member[\s\S]*rr_is_admin[\s\S]*rr_is_staff/ },
  "gmail-calendar": { kind: "signed state from Google, team member JWT for the rest", pattern: /readState\(app\.clientSecret[\s\S]*if \(!state\)[\s\S]*role !== "admin"[\s\S]*auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_member[\s\S]*rr_is_admin/ },
  "m365-mail-calendar": { kind: "signed state from Microsoft, team member JWT for the rest", pattern: /readState\(app\.clientSecret[\s\S]*if \(!state\)[\s\S]*role !== "admin"[\s\S]*auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_member[\s\S]*rr_is_admin/ },
  "client-reports": { kind: "cron secret, manager JWT to build, team JWT to send", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_manager_or_admin[\s\S]*rr_is_staff[\s\S]*rr_can_write_account/ },
  "client-updates": { kind: "cron secret, manager JWT to build, team JWT to send", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_manager_or_admin[\s\S]*rr_is_staff[\s\S]*rr_can_write_account/ },
  "hubspot-sync": { kind: "cron secret or manager JWT", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*rr_is_manager_or_admin/ },
  "event-outbox": { kind: "cron secret or manager JWT", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret[\s\S]*rr_is_manager_or_admin/ },
  "lead-intake": { kind: "shared secret or signed form token", pattern: /if \(!secret\)[\s\S]*=== secret[\s\S]*formTokenProblem\(/ },
  "public-api": { kind: "hashed api key (x-api-key)", pattern: /x-api-key[\s\S]*apiKey\.startsWith\("hm_"\)[\s\S]*key_hash !== hash/ },
  "webhook-retry": { kind: "cron secret", pattern: /x-cron-secret[\s\S]*providedSecret !== cronSecret/ },
  "hm-ai-gateway": { kind: "signed in staff JWT", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_staff/ },
  "fireflies-webhook": { kind: "HMAC-SHA256 x-hub-signature or shared secret", pattern: /if \(!secret\) return false[\s\S]*x-hub-signature[\s\S]*hmacSha256Hex\(secret, rawBody\)[\s\S]*FIREFLIES_WEBHOOK_SECRET[\s\S]*if \(!\(await firefliesAuthorized\(expected, rawBody, req\.headers\)\)\) return json\(\{ error: "forbidden" \}, 403\)/ },
  "highmast-mcp": { kind: "hashed AI connector key (Authorization: Bearer hmk_...)", pattern: /bearerToken\(req\.headers\.get\("Authorization"\)\)[\s\S]*isMcpKeyShape\(apiKey\)[\s\S]*resolveKey\(apiKey\)[\s\S]*if \(!who\.ok\)/ },
  "apple-shortcuts": { kind: "hashed AI connector key (Authorization: Bearer hmk_...), GET reads + POST propose/confirm", pattern: /bearerToken\(req\.headers\.get\("Authorization"\)\)[\s\S]*isMcpKeyShape\(apiKey\)[\s\S]*resolveKey\(apiKey\)[\s\S]*if \(!who\.ok\)[\s\S]*\/actions\/propose/ },
  "hm-ai-propose": { kind: "signed in user (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)/ },
  "payment-reminder": { kind: "signed in admin, manager or sales (JWT read in code)", pattern: /auth\.getUser\(jwt\)[\s\S]*if \(!who\?\.user\)[\s\S]*rr_is_staff/ },
  "worshiphub-read": { kind: "team member JWT", pattern: /if \(!authHeader[\s\S]*rr_is_member[\s\S]*member !== true/ },
  "worshiphub-manage": { kind: "admin JWT", pattern: /if \(!authHeader[\s\S]*rr_is_admin[\s\S]*isAdmin !== true/ },
  "admin-view-as": { kind: "admin JWT with two step done, request checked by the database", pattern: /admin\.auth\.getUser\(jwt\)[\s\S]*if \(whoErr \|\| !email\)[\s\S]*aal !== "aal2"[\s\S]*rr_view_as_issue/ },
  "hm-provision-workspace": { kind: "provision secret or platform admin JWT", pattern: /WORKSPACE_PROVISION_SECRET[\s\S]*x-provision-secret[\s\S]*rr_is_platform_admin/ },
  // Phase 4: callerFrom (supabase/functions/_shared/phase4Http.ts) reads the JWT with auth.getUser and the active member row.
  "ai-provider-manage": { kind: "signed in admin (JWT read in code)", pattern: /callerFrom\(req\)[\s\S]*if \(!caller\)[\s\S]*rr_is_admin[\s\S]*isAdmin !== true/ },
  "ai-copilot": { kind: "signed in team member (JWT read in code), not viewers", pattern: /callerFrom\(req\)[\s\S]*if \(!caller\)[\s\S]*caller\.role === "viewer"/ },
  "integration-manage": { kind: "signed in member; admin for every change except a person's own WhatsApp number (JWT read in code)", pattern: /callerFrom\(req\)[\s\S]*if \(!caller\)[\s\S]*rr_is_admin[\s\S]*if \(!admin\) return/ },
  "whatsapp-webhook": { kind: "Meta X-Hub-Signature-256 HMAC with META_APP_SECRET, or the tenant app secret on its own ?tenant= URL", pattern: /META_APP_SECRET[\s\S]*verifyMetaSignature\([\s\S]*"Invalid signature", 401/ },
  "whatsapp-cloud-send": { kind: "signed in team member, not viewers, confirm required", pattern: /callerFrom\(req\)[\s\S]*if \(!caller\)[\s\S]*caller\.role === "viewer"[\s\S]*body\.confirm !== true/ },
  "morning-briefing": { kind: "signed in member (JWT read in code), own session reads", pattern: /callerFrom\(req\)[\s\S]*if \(!caller\) return/ },
  "telegram-webhook": { kind: "Telegram secret token header, then linked member only", pattern: /verifyTelegramSecret\([\s\S]*status: 401[\s\S]*unlinked_refused/ },
  "client-link": { kind: "signed in admin, manager or Sales to make links; HMAC signed, expiring link token checked against its stored row for the rest", pattern: /callerFrom\(req\)[\s\S]*SHARE_ROLES\.has\(caller\.role\)[\s\S]*verifyClientLink\(secret, body\.token[\s\S]*if \(!check\.ok\)[\s\S]*linkRowProblem\(link, claims, now\)/ },
  "field-handover": { kind: "signed in admin, manager or Sales for team actions; hashed single-use drop-off or receipt token checked against its stored row for the rest", pattern: /\.eq\("token_hash", await sha256Hex\(token\)\)[\s\S]*callerFrom\(req\)[\s\S]*TEAM_ROLES\.has\(caller\.role\)[\s\S]*isHandoverToken\(token\)[\s\S]*tokenRow\(sb, token\)[\s\S]*handoverTokenState\(row, purpose\)/ },
  "tenant-signup": { kind: "public company signup (honeypot, fill time, rate limits); hashed single-use setup token checked by the database", pattern: /looksLikeBot\(body\)[\s\S]*rateLimitAllow\([\s\S]*isSetupToken\(body\.token\)[\s\S]*sha256Hex\(body\.token\)[\s\S]*rr_tenant_invite_peek[\s\S]*state !== "ok"[\s\S]*rr_tenant_invite_consume/ },
  "tenant-admin": { kind: "signed in Red Reach platform admin (JWT read in code, rr_is_platform_admin)", pattern: /callerFrom\(req\)[\s\S]*if \(!caller\)[\s\S]*rr_is_platform_admin[\s\S]*isPlatform !== true/ },
  "alert-router": { kind: "cron secret or admin/manager JWT", pattern: /x-cron-secret[\s\S]*ALERT_CRON_SECRET[\s\S]*sameSecret\([\s\S]*callerFrom\(req\)[\s\S]*Admins and managers only" }, 403/ },
}

async function publicFunctions(): Promise<string[]> {
  const toml = await read("config.toml")
  const names: string[] = []
  for (const m of toml.matchAll(/\[functions\.([a-z0-9-]+)\]\s*\n\s*verify_jwt\s*=\s*false/g)) names.push(m[1])
  return names
}

Deno.test("the seven outside-facing functions have verify_jwt off", async () => {
  const names = await publicFunctions()
  for (const fn of ["usage-import", "daily-digest", "client-portal", "ai-assist", "whatsapp-in", "whatsapp-send", "create-checkout-session"]) {
    assert(names.includes(fn), `${fn} is missing from supabase/config.toml with verify_jwt = false`)
  }
})

Deno.test("every verify_jwt = false function has its own auth check", async () => {
  for (const fn of await publicFunctions()) {
    const guard = GUARDS[fn]
    assert(guard, `${fn} has verify_jwt = false but no guard is listed in public_functions_test.ts`)
    const source = await read(`functions/${fn}/index.ts`)
    assert(guard.pattern.test(source), `${fn} should check its caller (${guard.kind}) but the check was not found`)
  }
})

// ---- Behaviour -------------------------------------------------------------

type Handler = (req: Request) => Response | Promise<Response>
const handlers = new Map<string, Handler>()

const ENV: Record<string, string> = {
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_ANON_KEY: "test-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  USAGE_IMPORT_CRON_SECRET: "usage-secret-for-tests",
  DIGEST_CRON_SECRET: "digest-secret-for-tests",
  WATCHDOG_CRON_SECRET: "watchdog-secret-for-tests",
  CONTRACT_BILLING_CRON_SECRET: "billing-secret-for-tests",
  WHATSAPP_APP_SECRET: "meta-app-secret-for-tests",
  WHATSAPP_VERIFY_TOKEN: "meta-verify-token",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  META_ACCESS_TOKEN: "meta-token",
  ANTHROPIC_API_KEY: "test-anthropic",
  SUPPORT_INBOUND_SECRET: "support-secret-for-tests",
  CRM_SYNC_SECRET: "crm-sync-secret-for-tests",
  LEAD_INTAKE_SECRET: "lead-secret-for-tests",
  RR_STRIPE_SECRET_KEY: "sk_test_for_tests",
  RR_STRIPE_WEBHOOK_SECRET: "whsec_for_tests",
  CLIENT_REPORT_CRON_SECRET: "report-secret-for-tests",
  CLIENT_UPDATE_CRON_SECRET: "update-secret-for-tests",
  GOOGLE_CLIENT_ID: "google-client-for-tests",
  GOOGLE_CLIENT_SECRET: "google-secret-for-tests",
  MICROSOFT_CLIENT_ID: "microsoft-client-for-tests",
  MICROSOFT_CLIENT_SECRET: "microsoft-secret-for-tests",
  HUBSPOT_CRON_SECRET: "hubspot-secret-for-tests",
  OUTBOX_CRON_SECRET: "outbox-secret-for-tests",
  HUBSPOT_ACCESS_TOKEN: "hubspot-token-for-tests",
  ZOHO_MAIL_CLIENT_ID: "zoho-client-for-tests",
  ZOHO_MAIL_CLIENT_SECRET: "zoho-secret-for-tests",
  MAIL_TOKEN_KEY: "mail-token-key-for-tests-0123456789abcdef",
  MCP_JWT_SECRET: "mcp-jwt-secret-for-tests-0123456789abcdef",
  CLIENT_LINK_SECRET: "client-link-secret-for-tests-0123456789abcdef",
  ALERT_CRON_SECRET: "alert-cron-secret-for-tests",
}

async function load(fn: string): Promise<Handler> {
  const cached = handlers.get(fn)
  if (cached) return cached
  for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v)
  const real = Deno.serve
  let captured: Handler | null = null
  // deno-lint-ignore no-explicit-any
  ;(Deno as any).serve = (...args: unknown[]) => {
    captured = args.find((a) => typeof a === "function") as Handler
    return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: {} }
  }
  try {
    await import(new URL(`functions/${fn}/index.ts`, ROOT).href)
  } finally {
    // deno-lint-ignore no-explicit-any
    ;(Deno as any).serve = real
  }
  assert(captured, `${fn} did not call Deno.serve`)
  handlers.set(fn, captured)
  return captured
}

const URL_BASE = "https://example.supabase.co/functions/v1/"
const post = (fn: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_BASE + fn, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })

async function call(fn: string, req: Request): Promise<number> {
  const res = await (await load(fn))(req)
  await res.body?.cancel()
  return res.status
}

async function metaSignature(raw: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))
  return "sha256=" + Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("")
}

const opts = { sanitizeOps: false, sanitizeResources: false }

for (const fn of ["usage-import", "daily-digest", "contract-invoices", "watchdog", "client-reports", "client-updates", "hubspot-sync", "event-outbox"]) {
  Deno.test({ name: `${fn} refuses no secret and a wrong secret`, ...opts, fn: async () => {
    assertEquals(await call(fn, post(fn, {})), 401)
    assertEquals(await call(fn, post(fn, {}, { "x-cron-secret": "wrong" })), 401)
  } })
}

Deno.test({ name: "highmast-mcp refuses anyone without a key, before any tool runs", ...opts, fn: async () => {
  assertEquals(await call("highmast-mcp", post("highmast-mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })), 401)
  assertEquals(await call("highmast-mcp", post("highmast-mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { Authorization: "Bearer someone" })), 401)
  assertEquals(await call("highmast-mcp", post("highmast-mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { Authorization: "Bearer hm_partner_key" })), 401)
} })

Deno.test({ name: "client-po-file refuses anyone not signed in, before reading or filing", ...opts, fn: async () => {
  assertEquals(await call("client-po-file", post("client-po-file", { action: "status" })), 401)
  assertEquals(await call("client-po-file", post("client-po-file", { action: "read", filename: "po.pdf", content_base64: "JVBERi0=", content_type: "application/pdf" })), 401)
  assertEquals(await call("client-po-file", post("client-po-file", { action: "file" }, { Authorization: "Bearer someone" })), 401)
  assertEquals(await call("client-po-file", post("client-po-file", { action: "status" }, { Origin: "https://evil.example" })), 403)
} })

Deno.test({ name: "mail-inbox refuses anyone not signed in, before touching the mailbox", ...opts, fn: async () => {
  assertEquals(await call("mail-inbox", post("mail-inbox", { action: "status" })), 401)
  assertEquals(await call("mail-inbox", post("mail-inbox", { action: "message", folderId: "1", messageId: "2" })), 401)
  assertEquals(await call("mail-inbox", post("mail-inbox", { action: "list", folderId: "1" }, { Authorization: "Bearer someone" })), 401)
  assertEquals(await call("mail-inbox", post("mail-inbox", { action: "status" }, { Origin: "https://evil.example" })), 403)
  // Zoho's answer without a valid signed state saves nothing.
  assertEquals(await call("mail-inbox", new Request(URL_BASE + "mail-inbox?code=abc")), 400)
  assertEquals(await call("mail-inbox", new Request(URL_BASE + "mail-inbox?code=abc&state=forged.sig")), 400)
} })

Deno.test({ name: "outreach-unsubscribe needs a full link token and never unsubscribes on a plain open", ...opts, fn: async () => {
  assertEquals(await call("outreach-unsubscribe", new Request(URL_BASE + "outreach-unsubscribe")), 400)
  assertEquals(await call("outreach-unsubscribe", new Request(URL_BASE + "outreach-unsubscribe?t=abc", { method: "POST" })), 400)
  // Opening the link only shows the button; nothing is recorded on GET.
  assertEquals(await call("outreach-unsubscribe", new Request(URL_BASE + "outreach-unsubscribe?t=" + "a".repeat(64))), 200)
  assertEquals(await call("outreach-unsubscribe", new Request(URL_BASE + "outreach-unsubscribe?t=" + "a".repeat(64), { method: "DELETE" })), 405)
} })

Deno.test({ name: "mail-inbox outreach_send refuses anyone not signed in", ...opts, fn: async () => {
  assertEquals(await call("mail-inbox", post("mail-inbox", { action: "outreach_send", id: "00000000-0000-4000-8000-000000000001" })), 401)
  assertEquals(await call("mail-inbox", post("mail-inbox", { action: "outreach_send", id: "00000000-0000-4000-8000-000000000001" }, { Authorization: "Bearer someone" })), 401)
} })

Deno.test({ name: "admin-view-as refuses anyone not signed in, before issuing a sign in token", ...opts, fn: async () => {
  assertEquals(await call("admin-view-as", post("admin-view-as", { id: "00000000-0000-4000-8000-000000000001" })), 401)
  assertEquals(await call("admin-view-as", post("admin-view-as", { id: "00000000-0000-4000-8000-000000000001" }, { Authorization: "Bearer someone" })), 401)
  assertEquals(await call("admin-view-as", new Request(URL_BASE + "admin-view-as")), 405)
} })

Deno.test({ name: "watchdog refuses a signed in user who is not a manager or admin", ...opts, fn: async () => {
  // The role check cannot confirm this token, so the caller counts as staff, sales or viewer.
  assertEquals(await call("watchdog", post("watchdog", {}, { Authorization: "Bearer someone" })), 403)
} })

Deno.test({ name: "watchdog fails closed without its schedule secret", ...opts, fn: async () => {
  Deno.env.delete("WATCHDOG_CRON_SECRET")
  try {
    assertEquals(await call("watchdog", post("watchdog", {}, { "x-cron-secret": ENV.WATCHDOG_CRON_SECRET })), 401)
  } finally {
    Deno.env.set("WATCHDOG_CRON_SECRET", ENV.WATCHDOG_CRON_SECRET)
  }
} })

Deno.test({ name: "contract-invoices refuses a signed in user who is not a manager or admin", ...opts, fn: async () => {
  // The role check cannot confirm this token, so the caller counts as staff, sales or viewer.
  assertEquals(await call("contract-invoices", post("contract-invoices", {}, { Authorization: "Bearer someone" })), 403)
} })

Deno.test({ name: "client-reports refuses an unknown sign in and lets the schedule only build", ...opts, fn: async () => {
  assertEquals(await call("client-reports", post("client-reports", { action: "send", draft_id: "00000000-0000-0000-0000-000000000001" })), 401)
  assertEquals(await call("client-reports", post("client-reports", { action: "send" }, { Authorization: "Bearer someone" })), 401)
  assertEquals(
    await call("client-reports", post("client-reports", { action: "send" }, { "x-cron-secret": ENV.CLIENT_REPORT_CRON_SECRET })),
    403,
  )
  Deno.env.delete("CLIENT_REPORT_CRON_SECRET")
  try {
    assertEquals(await call("client-reports", post("client-reports", {}, { "x-cron-secret": ENV.CLIENT_REPORT_CRON_SECRET })), 401)
  } finally {
    Deno.env.set("CLIENT_REPORT_CRON_SECRET", ENV.CLIENT_REPORT_CRON_SECRET)
  }
} })

Deno.test({ name: "client-updates refuses an unknown sign in and lets the schedule only build", ...opts, fn: async () => {
  assertEquals(await call("client-updates", post("client-updates", { action: "send", draft_id: "00000000-0000-0000-0000-000000000001" })), 401)
  assertEquals(await call("client-updates", post("client-updates", { action: "send" }, { Authorization: "Bearer someone" })), 401)
  assertEquals(
    await call("client-updates", post("client-updates", { action: "send" }, { "x-cron-secret": ENV.CLIENT_UPDATE_CRON_SECRET })),
    403,
  )
  Deno.env.delete("CLIENT_UPDATE_CRON_SECRET")
  try {
    assertEquals(await call("client-updates", post("client-updates", {}, { "x-cron-secret": ENV.CLIENT_UPDATE_CRON_SECRET })), 401)
  } finally {
    Deno.env.set("CLIENT_UPDATE_CRON_SECRET", ENV.CLIENT_UPDATE_CRON_SECRET)
  }
} })

Deno.test({ name: "hubspot-sync refuses a signed in user who is not a manager or admin", ...opts, fn: async () => {
  // The role check cannot confirm this token, so the caller counts as staff, sales or viewer.
  assertEquals(await call("hubspot-sync", post("hubspot-sync", {}, { Authorization: "Bearer someone" })), 403)
} })

Deno.test({ name: "hubspot-sync fails closed without its schedule secret", ...opts, fn: async () => {
  Deno.env.delete("HUBSPOT_CRON_SECRET")
  try {
    assertEquals(await call("hubspot-sync", post("hubspot-sync", {}, { "x-cron-secret": ENV.HUBSPOT_CRON_SECRET })), 401)
  } finally {
    Deno.env.set("HUBSPOT_CRON_SECRET", ENV.HUBSPOT_CRON_SECRET)
  }
} })

Deno.test({ name: "event-outbox refuses a signed in user who is not a manager or admin", ...opts, fn: async () => {
  assertEquals(await call("event-outbox", post("event-outbox", {}, { Authorization: "Bearer someone" })), 403)
} })

Deno.test({ name: "event-outbox fails closed without its schedule secret", ...opts, fn: async () => {
  Deno.env.delete("OUTBOX_CRON_SECRET")
  try {
    assertEquals(await call("event-outbox", post("event-outbox", {}, { "x-cron-secret": ENV.OUTBOX_CRON_SECRET })), 401)
  } finally {
    Deno.env.set("OUTBOX_CRON_SECRET", ENV.OUTBOX_CRON_SECRET)
  }
} })

Deno.test({ name: "contract-invoices fails closed without its schedule secret", ...opts, fn: async () => {
  Deno.env.delete("CONTRACT_BILLING_CRON_SECRET")
  try {
    assertEquals(await call("contract-invoices", post("contract-invoices", {}, { "x-cron-secret": ENV.CONTRACT_BILLING_CRON_SECRET })), 401)
  } finally {
    Deno.env.set("CONTRACT_BILLING_CRON_SECRET", ENV.CONTRACT_BILLING_CRON_SECRET)
  }
} })

Deno.test({ name: "client-portal refuses a missing or malformed link token", ...opts, fn: async () => {
  assertEquals(await call("client-portal", post("client-portal", {})), 404)
  assertEquals(await call("client-portal", post("client-portal", { token: "guess" })), 404)
} })

Deno.test({ name: "client-portal actions need a valid link token too", ...opts, fn: async () => {
  for (const body of [
    { action: "accept_quote", quote_id: "00000000-0000-0000-0000-000000000001", name: "Guess", date: "2026-10-25", agreed: true },
    { action: "upload", filename: "a.pdf", content_base64: "aGVsbG8=" },
    { action: "ticket_message", ticket_id: "00000000-0000-0000-0000-000000000001", message: "hi" },
    { action: "quote_pdf", quote_id: "00000000-0000-0000-0000-000000000001" },
  ]) {
    assertEquals(await call("client-portal", post("client-portal", body)), 404)
    assertEquals(await call("client-portal", post("client-portal", { ...body, token: "guess" })), 404)
  }
} })

Deno.test("client-portal checks the link and the account before any action", async () => {
  const source = await read("functions/client-portal/index.ts")
  const guard = source.indexOf('type !== "ai_crm_client"')
  assert(guard > source.indexOf("portalAccessState("), "the account check comes after the link check")
  for (const action of ["quote_pdf", "accept_quote", "ticket_message", "upload"]) {
    const at = source.indexOf(`action === "${action}"`)
    assert(at > guard, `${action} is only handled after the link and account checks`)
  }
  // Every row an action touches is looked up with this link's account.
  assert(/from\("quotations"\)[\s\S]*?\.eq\("account_id", accountId\)/.test(source), "quotes are limited to the link's account")
  assert(/from\("tickets"\)[\s\S]*?\.eq\("account_id", accountId\)/.test(source), "tickets are limited to the link's account")
})

for (const fn of ["ai-assist", "whatsapp-send", "fireflies-fetch", "invoice-pay-link"]) {
  Deno.test({ name: `${fn} refuses a caller who is not signed in`, ...opts, fn: async () => {
    assertEquals(await call(fn, post(fn, {})), 401)
    assertEquals(await call(fn, post(fn, {}, { Authorization: "Bearer " })), 401)
  } })
}

Deno.test({ name: "whatsapp-in only accepts Meta's signature", ...opts, fn: async () => {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [] })
  assertEquals(await call("whatsapp-in", post("whatsapp-in", raw)), 401)
  assertEquals(await call("whatsapp-in", post("whatsapp-in", raw, { "x-hub-signature-256": await metaSignature(raw, "not-the-secret") })), 401)
  const verify = new Request(URL_BASE + "whatsapp-in?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")
  assertEquals(await call("whatsapp-in", verify), 403)
  // Positive control: Meta's own signature gets past the check.
  const good = await metaSignature(raw, ENV.WHATSAPP_APP_SECRET)
  assertNotEquals(await call("whatsapp-in", post("whatsapp-in", raw, { "x-hub-signature-256": good })), 401)
  // Fail closed without the app secret.
  Deno.env.delete("WHATSAPP_APP_SECRET")
  try {
    assertEquals(await call("whatsapp-in", post("whatsapp-in", raw, { "x-hub-signature-256": good })), 500)
  } finally {
    Deno.env.set("WHATSAPP_APP_SECRET", ENV.WHATSAPP_APP_SECRET)
  }
} })

Deno.test({ name: "create-checkout-session needs the shop's origin and public key", ...opts, fn: async () => {
  const fn = "create-checkout-session"
  const origin = "https://redreach-repo.github.io"
  assertEquals(await call(fn, post(fn, {})), 403)
  assertEquals(await call(fn, post(fn, {}, { Origin: "https://evil.example" })), 403)
  assertEquals(await call(fn, post(fn, {}, { Origin: origin })), 401)
  assertEquals(await call(fn, post(fn, {}, { Origin: origin, apikey: "wrong" })), 401)
  // Positive control: with both, it reaches request validation.
  assertEquals(await call(fn, post(fn, "not json", { Origin: origin, apikey: ENV.SUPABASE_ANON_KEY })), 400)
} })

for (const [fn, header] of [["support-email-in", "x-support-secret"], ["teetribe-order-sync", "x-crm-sync-secret"]]) {
  Deno.test({ name: `${fn} refuses no secret and a wrong secret`, ...opts, fn: async () => {
    assertEquals(await call(fn, post(fn, {})), 401)
    assertEquals(await call(fn, post(fn, {}, { [header]: "wrong" })), 401)
  } })
}

Deno.test({ name: "lead-intake needs its secret or a signed form token", ...opts, fn: async () => {
  const fn = "lead-intake"
  const lead = { name: "Test Lead", email: "lead@example.com", message: "Hi" }
  assertEquals(await call(fn, post(fn, lead)), 401)
  assertEquals(await call(fn, post(fn, lead, { "x-lead-secret": "wrong" })), 401)
  assertEquals(await call(fn, post(fn, { ...lead, form_token: "1700000000000.forged" })), 401)
  // A real token straight away is refused too: people take longer than 3 seconds.
  const tokenRes = await (await load(fn))(new Request(URL_BASE + fn + "?form_token=1"))
  const { form_token } = await tokenRes.json()
  assertEquals(await call(fn, post(fn, { ...lead, form_token })), 401)
  // Positive control: the secret gets past the check to lead validation.
  assertEquals(await call(fn, post(fn, { message: "no name" }, { "x-lead-secret": ENV.LEAD_INTAKE_SECRET })), 400)
  // Fail closed without the secret.
  Deno.env.delete("LEAD_INTAKE_SECRET")
  try {
    assertEquals(await call(fn, post(fn, lead, { "x-lead-secret": ENV.LEAD_INTAKE_SECRET })), 503)
  } finally {
    Deno.env.set("LEAD_INTAKE_SECRET", ENV.LEAD_INTAKE_SECRET)
  }
} })

Deno.test({ name: "quote-accept refuses a missing or malformed link token", ...opts, fn: async () => {
  const fn = "quote-accept"
  assertEquals(await call(fn, post(fn, {})), 404)
  assertEquals(await call(fn, post(fn, { token: "guess" })), 404)
  assertEquals(await call(fn, post(fn, { token: "guess", action: "accept", name: "Someone", agreed: true })), 404)
  assertEquals(await call(fn, post(fn, { token: "x".repeat(44), action: "pdf" })), 404)
} })

Deno.test({ name: "client-link refuses a missing, malformed or forged link token, and making links needs a sign in", ...opts, fn: async () => {
  const fn = "client-link"
  assertEquals(await call(fn, post(fn, {})), 403)
  assertEquals(await call(fn, post(fn, { token: "guess" })), 403)
  assertEquals(await call(fn, post(fn, { token: "hm1.eyJsIjoieCJ9." + "A".repeat(43), action: "approve_quote", quote_id: "x" })), 403)
  assertEquals(await call(fn, post(fn, { action: "create", client_id: "00000000-0000-4000-8000-000000000001" })), 403)
} })

Deno.test({ name: "field-handover refuses a missing or malformed token, and team actions need a sign in", ...opts, fn: async () => {
  const fn = "field-handover"
  assertEquals(await call(fn, post(fn, {})), 404)
  assertEquals(await call(fn, post(fn, { action: "view", token: "guess" })), 404)
  assertEquals(await call(fn, post(fn, { action: "submit", token: "short", recipient_name: "X", signature_path: "a/b" })), 404)
  assertEquals(await call(fn, post(fn, { action: "send_receipt", target_type: "sample_loan", target_id: "00000000-0000-4000-8000-000000000001", to: "a@b.co" })), 403)
  assertEquals(await call(fn, post(fn, { action: "ai_items", text: "3 polos" })), 403)
} })

Deno.test({ name: "tenant-signup drops bots quietly, checks the form and refuses a malformed setup token", ...opts, fn: async () => {
  const fn = "tenant-signup"
  assertEquals(await call(fn, post(fn, {})), 400)
  assertEquals(await call(fn, post(fn, { action: "register", website: "http://spam.example", started_at: 1 })), 200)
  assertEquals(await call(fn, post(fn, { action: "register", started_at: Date.now() - 60_000, company_name: "X" })), 400)
  assertEquals(await call(fn, post(fn, { action: "invite_check", token: "guess" })), 400)
  assertEquals(await call(fn, post(fn, { action: "invite_accept", token: "A".repeat(64), password: "letters and 123" })), 400)
} })

Deno.test({ name: "tenant-admin needs a signed in platform admin", ...opts, fn: async () => {
  const fn = "tenant-admin"
  assertEquals(await call(fn, post(fn, { action: "approve", request_id: "00000000-0000-4000-8000-000000000001" })), 401)
} })

Deno.test({ name: "alert-router refuses no secret and a wrong secret", ...opts, fn: async () => {
  const fn = "alert-router"
  assertEquals(await call(fn, post(fn, {})), 403)
  assertEquals(await call(fn, post(fn, {}, { "x-cron-secret": "wrong" })), 403)
} })

Deno.test({ name: "legal-sign refuses a missing or malformed link token", ...opts, fn: async () => {
  const fn = "legal-sign"
  assertEquals(await call(fn, post(fn, {})), 404)
  assertEquals(await call(fn, post(fn, { token: "guess" })), 404)
  assertEquals(await call(fn, post(fn, { token: "guess", action: "sign", name: "Someone", agreed: true })), 404)
  assertEquals(await call(fn, post(fn, { token: "x".repeat(44), action: "pdf" })), 404)
} })

Deno.test({ name: "stripe-invoice-webhook only believes Stripe's signature", ...opts, fn: async () => {
  const fn = "stripe-invoice-webhook"
  const raw = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: { metadata: { invoice_id: "x", source: "rr-central" } } } })
  assertEquals(await call(fn, post(fn, raw)), 401)
  assertEquals(await call(fn, post(fn, raw, { "stripe-signature": "t=1,v1=forged" })), 401)
  // Fail closed without the signing secret.
  Deno.env.delete("RR_STRIPE_WEBHOOK_SECRET")
  try {
    assertEquals(await call(fn, post(fn, raw, { "stripe-signature": "t=1,v1=forged" })), 500)
  } finally {
    Deno.env.set("RR_STRIPE_WEBHOOK_SECRET", ENV.RR_STRIPE_WEBHOOK_SECRET)
  }
} })

Deno.test({ name: "saas-billing-webhook only believes Stripe's signature", ...opts, fn: async () => {
  const fn = "saas-billing-webhook"
  const raw = JSON.stringify({ id: "evt_saas", type: "checkout.session.completed", data: { object: { metadata: { source: "highmast-saas" } } } })
  assertEquals(await call(fn, post(fn, raw)), 401)
  assertEquals(await call(fn, post(fn, raw, { "stripe-signature": "t=1,v1=forged" })), 401)
  Deno.env.delete("RR_STRIPE_WEBHOOK_SECRET")
  try {
    assertEquals(await call(fn, post(fn, raw, { "stripe-signature": "t=1,v1=forged" })), 500)
  } finally {
    Deno.env.set("RR_STRIPE_WEBHOOK_SECRET", ENV.RR_STRIPE_WEBHOOK_SECRET)
  }
} })

Deno.test({ name: "saas-checkout needs a signed in admin", ...opts, fn: async () => {
  const fn = "saas-checkout"
  assertEquals(await call(fn, post(fn, { action: "checkout", plan_key: "starter" })), 401)
  assertEquals(await call(fn, post(fn, { action: "checkout", plan_key: "starter" }, { Authorization: "Bearer someone" })), 401)
} })

Deno.test({ name: "google-drive needs a sign in, and Google's answer needs a signed state", ...opts, fn: async () => {
  const fn = "google-drive"
  for (const action of ["status", "connect", "disconnect", "client-folder", "upload"]) {
    assertEquals(await call(fn, post(fn, { action, crm_id: "00000000-0000-0000-0000-000000000001" })), 401)
    assertEquals(await call(fn, post(fn, { action }, { Authorization: "Bearer someone" })), 401)
  }
  const get = (query: string) => new Request(URL_BASE + fn + query, { method: "GET" })
  assertEquals(await call(fn, get("?code=abc")), 400)
  assertEquals(await call(fn, get("?code=abc&state=forged.state")), 400)
  const { signState } = await import(new URL("functions/_shared/googleDrive.ts", ROOT).href)
  const otherKey = await signState("not-the-secret", { email: "alfred@redreach.ae", returnTo: "https://redreach.ae/", exp: Date.now() + 60_000 })
  assertEquals(await call(fn, get(`?code=abc&state=${encodeURIComponent(otherKey)}`)), 400)
  const expired = await signState(ENV.GOOGLE_CLIENT_SECRET, { email: "alfred@redreach.ae", returnTo: "https://redreach.ae/", exp: Date.now() - 1 })
  assertEquals(await call(fn, get(`?code=abc&state=${encodeURIComponent(expired)}`)), 400)
} })

Deno.test({ name: "gmail-calendar needs a sign in, and Google's answer needs a signed state", ...opts, fn: async () => {
  const fn = "gmail-calendar"
  for (const action of ["status", "connect", "disconnect", "sendMail", "syncFollowUp", "listEvents"]) {
    assertEquals(await call(fn, post(fn, { action })), 401)
    assertEquals(await call(fn, post(fn, { action }, { Authorization: "Bearer someone" })), 401)
  }
  const get = (query: string) => new Request(URL_BASE + fn + query, { method: "GET" })
  assertEquals(await call(fn, get("?code=abc")), 400)
  assertEquals(await call(fn, get("?code=abc&state=forged.state")), 400)
  const { signState } = await import(new URL("functions/_shared/googleDrive.ts", ROOT).href)
  const otherKey = await signState("not-the-secret", { email: "alfred@redreach.ae", returnTo: "https://redreach.ae/", exp: Date.now() + 60_000 })
  assertEquals(await call(fn, get(`?code=abc&state=${encodeURIComponent(otherKey)}`)), 400)
  const expired = await signState(ENV.GOOGLE_CLIENT_SECRET, { email: "alfred@redreach.ae", returnTo: "https://redreach.ae/", exp: Date.now() - 1 })
  assertEquals(await call(fn, get(`?code=abc&state=${encodeURIComponent(expired)}`)), 400)
} })

Deno.test({ name: "m365-mail-calendar needs a sign in, and Microsoft's answer needs a signed state", ...opts, fn: async () => {
  const fn = "m365-mail-calendar"
  for (const action of ["status", "connect", "disconnect", "sendMail", "listInbox", "listSent", "syncFollowUp", "listEvents"]) {
    assertEquals(await call(fn, post(fn, { action })), 401)
    assertEquals(await call(fn, post(fn, { action }, { Authorization: "Bearer someone" })), 401)
  }
  const get = (query: string) => new Request(URL_BASE + fn + query, { method: "GET" })
  assertEquals(await call(fn, get("?code=abc")), 400)
  assertEquals(await call(fn, get("?code=abc&state=forged.state")), 400)
  const { signState } = await import(new URL("functions/_shared/googleDrive.ts", ROOT).href)
  const otherKey = await signState("not-the-secret", { email: "alfred@redreach.ae", returnTo: "https://redreach.ae/", exp: Date.now() + 60_000 })
  assertEquals(await call(fn, get(`?code=abc&state=${encodeURIComponent(otherKey)}`)), 400)
  const expired = await signState(ENV.MICROSOFT_CLIENT_SECRET, { email: "alfred@redreach.ae", returnTo: "https://redreach.ae/", exp: Date.now() - 1 })
  assertEquals(await call(fn, get(`?code=abc&state=${encodeURIComponent(expired)}`)), 400)
} })
