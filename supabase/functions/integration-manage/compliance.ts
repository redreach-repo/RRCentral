// Phase 4F: tax rate providers and e-invoicing (ASP) providers, and the
// human-confirmed e-invoice validate and transmit actions.
//
//   compliance_get / compliance_save / compliance_test / compliance_disconnect   admins
//   einvoice_validate / einvoice_transmit                                        managers (Finance) and admins
//
// Credentials are sealed (AES-256-GCM, purpose "compliance") and never returned.
// einvoice_transmit needs confirm: true from the signed-in person; the AI has no
// path here. The XML is rebuilt on the server from the document the person
// reviewed, after checking it against the stored invoice, and validated again.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import type { ExtensionContext } from "./extensions.ts"
import { secretBoxKey } from "../_shared/phase4Http.ts"
import {
  aspPing,
  blocking,
  buildPintAeXml,
  FORMAT_ADAPTERS,
  isAspProvider,
  isTaxProvider,
  last4,
  nextEInvoiceStatus,
  openSecret,
  safeEndpoint,
  sealSecret,
  taxProviderPing,
  transmit,
  validatePintAe,
} from "../_shared/phase4.bundle.js"

type Kind = "tax" | "asp"
type EDoc = {
  kind: "invoice" | "credit_note"
  number: string
  currency: string
  uuid: string
  seller: { taxId?: string; address: { country: string } }
  buyer: { taxId?: string; address: { country: string } }
  breakdown: { grossTotal: number; country: string; profileVersion: number }
  original?: { number: string; uuid?: string | null }
}
type Problem = { field: string; message: string; severity: "error" | "warning" }

const META = "id, kind, provider, key_last4, endpoint_host, sandbox, dry_run, is_active, last_tested_at, last_test_status, last_test_message, created_at, updated_at"
const clean = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const kindOf = (v: unknown): Kind | null => (v === "tax" || v === "asp" ? v : null)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pill = (row: { is_active?: boolean; last_test_status?: string } | null) =>
  !row || !row.is_active ? "not_configured" : row.last_test_status === "failed" ? "needs_attention" : "connected"

async function credentialsFor(svc: SupabaseClient, tenant: string, kind: Kind) {
  const { data } = await svc.from("tenant_compliance_providers").select("id, provider, credentials, sandbox, dry_run, is_active").eq("tenant_id", tenant).eq("kind", kind).maybeSingle()
  if (!data) return null
  const key = await secretBoxKey()
  const cred = JSON.parse(await openSecret(key, data.credentials, tenant, "compliance")) as { apiKey: string; accountId?: string; endpoint?: string }
  return { row: data as { id: string; provider: string; sandbox: boolean; dry_run: boolean; is_active: boolean }, cred }
}

