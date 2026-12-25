import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, FileCheck2, Send } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { db } from '../../lib/db'
import { downloadBlob } from '../../lib/documents'
import { computeTax, taxLabel } from '../../lib/phase4/taxEngine'
import { countryCodeFrom, taxProfileFor } from '../../lib/phase4/taxCountries'
import { blocking, buildPeppolBis3Xml, buildPintAeXml, FORMAT_ADAPTERS, UAE_TRN, validatePintAe, type EDocument, type Problem } from '../../lib/phase4/einvoice'
import { einvoiceTransmit, einvoiceValidate, loadTaxSettings, type TaxSettings } from '../../lib/phase4/taxStore'
import { isCreditReasonCode } from '../../lib/phase4/einvoice'
import type { Invoice, LineItem, UserRole } from '../../lib/types'

type Party = { name: string; trn: string; address: string }

/** The customer's country: the last address line, then the TRN shape, then the home country. */
export function guessBuyerCountry(address: string, trn: string, home: string): string {
  const lines = address.split(/[\n,]+/).map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const code = countryCodeFrom(lines[i])
    if (code) return code
  }
  if (UAE_TRN.test(trn.replace(/\s/g, ''))) return 'AE'
  return home
}

const STATUS_TEXT: Record<string, string> = {
  not_sent: 'Not sent',
  validated: 'Checked',
  transmitted: 'Sent to provider',
  cleared: 'Cleared',
  rejected: 'Rejected',
}

/**
 * E-invoice tools on an invoice or credit note (Phase 4F): the tax breakdown,
 * Download XML (PINT AE in the UAE, Peppol BIS 3 elsewhere, or the country's
 * adapter format), the pre-flight check, and Send e-invoice behind a Confirm
 * send click for Finance (managers) and admins. Nothing is sent automatically.
 */
