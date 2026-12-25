// Phase 4: loads the rows behind the Morning Briefing with the person's OWN
// session, so row level security decides scope (a staff member never sees HR
// documents of other people, a locked Sales user only their own clients).
// Every source is optional: a table this database does not have is skipped.

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { buildAlerts, buildBriefing, companyDocKind, hrDocKind, addDaysIso } from "./phase4.bundle.js"

type Row = Record<string, unknown>

async function rows(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  try {
    const { data, error } = await q
    return error ? [] : ((data || []) as Row[])
  } catch {
    return []
  }
}

export function dubaiToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" })
}

export async function loadBriefing(db: SupabaseClient, today = dubaiToday(), limit = 12) {
  const horizon = addDaysIso(today, 90)
  const [hrDocs, companyDocs, contracts, agreements, invoices, payments, quotes] = await Promise.all([
    rows(db.from("hr_employee_documents").select("id, doc_type, title, expires_on, hr_employees(full_name)").not("expires_on", "is", null).lte("expires_on", horizon).limit(200)),
    rows(db.from("company_documents").select("id, category, title, expires_on").not("expires_on", "is", null).lte("expires_on", horizon).limit(200)),
    rows(db.from("service_contracts").select("id, title, end_date, status").not("end_date", "is", null).lte("end_date", horizon).limit(200)),
    rows(db.from("legal_documents").select("id, title, end_date, status").not("end_date", "is", null).lte("end_date", horizon).is("deleted_at", null).limit(200)),
    rows(
      db
        .from("invoices")
        .select("id, reference_number, client, date, payment_terms, amount, currency, status, payment_status, document_kind")
        .neq("payment_status", "Paid")
        .is("deleted_at", null)
        .lte("date", today)
        .order("date", { ascending: true })
        .limit(300),
    ),
    rows(db.from("customer_payments").select("invoice_ref, amount_received").neq("invoice_ref", "").limit(5000)),
    rows(db.from("quotations").select("id, reference_number, client, sent_at, amount, currency, status").eq("status", "Sent").not("sent_at", "is", null).is("deleted_at", null).limit(300)),
  ])
  const paid = new Map<string, number>()
  for (const p of payments) paid.set(String(p.invoice_ref), (paid.get(String(p.invoice_ref)) || 0) + Number(p.amount_received || 0))
  const alerts = buildAlerts(
    {
      expiries: [
        ...hrDocs.map((d) => ({
          kind: hrDocKind(String(d.doc_type)),
          label: `${(d.hr_employees as Row | null)?.full_name || "Employee"} ${String(d.title || d.doc_type).replace(/_/g, " ")}`.trim(),
          expiresOn: String(d.expires_on),
          href: "/vault",
        })),
        ...companyDocs.map((d) => ({ kind: companyDocKind(String(d.category)), label: String(d.title || d.category), expiresOn: String(d.expires_on), href: "/vault" })),
        ...contracts.filter((c) => !/ended|cancel/i.test(String(c.status || ""))).map((c) => ({ kind: "contract", label: String(c.title), expiresOn: String(c.end_date), href: "/service-contracts" })),
        ...agreements.filter((a) => !/void/i.test(String(a.status || ""))).map((a) => ({ kind: "agreement", label: String(a.title), expiresOn: String(a.end_date), href: `/agreements/${a.id}` })),
      ],
      invoices: invoices
        .filter((i) => (i.document_kind || "invoice") === "invoice")
        .map((i) => ({
          id: String(i.id),
          reference: String(i.reference_number || ""),
          client: String(i.client || ""),
          date: String(i.date || ""),
          paymentTerms: String(i.payment_terms || ""),
          amount: Number(i.amount || 0),
          paid: paid.get(String(i.reference_number)) || 0,
          currency: String(i.currency || "AED"),
          status: String(i.status || ""),
          paymentStatus: String(i.payment_status || ""),
        })),
      quotes: quotes.map((q) => ({ id: String(q.id), reference: String(q.reference_number || ""), client: String(q.client || ""), sentOn: String(q.sent_at || ""), amount: Number(q.amount || 0), currency: String(q.currency || "AED") })),
    },
    today,
  )
  return buildBriefing(alerts, today, limit)
}
