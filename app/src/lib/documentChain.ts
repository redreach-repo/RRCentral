/**
 * The document chain: quotation (and its revisions) -> client PO -> delivery
 * notes -> invoices -> payments. Pure assembly and summary; the loading is in
 * documentChainStore.ts. Links used:
 *   quote revisions    same base_reference
 *   PO -> quote        client_purchase_orders.quotation_id (#707)
 *   DN -> quote        delivery_notes.quote_ref
 *   DN -> PO / invoice delivery_notes.client_po_id / invoice_ref (#708)
 *   invoice -> quote   invoice made from the quote keeps the quote's number
 *   invoice -> PO      client_purchase_orders.invoice_id, client_po_drawdowns
 *   payment -> invoice payment_log.invoice_ref
 * Phase 2D (20261361090000), when that SQL is on the database:
 *   agreement -> quote legal_documents.quotation_id
 *   contract -> agreement / quote  service_contracts.legal_document_id / quotation_id
 *   obligation -> agreement        contract_obligations.legal_document_id
 *   milestone invoice              contract_obligations.invoice_id
 *   recurring invoice              invoices.service_contract_id
 */
import { compare, moneyOrZero, sub, sum, toNumber, zero } from './money/index'

export type ChainStart = { kind: 'quote' | 'po' | 'dn' | 'invoice' | 'agreement' | 'contract'; id: string }

export type ChainQuote = {
  id: string
  reference_number: string
  quote_id?: string
  status: string
  date?: string | null
  valid_until?: string | null
  amount?: number | null
  revision?: number | null
  base_reference?: string | null
  client?: string
}
export type ChainPo = {
  id: string
  po_number: string
  issued_on?: string | null
  amount?: number | null
  currency?: string | null
  status?: string
  quotation_id?: string | null
  invoice_id?: string | null
  after_quote_expiry?: boolean | null
  file_url?: string | null
}
export type ChainDn = {
  id: string
  reference_number: string
  date?: string | null
  status?: string
  quote_ref?: string
  client_po_id?: string | null
  invoice_ref?: string | null
}
export type ChainInvoice = {
  id: string
  reference_number: string
  date?: string | null
  amount?: number | null
  currency?: string | null
  status?: string
  payment_status?: string
}
export type ChainPayment = {
  id: string
  invoice_ref: string
  amount: number
  created_at?: string | null
  method?: string
}

export type ChainAgreement = {
  id: string
  title: string
  doc_type: string
  status: string
  agreement_number?: string
  version_no?: number | null
  signed_at?: string | null
  drive_url?: string
  quotation_id?: string | null
  client_id?: string | null
  crm_id?: string
  created_at?: string | null
}
export type ChainContract = {
  id: string
  title: string
  contract_number?: string
  status: string
  start_date?: string | null
  end_date?: string | null
  billing_cycle?: string
  fee_amount?: number | null
  currency?: string | null
  legal_document_id?: string | null
  quotation_id?: string | null
}
export type ChainObligation = {
  id: string
  title: string
  due_date?: string | null
  status: string
  legal_document_id?: string | null
  invoice_id?: string | null
}

export type DocumentChain = {
  client: string
  quotes: ChainQuote[]
  pos: ChainPo[]
  dns: ChainDn[]
  invoices: ChainInvoice[]
  payments: ChainPayment[]
  /** Phase 2D: empty until the revenue chain SQL is on the database. */
  agreements?: ChainAgreement[]
  contracts?: ChainContract[]
  obligations?: ChainObligation[]
}

export type ChainSummary = {
  invoiced: number
  paid: number
  balance: number
  /** Plain-words gaps, e.g. "No client PO linked yet". */
  gaps: string[]
}

function uniqBy<T>(rows: T[], key: (r: T) => string): T[] {
  const seen = new Set<string>()
  return rows.filter((r) => {
    const k = key(r)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

const byDate = <T extends { date?: string | null }>(a: T, b: T) => String(a.date || '').localeCompare(String(b.date || ''))

/** De-duplicated, in chain order: quotes by revision, the rest oldest first. */
export function assembleChain(raw: DocumentChain): DocumentChain {
  return {
    client: raw.client,
    quotes: uniqBy(raw.quotes, (q) => q.id).sort(
      (a, b) => (Number(a.revision) || 0) - (Number(b.revision) || 0) || byDate(a, b),
    ),
    pos: uniqBy(raw.pos, (p) => p.id).sort((a, b) => String(a.issued_on || '').localeCompare(String(b.issued_on || ''))),
    dns: uniqBy(raw.dns, (d) => d.id).sort(byDate),
    invoices: uniqBy(raw.invoices, (i) => i.id).sort(byDate),
    payments: uniqBy(raw.payments, (p) => p.id).sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))),
    agreements: uniqBy(raw.agreements || [], (a) => a.id).sort((a, b) =>
      String(a.created_at || '').localeCompare(String(b.created_at || '')),
    ),
    contracts: uniqBy(raw.contracts || [], (c) => c.id).sort((a, b) =>
      String(a.start_date || '').localeCompare(String(b.start_date || '')),
    ),
    obligations: uniqBy(raw.obligations || [], (o) => o.id).sort((a, b) =>
      String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')),
    ),
  }
}

/** The quote base number for revisions: base_reference, else the number without "-R1" / "_revision 1". */
export function quoteBase(q: Pick<ChainQuote, 'base_reference' | 'reference_number'>): string {
  const base = String(q.base_reference || '').trim()
  if (base) return base
  return String(q.reference_number || '')
    .trim()
    .replace(/(_revision\s+\d+|-R\d+)$/i, '')
}