export default function EInvoicePanel({
  invoice,
  open,
  items,
  seller,
  buyer,
  dueDate,
  userRole,
  onChanged,
}: {
  invoice: Invoice
  /** Shown when the toolbar XML button was pressed, or always when e-invoicing is switched on. */
  open: boolean
  items: LineItem[]
  seller: Party
  buyer: Party
  dueDate?: string | null
  userRole: UserRole | null | undefined
  onChanged?: () => void | Promise<void>
}) {
  const { showToast } = useToast()
  const [settings, setSettings] = useState<(TaxSettings & { saved: boolean }) | null>(null)
  const [buyerCountry, setBuyerCountry] = useState('')
  const [aedRate, setAedRate] = useState('')
  const [serverProblems, setServerProblems] = useState<Problem[] | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState('')
  const finance = userRole === 'admin' || userRole === 'manager'

  const [originalInvoice, setOriginalInvoice] = useState<Pick<Invoice, 'reference_number' | 'date' | 'einvoice_uuid'> | null>(null)

  useEffect(() => {
    void loadTaxSettings().then(setSettings)
  }, [])

  useEffect(() => {
    if (!invoice.credits_invoice_id) return
    void db
      .from('invoices')
      .select('reference_number, date, einvoice_uuid')
      .eq('id', invoice.credits_invoice_id)
      .maybeSingle()
      .then(({ data }: { data: unknown }) => setOriginalInvoice((data as Pick<Invoice, 'reference_number' | 'date' | 'einvoice_uuid'> | null) || null))
  }, [invoice.credits_invoice_id])

  const home = settings?.home_country || 'AE'
  const country = buyerCountry || guessBuyerCountry(buyer.address, buyer.trn, home)
  const currency = invoice.currency || taxProfileFor(home)?.default_currency || 'AED'
  // Stable per invoice: the stored e-invoice UUID, else the invoice id (already a UUID).
  const uuid = invoice.einvoice_uuid || invoice.id

  const doc = useMemo<EDocument | null>(() => {
    try {
      const breakdown = computeTax(
        items.map((it) => ({ description: it.description, qty: it.qty, unitPrice: it.unit_price, category: Number(it.vat_rate) === 0 ? 'Z' : undefined })),
        {
          seller: { country: home, region: settings?.home_region, taxId: seller.trn },
          buyer: { country, taxId: buyer.trn },
          currency,
          usRatePercent: settings?.us_rate_percent ?? null,
          exportNote: settings?.export_note,
        },
      )
      const credit = invoice.document_kind === 'credit_note'
      return {
        kind: credit ? 'credit_note' : 'invoice',
        number: invoice.reference_number,
        issueDate: invoice.date || '',
        dueDate: dueDate || null,
        currency,
        aedRate: currency === 'AED' ? null : Number(aedRate) || null,
        uuid,
        seller: { name: seller.name, taxId: seller.trn.replace(/\s/g, ''), address: { street: seller.address.split('\n')[0], country: home } },
        buyer: { name: buyer.name, taxId: buyer.trn.replace(/\s/g, ''), address: { street: buyer.address.split('\n')[0], country } },
        breakdown,
        paymentTerms: invoice.payment_terms || undefined,
        original: credit && originalInvoice ? { number: originalInvoice.reference_number, issueDate: originalInvoice.date, uuid: invoice.original_einvoice_uuid || originalInvoice.einvoice_uuid || null } : undefined,
        reasonCode: isCreditReasonCode(invoice.credit_reason_code) ? invoice.credit_reason_code : null,
        reasonText: credit ? invoice.notes : null,
      }
    } catch {
      return null
    }
  }, [items, home, settings, seller, buyer, country, currency, aedRate, uuid, invoice, originalInvoice, dueDate])

  if (!settings || !doc || (!open && !settings.einvoicing_enabled)) return null
  const profile = taxProfileFor(home)
  const uae = home === 'AE'
  const problems = serverProblems || (uae ? validatePintAe(doc) : [])
  const errors = blocking(problems)
  const status = invoice.einvoice_status || 'not_sent'
  const mismatch = Math.abs(Math.abs(doc.breakdown.grossTotal) - Math.abs(Number(invoice.amount) || 0)) > 0.011
  const sent = status === 'transmitted' || status === 'cleared'

  function download() {
    if (!doc) return
    const standard = profile?.einvoicing_standard || 'UBL_2_1'
    const payload =
      standard === 'PINT_AE'
        ? { body: buildPintAeXml(doc), contentType: 'application/xml', ext: 'xml' }
        : standard === 'NIC_GST_IN' || standard === 'BIR_EIS_PH'
          ? { ...FORMAT_ADAPTERS[standard].build(doc), ext: 'json' }
          : standard === 'ZATCA_SA'
            ? { ...FORMAT_ADAPTERS.ZATCA_SA.build(doc), ext: 'xml' }
            : { body: buildPeppolBis3Xml(doc), contentType: 'application/xml', ext: 'xml' }
    const name = `${doc.kind === 'credit_note' ? 'credit-note' : 'invoice'}-${doc.number.replace(/[^A-Za-z0-9_-]+/g, '-')}.${payload.ext}`
    downloadBlob(new Blob([payload.body], { type: payload.contentType }), name)
    if (errors.length) showToast(`Downloaded, but ${errors.length} check(s) fail: fix them before you send it.`, 'error')
  }

  async function check() {
    if (!doc) return
    setBusy('check')
    try {
      const r = await einvoiceValidate(invoice.id, doc)
      setServerProblems(r.problems)
      showToast(r.ok ? 'All checks passed' : 'Some checks fail', r.ok ? 'success' : 'error')
      await onChanged?.()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function send() {
    if (!doc) return
    setBusy('send')
    try {
      const r = await einvoiceTransmit(invoice.id, doc)
      setConfirming(false)
      const mode = r.dry_run ? ' (dry run, nothing was sent)' : r.sandbox ? ' (sandbox)' : ''
      showToast(`${STATUS_TEXT[r.status] || r.status}: ${r.message}${mode}`, r.ok ? 'success' : 'error')
      await onChanged?.()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const btn = { appearance: 'none' as const, border: '1px solid #d0d0d5', borderRadius: 999, padding: '6px 12px', background: '#fff', color: '#111', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }

  return (
    <div className="no-print" style={{ inlineSize: 'min(900px, calc(100% - 24px))', margin: '16px auto 0', background: '#fff', color: '#111', borderRadius: 12, padding: '14px 18px', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>E-invoice</strong>
        <span style={{ padding: '2px 10px', borderRadius: 999, background: status === 'rejected' ? '#fde8e8' : sent ? '#e6f6ec' : '#f0f0f3', fontWeight: 600 }}>{STATUS_TEXT[status]}</span>
        <span style={{ color: '#555' }}>
          {taxLabel(doc.breakdown)} · VAT {doc.breakdown.taxTotal.toLocaleString('en-GB', { minimumFractionDigits: 2 })} {currency} · {profile?.country_name || home}, profile v{doc.breakdown.profileVersion}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', marginBlockStart: 10 }}>
        <label style={{ display: 'grid', gap: 4 }}>
          Customer country
          <select value={country} onChange={(e) => setBuyerCountry(e.target.value)} style={{ padding: 6, borderRadius: 8, border: '1px solid #d0d0d5' }} disabled={sent}>
            {[...new Set([country, home, 'AE', 'SA', 'OM', 'QA', 'BH', 'KW', 'GB', 'US', 'IN'])].map((c) => (
              <option key={c} value={c}>
                {taxProfileFor(c)?.country_name || c}
              </option>
            ))}
          </select>
        </label>
        {uae && currency !== 'AED' ? (
          <label style={{ display: 'grid', gap: 4 }}>
            AED per 1 {currency}
            <input value={aedRate} inputMode="decimal" onChange={(e) => setAedRate(e.target.value)} style={{ padding: 6, borderRadius: 8, border: '1px solid #d0d0d5', inlineSize: 110 }} />
          </label>
        ) : null}
        <button type="button" style={btn} onClick={download}>
          <Download size={14} aria-hidden /> Download {profile?.einvoicing_standard === 'NIC_GST_IN' || profile?.einvoicing_standard === 'BIR_EIS_PH' ? 'JSON' : 'XML'}
        </button>
        {finance && !sent ? (
          <button type="button" style={btn} disabled={Boolean(busy)} onClick={() => void check()}>
            <FileCheck2 size={14} aria-hidden /> {busy === 'check' ? 'Checking' : 'Check'}
          </button>
        ) : null}
        {finance && !sent && !confirming ? (
          <button type="button" style={btn} disabled={Boolean(busy) || errors.length > 0 || mismatch} onClick={() => setConfirming(true)}>
            <Send size={14} aria-hidden /> Send e-invoice
          </button>
        ) : null}
        {confirming ? (
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            Send {doc.number} to your e-invoicing provider?
            <button type="button" style={{ ...btn, background: '#111', color: '#fff', borderColor: '#111' }} disabled={busy === 'send'} onClick={() => void send()}>
              {busy === 'send' ? 'Sending' : 'Confirm send'}
            </button>
            <button type="button" style={btn} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        ) : null}
      </div>
      {doc.breakdown.note ? <p style={{ margin: '10px 0 0', color: '#555' }}>{doc.breakdown.note}</p> : null}
      {mismatch ? (
        <p style={{ margin: '10px 0 0', color: '#8a1c1c' }}>
          The worked-out total ({doc.breakdown.grossTotal}) differs from the invoice total ({invoice.amount}). Check the customer country and the line VAT before sending.
        </p>
      ) : null}
      {problems.length ? (
        <ul style={{ margin: '10px 0 0', paddingInlineStart: 18, display: 'grid', gap: 2 }}>
          {problems.map((p, i) => (
            <li key={i} style={{ color: p.severity === 'error' ? '#8a1c1c' : '#6b4e00' }}>
              {p.message}
            </li>
          ))}
        </ul>
      ) : uae ? (
        <p style={{ margin: '10px 0 0', color: '#1d6b3a' }}>PINT AE checks pass: TRN, TIN, Peppol ID, currency, VAT categories and rounding.</p>
      ) : null}
      {finance && !settings.saved ? (
        <p style={{ margin: '10px 0 0', color: '#555' }}>
          Set your home country and provider in <Link to="/settings/tax">Settings, Tax and e-invoicing</Link>.
        </p>
      ) : null}
    </div>
  )
}
