// Phase 4 Edge Functions refuse callers before doing anything.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/phase4_functions_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
type Handler = (req: Request) => Response | Promise<Response>
const handlers = new Map<string, Handler>()

const ENV: Record<string, string> = {
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_ANON_KEY: "test-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  HM_SECRET_BOX_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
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
export const post = (fn: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_BASE + fn, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) })

export async function call(fn: string, req: Request): Promise<{ status: number; text: string }> {
  const res = await (await load(fn))(req)
  return { status: res.status, text: await res.text() }
}

const opts = { sanitizeOps: false, sanitizeResources: false }

Deno.test({ name: "ai-provider-manage refuses anyone not signed in and never echoes a key", ...opts, fn: async () => {
  const r1 = await call("ai-provider-manage", post("ai-provider-manage", { action: "save", provider: "openai", api_key: "sk-proj-SECRETSECRETSECRET" }))
  assertEquals(r1.status, 401)
  assert(!r1.text.includes("SECRETSECRET"))
  assertEquals((await call("ai-provider-manage", post("ai-provider-manage", { action: "list" }, { Authorization: "Bearer someone" }))).status, 401)
} })

Deno.test({ name: "ai-copilot refuses anyone not signed in, before any AI call", ...opts, fn: async () => {
  assertEquals((await call("ai-copilot", post("ai-copilot", { workflow: "ask", question: "salary of Sara" }))).status, 401)
  assertEquals((await call("ai-copilot", post("ai-copilot", { workflow: "briefing" }, { Authorization: "Bearer someone" }))).status, 401)
} })

Deno.test({ name: "4C functions refuse anyone not signed in, and the webhook needs a tenant", ...opts, fn: async () => {
  assertEquals((await call("integration-manage", post("integration-manage", { action: "whatsapp_save", access_token: "EAAGsecretsecretsecretsecret" }))).status, 401)
  const send = await call("whatsapp-cloud-send", post("whatsapp-cloud-send", { to: "971501234567", text: "Hi", confirm: true }))
  assertEquals(send.status, 401)
  assertEquals((await call("morning-briefing", post("morning-briefing", {}))).status, 401)
  const hook = await call("whatsapp-webhook", post("whatsapp-webhook", { entry: [] }, { "X-Hub-Signature-256": "sha256=00" }))
  assertEquals(hook.status, 404)
  const hook2 = await call("whatsapp-webhook", new Request(URL_BASE + "whatsapp-webhook?tenant=nope&hub.mode=subscribe&hub.challenge=1"))
  assertEquals(hook2.status, 404)
} })