/** The quote whose number a PO, delivery note or invoice follows: the live (non-superseded) latest revision. */
export function liveQuote(quotes: ChainQuote[]): ChainQuote | null {
  const live = quotes.filter((q) => q.status !== 'Superseded' && q.status !== 'Draft')
  const pool = live.length ? live : quotes
  return pool.length ? pool[pool.length - 1] : null
}

export function summarizeChain(chain: DocumentChain, today: string = new Date().toISOString().slice(0, 10)): ChainSummary {
  const live = chain.invoices.filter((i) => i.status !== 'Cancelled')
  const cur = 'AED'
  const invoiced = sum(live.map((i) => moneyOrZero(i.amount, cur)), cur)
  const liveRefs = new Set(live.map((i) => i.reference_number))
  const paid = sum(chain.payments.filter((p) => liveRefs.has(p.invoice_ref)).map((p) => moneyOrZero(p.amount, cur)), cur)
  const balance = sub(invoiced, paid)
  const gaps: string[] = []
  const lq = liveQuote(chain.quotes)
  if (chain.quotes.length && !chain.pos.length) gaps.push('No client PO linked yet')
  if (lq && !['Awarded', 'Superseded'].includes(lq.status) && chain.pos.length) {
    gaps.push(`Quote ${lq.reference_number} is ${lq.status}, not Awarded`)
  }
  if ((chain.quotes.length || chain.pos.length) && !chain.dns.length) gaps.push('No delivery note yet')
  if (chain.dns.length && !live.length) gaps.push('Delivered but not invoiced yet')
  const uninvoicedDns = chain.dns.filter((d) => !String(d.invoice_ref || '').trim() && !(d.quote_ref && liveRefs.has(d.quote_ref)))
  if (live.length && uninvoicedDns.length) {
    gaps.push(`${uninvoicedDns.length} delivery note${uninvoicedDns.length === 1 ? '' : 's'} not on an invoice`)
  }
  if (live.length && compare(balance, zero(cur)) > 0) gaps.push('Payment still owed')
  const agreements = (chain.agreements || []).filter((a) => a.status !== 'void')
  for (const a of agreements) {
    if (a.status !== 'signed') gaps.push(`${agreementName(a)} is not signed yet`)
  }
  const signed = agreements.filter((a) => a.status === 'signed')
  if (signed.length && !(chain.contracts || []).length && !live.length) {
    gaps.push('Signed, but no contract or invoice yet')
  }
  const overdueDuties = (chain.obligations || []).filter(
    (o) => o.status === 'open' && o.due_date && o.due_date < today,
  )
  if (overdueDuties.length) {
    gaps.push(`${overdueDuties.length} obligation${overdueDuties.length === 1 ? '' : 's'} past due`)
  }
  return { invoiced: toNumber(invoiced), paid: toNumber(paid), balance: toNumber(balance), gaps }
}

/** Where each document opens. */
export function chainHref(kind: 'quote' | 'invoice' | 'dn', id: string): string {
  return `/document/${kind === 'dn' ? 'delivery-note' : kind}/${id}`
}

/** "HM-CA-2026-0001 v2", else the title. */
export function agreementName(a: Pick<ChainAgreement, 'agreement_number' | 'version_no' | 'title'>): string {
  const n = String(a.agreement_number || '').trim()
  if (!n) return a.title || 'Agreement'
  return a.version_no && a.version_no > 1 ? `${n} v${a.version_no}` : n
}

export type ChainBadge = { key: string; label: string; tone: 'done' | 'open' | 'missing' }

/**
 * One line of badges for the chain: Quote, Agreement, Signed PDF, Obligations,
 * Contract, Invoiced. Steps that do not apply (no agreement on a goods quote)
 * are left out rather than shown as missing.
 */
export function chainBadges(chain: DocumentChain): ChainBadge[] {
  const out: ChainBadge[] = []
  const lq = liveQuote(chain.quotes)
  if (lq) out.push({ key: 'quote', label: `Quote ${lq.status}`, tone: ['Awarded', 'Accepted'].includes(lq.status) ? 'done' : 'open' })
  const agreements = (chain.agreements || []).filter((a) => a.status !== 'void')
  const contracts = chain.contracts || []
  if (agreements.length) {
    const signed = agreements.some((a) => a.status === 'signed')
    out.push({ key: 'agreement', label: signed ? 'Agreement signed' : 'Agreement not signed', tone: signed ? 'done' : 'open' })
    const pdf = agreements.some((a) => a.status === 'signed' && String(a.drive_url || '').trim())
    if (signed) out.push({ key: 'pdf', label: pdf ? 'Signed PDF filed' : 'Signed PDF not filed', tone: pdf ? 'done' : 'missing' })
  }
  const duties = chain.obligations || []
  if (duties.length) {
    const open = duties.filter((o) => o.status === 'open').length
    out.push({ key: 'obligations', label: open ? `${open} obligation${open === 1 ? '' : 's'} open` : 'Obligations done', tone: open ? 'open' : 'done' })
  }
  if (contracts.length) {
    const active = contracts.some((c) => c.status === 'active')
    out.push({ key: 'contract', label: active ? 'Contract active' : `Contract ${contracts[contracts.length - 1].status}`, tone: active ? 'done' : 'open' })
  }
  const live = chain.invoices.filter((i) => i.status !== 'Cancelled')
  if (live.length || agreements.length || contracts.length || lq) {
    out.push({
      key: 'invoiced',
      label: live.length ? `${live.length} invoice${live.length === 1 ? '' : 's'}` : 'Not invoiced',
      tone: live.length ? 'done' : 'missing',
    })
  }
  return out
}