async function providers(action: string, ctx: ExtensionContext): Promise<Response> {
  const { svc, tenant, json, body } = ctx
  if (action === "compliance_get") {
    const { data } = await svc.from("tenant_compliance_providers").select(META).eq("tenant_id", tenant)
    return json({ providers: data || [] })
  }
  const kind = kindOf(body.kind)
  if (!kind) return json({ error: "Say which provider: tax or asp" }, 400)

  if (action === "compliance_save") {
    const provider = clean(body.provider, 40)
    if (kind === "tax" ? !isTaxProvider(provider) : !isAspProvider(provider)) return json({ error: "Unknown provider" }, 400)
    const apiKey = clean(body.api_key, 500)
    const accountId = clean(body.account_id, 200)
    const endpointRaw = clean(body.endpoint, 500)
    if (apiKey.length < 8) return json({ error: "Paste the API key from your provider" }, 400)
    const endpoint = endpointRaw ? safeEndpoint(endpointRaw) : null
    if (endpointRaw && !endpoint) return json({ error: "The endpoint must be an https address (private addresses are refused)" }, 400)
    const key = await secretBoxKey()
    const row = {
      tenant_id: tenant,
      kind,
      provider,
      credentials: await sealSecret(key, JSON.stringify({ apiKey, accountId: accountId || undefined, endpoint: endpoint || undefined }), tenant, "compliance"),
      key_last4: last4(apiKey),
      endpoint_host: endpoint ? new URL(endpoint).host : "",
      sandbox: body.sandbox !== false,
      dry_run: body.dry_run !== false,
      is_active: true,
      last_test_status: "untested",
      last_test_message: "",
      created_by: ctx.caller.appUserId,
      updated_at: new Date().toISOString(),
    }
    const { data, error } = await svc.from("tenant_compliance_providers").upsert(row, { onConflict: "tenant_id,kind" }).select(META).single()
    if (error) return json({ error: "Could not save" }, 500)
    return json({ provider: data })
  }

  if (action === "compliance_mode") {
    const { data, error } = await svc
      .from("tenant_compliance_providers")
      .update({ sandbox: body.sandbox !== false, dry_run: body.dry_run !== false, updated_at: new Date().toISOString() })
      .eq("tenant_id", tenant)
      .eq("kind", kind)
      .select(META)
      .maybeSingle()
    if (error || !data) return json({ error: "Save the provider first" }, 409)
    return json({ provider: data })
  }

  if (action === "compliance_test") {
    const found = await credentialsFor(svc, tenant, kind)
    if (!found) return json({ error: "Save the provider first" }, 409)
    const req = kind === "tax"
      ? taxProviderPing(found.row.provider as never, found.cred, found.row.sandbox)
      : aspPing(found.row.provider as never, found.cred)
    let ok = false
    let message = ""
    if ("problem" in req) message = String(req.problem)
    else {
      try {
        const r = await fetch(req.url, { ...(req.init as RequestInit), signal: AbortSignal.timeout(15000) })
        ok = r.status < 400 || r.status === 405
        message = ok ? "Connected" : `The provider answered ${r.status}`
      } catch (e) {
        message = `Could not reach the provider: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300)
      }
    }
    await svc.from("tenant_compliance_providers").update({ last_tested_at: new Date().toISOString(), last_test_status: ok ? "ok" : "failed", last_test_message: message }).eq("id", found.row.id)
    return json({ ok, message })
  }

  if (action === "compliance_disconnect") {
    await svc.from("tenant_compliance_providers").delete().eq("tenant_id", tenant).eq("kind", kind)
    return json({ ok: true })
  }
  return json({ error: "Unknown action" }, 400)
}

/** The reviewed document must match the stored invoice before anything is built or sent. */
function mismatch(doc: EDoc, inv: Record<string, unknown>): string | null {
  if (!doc || typeof doc !== "object" || !doc.breakdown) return "The document is missing."
  if (String(inv.reference_number || "") !== doc.number) return "The document number does not match the invoice."
  if (String(inv.currency || "AED") !== doc.currency) return "The currency does not match the invoice."
  const kind = inv.document_kind === "credit_note" ? "credit_note" : "invoice"
  if (kind !== doc.kind) return "The document type does not match the invoice."
  if (Math.abs(Math.abs(Number(inv.amount) || 0) - Math.abs(Number(doc.breakdown.grossTotal) || 0)) > 0.011) return "The document total does not match the invoice total."
  if (!inv.finalised_at) return "Only an issued invoice (with its number) can be sent as an e-invoice."
  if (!UUID.test(doc.uuid)) return "The document UUID is not valid."
  return null
}

async function einvoice(action: string, ctx: ExtensionContext): Promise<Response> {
  const { svc, tenant, json, body, caller } = ctx
  const { data: isFinance } = await caller.userDb.rpc("rr_is_manager_or_admin")
  if (isFinance !== true) return json({ error: "Only Finance (a manager) or an admin can send e-invoices" }, 403)

  const invoiceId = clean(body.invoice_id, 40)
  if (!UUID.test(invoiceId)) return json({ error: "Say which invoice" }, 400)
  // Read through the person's own access, so they can only send what they can see.
  const { data: inv } = await caller.userDb
    .from("invoices")
    .select("id, tenant_id, reference_number, currency, amount, document_kind, finalised_at, einvoice_status, einvoice_uuid, tax_breakdown, credits_invoice_id, asp_response_log")
    .eq("id", invoiceId)
    .maybeSingle()
  if (!inv || inv.tenant_id !== tenant) return json({ error: "Invoice not found" }, 404)
  const doc = body.document as EDoc
  const wrong = mismatch(doc, inv)
  if (wrong) return json({ error: wrong }, 400)
  if (inv.einvoice_uuid && inv.einvoice_uuid !== doc.uuid) return json({ error: "This invoice already has an e-invoice UUID; reload the page." }, 409)

  // The seller TRN must be the company's own.
  const { data: trnRow } = await svc.from("app_settings").select("value").eq("key", "trn").eq("tenant_id", tenant).maybeSingle()
  const companyTrn = String((trnRow as { value?: string } | null)?.value || "").replace(/\s/g, "")
  if (companyTrn && String(doc.seller.taxId || "").replace(/\s/g, "") !== companyTrn) return json({ error: "The seller TRN does not match your company settings." }, 400)

  const uae = doc.breakdown.country === "AE"
  const problems = (uae ? validatePintAe(doc as never) : []) as Problem[]
  const errors = blocking(problems as never) as Problem[]
  const standard = uae ? "PINT_AE" : "PEPPOL_BIS_3"
  const xml = uae ? buildPintAeXml(doc as never) : FORMAT_ADAPTERS.PEPPOL_BIS_3.build(doc as never).body
  const now = new Date().toISOString()
  const snapshot = inv.tax_breakdown ? {} : { tax_breakdown: doc.breakdown, tax_country: doc.breakdown.country, tax_profile_version: doc.breakdown.profileVersion }

  if (action === "einvoice_validate") {
    if (!errors.length && nextEInvoiceStatus(inv.einvoice_status, "validated")) {
      await svc.from("invoices").update({ einvoice_status: "validated", einvoice_uuid: doc.uuid, einvoice_validated_at: now, ...snapshot }).eq("id", inv.id)
    }
    return json({ ok: !errors.length, problems, standard })
  }

  // einvoice_transmit
  if (body.confirm !== true) return json({ error: "Press Confirm send: an e-invoice is only sent when a person confirms it." }, 400)
  if (errors.length) return json({ ok: false, problems, error: "Fix the problems before sending" }, 422)
  if (!nextEInvoiceStatus(inv.einvoice_status, "transmitted")) return json({ error: `This invoice is already ${inv.einvoice_status}.` }, 409)
  const found = await credentialsFor(svc, tenant, "asp")
  if (!found || !found.row.is_active) return json({ error: "Connect an e-invoicing provider in Settings > Tax and e-invoicing first." }, 409)

  const buyerTin = String(doc.buyer.taxId || "").replace(/\s/g, "").slice(0, 10)
  const result = await transmit({
    provider: found.row.provider as never,
    documentNumber: doc.number,
    documentUuid: doc.uuid,
    receiverId: uae && /^\d{10}$/.test(buyerTin) ? `0235:${buyerTin}` : undefined,
    xml,
    credentials: found.cred,
    sandbox: found.row.sandbox,
    dryRun: found.row.dry_run,
  })
  const log = [...((inv.asp_response_log as unknown[]) || []), { ...result.log, by: caller.appUserId, standard, reference: result.providerReference }].slice(-20)
  const status = result.status
  const patch: Record<string, unknown> = { asp_response_log: log, einvoice_uuid: doc.uuid, ...snapshot }
  if (nextEInvoiceStatus(inv.einvoice_status, status)) {
    patch.einvoice_status = status
    if (status === "validated") patch.einvoice_validated_at = now
    if (status === "transmitted") patch.einvoice_transmitted_at = now
    if (status === "cleared") {
      patch.einvoice_transmitted_at = now
      patch.einvoice_cleared_at = now
    }
  }
  const { error } = await svc.from("invoices").update(patch).eq("id", inv.id)
  if (error) return json({ error: "Sent, but the status could not be saved. Check the provider before trying again." }, 500)
  return json({ ok: status !== "rejected", status, message: result.message, dry_run: found.row.dry_run, sandbox: found.row.sandbox, reference: result.providerReference })
}

export const complianceExtension = {
  async status(svc: SupabaseClient, tenant: string): Promise<Record<string, string>> {
    const [rows, settings] = await Promise.all([
      svc.from("tenant_compliance_providers").select("kind, is_active, last_test_status").eq("tenant_id", tenant),
      svc.from("tenant_tax_settings").select("home_country").eq("tenant_id", tenant).maybeSingle(),
    ])
    const list = (rows.data || []) as { kind: string; is_active: boolean; last_test_status: string }[]
    const tax = list.find((r) => r.kind === "tax") || null
    const asp = list.find((r) => r.kind === "asp") || null
    return {
      // The built-in 196-country engine counts as set up once the home country is saved.
      tax: tax ? pill(tax) : settings.data ? "connected" : "not_configured",
      einvoicing: pill(asp),
    }
  },
  async handle(action: string, ctx: ExtensionContext): Promise<Response | null> {
    if (action.startsWith("einvoice_")) return await einvoice(action, ctx)
    if (action.startsWith("compliance_")) return await providers(action, ctx)
    return null
  },
}
