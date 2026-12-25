import { useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { FileUp } from 'lucide-react'
import Modal from '../Modal'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { canViewField } from '../../lib/fieldPermissions'
import { PAYMENT_METHODS } from '../../lib/config'
import type { Attachment, Expense, Quotation, Vendor } from '../../lib/types'
import { logActivity } from '../../lib/activity'
import { round2 } from '../../lib/lineItems'
import { formatAED } from '../../lib/money'
import { expenseChargesVat } from '../../lib/finance'
import { supplierInvoiceProfit } from '../../lib/supplierInvoiceParse'
import {
  clearSupplierInvoiceBlobs,
  loadQuoteSupplierExpenses,
  loadQuoteSupplierInvoiceAttachments,
  saveSupplierInvoiceForQuote,
} from '../../lib/supplierInvoiceStore'
import { resolveDealRef } from '../../lib/dealQuotes'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  fieldStyle,
  formGridStyle,
  inputStyle,
  labelStyle,
  selectStyle,
} from '../../lib/uiStyles'
import { errorMessage } from '../../lib/errors'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../../lib/listIo'
import { parseSupplierInvoiceForm } from '../../lib/schemas/supplierInvoice'

const SUPPLIER_INVOICE_CSV_HEADERS = [
  'kind',
  'date',
  'vendor',
  'category',
  'amount',
  'amount_ex_vat',
  'vat_amount',
  'payment_method',
  'supplier_invoice_no',
  'status',
  'notes',
  'file_name',
  'url',
] as const

function parseCsvNumber(raw: string): number {
  const n = Number(String(raw || '').replace(/,/g, '').trim())
  return Number.isFinite(n) ? round2(n) : 0
}

function pickPaymentMethod(raw: string): string {
  const v = raw.trim()
  if (!v) return PAYMENT_METHODS[0] || 'Bank transfer'
  const exact = PAYMENT_METHODS.find((m) => m.toLowerCase() === v.toLowerCase())
  return exact || v
}

type Props = {
  /** Quotation to record a supplier invoice for; null keeps the dialog closed. */
  quote: Quotation | null
  vendors: Vendor[]
  vatRate: number
  who: string
  onClose: () => void
  onSaved: () => void | Promise<void>
}

/** Record the supplier's invoice (cost + VAT) against a quotation's deal. */
export default function SupplierInvoiceModal({ quote, vendors, vatRate, who, onClose, onSaved }: Props) {
  const { showToast } = useToast()
  const { userRole } = useAuth()
  const showVendorTrn = canViewField(userRole, 'vendor.trn')
  const supplierInvoiceTarget = quote
  const [saving, setSaving] = useState(false)
  const [supplierInvoiceForm, setSupplierInvoiceForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    vendor: '',
    supplier_invoice_no: '',
    amount: 0,
    amount_ex_vat: 0,
    vat_amount: 0,
    charges_vat: true,
    payment_method: 'Bank transfer',
    notes: '',
  })
  const [supplierInvoiceDriveUrl, setSupplierInvoiceDriveUrl] = useState('')
  const [supplierInvoiceDriveTitle, setSupplierInvoiceDriveTitle] = useState('')
  const [supplierInvoiceAttachments, setSupplierInvoiceAttachments] = useState<Attachment[]>([])
  const [supplierInvoiceExpenses, setSupplierInvoiceExpenses] = useState<Expense[]>([])
  const [supplierInvoiceHint, setSupplierInvoiceHint] = useState('')
  const [vendorSuggest, setVendorSuggest] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const supplierInvoiceProfitPreview = useMemo(() => {
    if (!supplierInvoiceTarget) return null
    const exclusive = supplierInvoiceForm.charges_vat
      ? supplierInvoiceForm.amount_ex_vat
      : supplierInvoiceForm.amount > 0
        ? supplierInvoiceForm.amount
        : supplierInvoiceForm.amount_ex_vat
    return supplierInvoiceProfit({
      quoteAmount: Number(supplierInvoiceTarget.amount) || 0,
      quoteOffsetVat: Boolean(supplierInvoiceTarget.offset_vat),
      expenseExclusive: exclusive,
      expenseVat: supplierInvoiceForm.charges_vat ? supplierInvoiceForm.vat_amount : 0,
      vatRate,
    })
  }, [
    supplierInvoiceTarget,
    supplierInvoiceForm.amount,
    supplierInvoiceForm.amount_ex_vat,
    supplierInvoiceForm.vat_amount,
    supplierInvoiceForm.charges_vat,
    vatRate,
  ])

  const vendorMatches = useMemo(() => {
    const q = supplierInvoiceForm.vendor.trim().toLowerCase()
    if (!q) return vendors.slice(0, 8)
    return vendors.filter((v) => v.company_name.toLowerCase().includes(q)).slice(0, 8)
  }, [vendors, supplierInvoiceForm.vendor])

  useEffect(() => {
    if (quote) void openSupplierInvoice(quote)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote])

  async function openSupplierInvoice(q: Quotation) {
    setSupplierInvoiceForm({
      date: format(new Date(), 'yyyy-MM-dd'),
      vendor: '',
      supplier_invoice_no: '',
      amount: 0,
      amount_ex_vat: 0,
      vat_amount: 0,
      charges_vat: true,
      payment_method: PAYMENT_METHODS[0] || 'Bank transfer',
      notes: '',
    })
    setSupplierInvoiceDriveUrl('')
    setSupplierInvoiceDriveTitle('')
    setSupplierInvoiceHint(
      'Upload the PDF to Google Drive, then paste the share link here. Old PDF blobs in Supabase are cleared automatically.',
    )
    try {
      // Free Supabase space from legacy data-URL supplier PDFs.
      try {
        const cleared = await clearSupplierInvoiceBlobs()
        if (cleared.quoteAttachments || cleared.expenseAttachments) {
          showToast(
            `Cleared ${cleared.quoteAttachments + cleared.expenseAttachments} stored PDF blob(s) from Supabase`,
            'success',
          )
        }
      } catch {
        /* ignore purge errors */
      }

      const [atts, exps] = await Promise.all([
        loadQuoteSupplierInvoiceAttachments(q),
        loadQuoteSupplierExpenses(q),
      ])
      // Prefer Google Drive https links; hide leftover data-URL blobs from the list.
      const links = atts.filter((a) => !String(a.url || '').startsWith('data:'))
      setSupplierInvoiceAttachments(links)
      setSupplierInvoiceExpenses(exps)
      const latestLink = links[0]
      if (latestLink) {
        setSupplierInvoiceDriveUrl(latestLink.url || '')
        setSupplierInvoiceDriveTitle(latestLink.file_name || '')
      }
      const latest = exps[0]
      if (latest) {
        const extraNotes = String(latest.notes || '')
          .split(/\n/)
          .map((l) => l.trim())
          .filter((l) => l && !/^payment to\b/i.test(l))
          .join('\n')
        const charges_vat = expenseChargesVat(latest)
        const amount = Number(latest.amount) || 0
        const amount_ex_vat =
          latest.amount_ex_vat != null && Number.isFinite(Number(latest.amount_ex_vat))
            ? Number(latest.amount_ex_vat)
            : charges_vat
              ? 0
              : amount
        const vat_amount =
          latest.vat_amount != null && Number.isFinite(Number(latest.vat_amount))
            ? Number(latest.vat_amount)
            : 0
        setSupplierInvoiceForm({
          date: latest.date ? latest.date.slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
          vendor: latest.vendor || '',
          supplier_invoice_no: latest.supplier_invoice_no || '',
          amount,
          amount_ex_vat,
          vat_amount,
          charges_vat,
          payment_method: latest.payment_method || PAYMENT_METHODS[0] || 'Bank transfer',
          notes: extraNotes,
        })
      }
    } catch (e) {
      showToast(errorMessage(e, 'Could not load supplier invoices'), 'error')
      setSupplierInvoiceAttachments([])
      setSupplierInvoiceExpenses([])
    }
  }

  async function importSupplierInvoiceCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, rows)
      if (!objects.length) {
        showToast('No supplier invoice rows in CSV', 'error')
        return
      }

      const expenseRow =
        objects.find((r) => {
          const kind = String(r.kind || '').trim().toLowerCase()
          return kind === 'expense' || (!kind && (r.vendor || r.amount || r.amount_ex_vat))
        }) || null
      const attachmentRow =
        objects.find((r) => String(r.kind || '').trim().toLowerCase() === 'attachment' && String(r.url || '').trim()) ||
        objects.find((r) => String(r.url || '').trim()) ||
        null

      if (!expenseRow && !attachmentRow) {
        showToast('CSV had no matching expense or attachment rows', 'error')
        return
      }

      if (expenseRow) {
        const amountIn = parseCsvNumber(String(expenseRow.amount ?? ''))
        const exIn = parseCsvNumber(String(expenseRow.amount_ex_vat ?? ''))
        const vatIn = parseCsvNumber(String(expenseRow.vat_amount ?? ''))
        const charges_vat = vatIn > 0 || (amountIn > 0 && exIn > 0 && amountIn > exIn)
        let amount_ex_vat: number
        let vat_amount: number
        let amount: number
        if (!charges_vat) {
          amount = amountIn || exIn
          amount_ex_vat = amount
          vat_amount = 0
        } else {
          amount_ex_vat =
            exIn > 0 ? exIn : amountIn > 0 && vatRate > 0 ? round2(amountIn / (1 + vatRate)) : amountIn
          vat_amount = vatIn > 0 ? vatIn : round2(Math.max(0, (amountIn || amount_ex_vat) - amount_ex_vat))
          amount = amountIn > 0 ? amountIn : round2(amount_ex_vat + vat_amount)
        }
        const dateRaw = String(expenseRow.date || '').trim().slice(0, 10)
        setSupplierInvoiceForm({
          date: /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : format(new Date(), 'yyyy-MM-dd'),
          vendor: String(expenseRow.vendor || '').trim(),
          supplier_invoice_no: String(expenseRow.supplier_invoice_no || '').trim(),
          amount,
          amount_ex_vat,
          vat_amount,
          charges_vat,
          payment_method: pickPaymentMethod(String(expenseRow.payment_method || '')),
          notes: String(expenseRow.notes || ''),
        })
      }

      if (attachmentRow) {
        const url = String(attachmentRow.url || '').trim()
        if (url) {
          setSupplierInvoiceDriveUrl(url)
          setSupplierInvoiceDriveTitle(String(attachmentRow.file_name || '').trim())
        }
      }

      showToast('Supplier invoice CSV loaded into the form', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Supplier invoice CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  async function saveSupplierInvoice() {
    if (!supplierInvoiceTarget) return
    const parsed = parseSupplierInvoiceForm({
      ...supplierInvoiceForm,
      drive_url: supplierInvoiceDriveUrl,
      drive_title: supplierInvoiceDriveTitle,
      existing_drive_url: supplierInvoiceAttachments[0]?.url,
    })
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    const form = parsed.data
    const linkUrl = form.drive_url
    setSaving(true)
    try {
      let amount_ex_vat: number
      let vat_amount: number
      let amount: number
      if (!form.charges_vat) {
        amount = round2(form.amount > 0 ? form.amount : form.amount_ex_vat)
        amount_ex_vat = amount
        vat_amount = 0
      } else {
        amount_ex_vat =
          form.amount_ex_vat > 0
            ? round2(form.amount_ex_vat)
            : round2(form.amount / (1 + vatRate))
        vat_amount =
          form.vat_amount > 0
            ? round2(form.vat_amount)
            : round2(Math.max(0, form.amount - amount_ex_vat))
        amount = form.amount > 0 ? round2(form.amount) : round2(amount_ex_vat + vat_amount)
      }

      const result = await saveSupplierInvoiceForQuote({
        quote: supplierInvoiceTarget,
        driveLink: linkUrl
          ? {
              url: linkUrl,
              title: form.drive_title || form.supplier_invoice_no || 'Supplier invoice',
            }
          : null,
        uploadedBy: who,
        vendor: form.vendor,
        date: form.date || null,
        amount,
        amount_ex_vat,
        vat_amount,
        payment_method: form.payment_method,
        notes: form.notes,
        supplier_invoice_no: form.supplier_invoice_no,
        expenseId: supplierInvoiceExpenses[0]?.id,
        vatRate,
      })
      await logActivity(
        'save_supplier_invoice',
        'quotation',
        result.quoteRef,
        `${form.vendor} · ${formatAED(amount)}`,
        who,
      )
      showToast(
        vat_amount > 0
          ? `Supplier invoice saved on deal ${result.dealRef || result.quoteRef}. VAT paid ${formatAED(vat_amount)}; cost shared across branch quotes when they have revenue.`
          : `Supplier invoice saved on deal ${result.dealRef || result.quoteRef} with no VAT; cost shared across branch quotes when they have revenue.`,
        'success',
      )
      onClose()
      await onSaved()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save supplier invoice'), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!supplierInvoiceTarget}
      title={`Supplier invoice · ${supplierInvoiceTarget?.reference_number || supplierInvoiceTarget?.quote_id || ''}`}
      onClose={onClose}
      width={640}
    >
      <p style={{ color: colors.muted, fontSize: 14, marginTop: 0, lineHeight: 1.5 }}>
        Store the PDF on <strong style={{ color: colors.text }}>Google Drive</strong>, then paste
        the share link on this quotation’s deal (
        {supplierInvoiceTarget ? resolveDealRef(supplierInvoiceTarget) : '-'}). A matching expense
        is created for finance reports. Branch quotes on the same deal share the supplier cost.
      </p>
      <div style={fieldStyle}>
        <label style={labelStyle}>
          <FileUp size={12} style={{ marginRight: 4 }} />
          Google Drive share link
        </label>
        <input
          style={inputStyle}
          value={supplierInvoiceDriveUrl}
          onChange={(e) => setSupplierInvoiceDriveUrl(e.target.value)}
          placeholder="https://drive.google.com/…"
        />
        <input
          style={{ ...inputStyle, marginTop: 8 }}
          value={supplierInvoiceDriveTitle}
          onChange={(e) => setSupplierInvoiceDriveTitle(e.target.value)}
          placeholder="Link title (optional) - e.g. Uniforms INV-8821"
        />
        {supplierInvoiceHint ? (
          <p style={{ margin: '6px 0 0', fontSize: 13, color: colors.muted }}>{supplierInvoiceHint}</p>
        ) : null}
      </div>
      <div style={formGridStyle}>
        <div style={fieldStyle}>
          <label style={labelStyle}>Date</label>
          <input
            type="date"
            style={inputStyle}
            value={supplierInvoiceForm.date}
            onChange={(e) => setSupplierInvoiceForm((f) => ({ ...f, date: e.target.value }))}
          />
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle}>Invoice number (from their PDF)</label>
          <input
            style={inputStyle}
            value={supplierInvoiceForm.supplier_invoice_no}
            onChange={(e) =>
              setSupplierInvoiceForm((f) => ({ ...f, supplier_invoice_no: e.target.value }))
            }
            placeholder="e.g. INV-8821 - not a vendor ID"
          />
          <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.muted }}>
            The number on the supplier’s tax invoice. You do not register a vendor number.
          </p>
        </div>
        <div style={{ ...fieldStyle, position: 'relative' }}>
          <label style={labelStyle}>Vendor company *</label>
          <input
            style={inputStyle}
            value={supplierInvoiceForm.vendor}
            onChange={(e) => {
              setSupplierInvoiceForm((f) => ({ ...f, vendor: e.target.value }))
              setVendorSuggest(true)
            }}
            onFocus={() => setVendorSuggest(true)}
            onBlur={() => window.setTimeout(() => setVendorSuggest(false), 150)}
            placeholder="Company name from the invoice"
          />
          {vendorSuggest && vendorMatches.length > 0 ? (
            <div
              style={{
                position: 'absolute',
                zIndex: 5,
                left: 0,
                right: 0,
                top: '100%',
                background: 'var(--surface-overlay)',
                border: `1px solid ${colors.border}`,
                borderRadius: 12,
                boxShadow: 'var(--elevation-mid)',
                maxHeight: 180,
                overflow: 'auto',
              }}
            >
              {vendorMatches.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 12px',
                    background: 'transparent',
                    border: 'none',
                    color: colors.text,
                    cursor: 'pointer',
                    fontSize: 13,
                  }}
                  onMouseDown={() => {
                    setSupplierInvoiceForm((f) => ({ ...f, vendor: v.company_name }))
                    setVendorSuggest(false)
                  }}
                >
                  {v.company_name}
                  {showVendorTrn && v.trn ? (
                    <span style={{ color: colors.muted2, marginLeft: 8 }}>TRN {v.trn}</span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
          <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.muted }}>
            Pick a registered vendor or type a new company - saving registers them under Vendors.
          </p>
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle}>Payment method</label>
          <select
            style={selectStyle}
            value={supplierInvoiceForm.payment_method}
            onChange={(e) =>
              setSupplierInvoiceForm((f) => ({ ...f, payment_method: e.target.value }))
            }
          >
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
        <label
          style={{
            ...fieldStyle,
            gridColumn: '1 / -1',
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 8,
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={supplierInvoiceForm.charges_vat}
            onChange={(e) => {
              const charges_vat = e.target.checked
              setSupplierInvoiceForm((f) => {
                const base = f.amount > 0 ? f.amount : f.amount_ex_vat
                if (!charges_vat) {
                  const amount = round2(base)
                  return { ...f, charges_vat, amount, amount_ex_vat: amount, vat_amount: 0 }
                }
                const amount_ex_vat = f.amount_ex_vat > 0 ? round2(f.amount_ex_vat) : round2(base)
                const vat_amount = round2(amount_ex_vat * vatRate)
                return {
                  ...f,
                  charges_vat,
                  amount_ex_vat,
                  vat_amount,
                  amount: round2(amount_ex_vat + vat_amount),
                }
              })
            }}
          />
          <span style={{ fontSize: 13, color: colors.text, lineHeight: 1.4 }}>
            Charge VAT on this invoice
            <span style={{ display: 'block', color: colors.muted, fontSize: 12 }}>
              Turn off for vendors that do not charge VAT. The amount is saved as-is with AED 0 VAT.
            </span>
          </span>
        </label>
        {supplierInvoiceForm.charges_vat ? (
          <>
            <div style={fieldStyle}>
              <label style={labelStyle}>Amount ex-VAT</label>
              <input
                type="number"
                step="0.01"
                style={inputStyle}
                value={supplierInvoiceForm.amount_ex_vat || ''}
                onChange={(e) => {
                  const amount_ex_vat = round2(Number(e.target.value) || 0)
                  const vat_amount = round2(amount_ex_vat * vatRate)
                  setSupplierInvoiceForm((f) => ({
                    ...f,
                    amount_ex_vat,
                    vat_amount,
                    amount: round2(amount_ex_vat + vat_amount),
                  }))
                }}
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>VAT paid</label>
              <input
                type="number"
                step="0.01"
                style={inputStyle}
                value={supplierInvoiceForm.vat_amount || ''}
                onChange={(e) => {
                  const vat_amount = round2(Number(e.target.value) || 0)
                  setSupplierInvoiceForm((f) => ({
                    ...f,
                    vat_amount,
                    amount: round2((Number(f.amount_ex_vat) || 0) + vat_amount),
                  }))
                }}
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>Total incl. VAT</label>
              <input
                type="number"
                step="0.01"
                style={inputStyle}
                value={supplierInvoiceForm.amount || ''}
                onChange={(e) => {
                  const amount = round2(Number(e.target.value) || 0)
                  const amount_ex_vat = vatRate > 0 ? round2(amount / (1 + vatRate)) : amount
                  setSupplierInvoiceForm((f) => ({
                    ...f,
                    amount,
                    amount_ex_vat,
                    vat_amount: round2(amount - amount_ex_vat),
                  }))
                }}
              />
            </div>
          </>
        ) : (
          <div style={fieldStyle}>
            <label style={labelStyle}>Amount (no VAT)</label>
            <input
              type="number"
              step="0.01"
              style={inputStyle}
              value={supplierInvoiceForm.amount || ''}
              onChange={(e) => {
                const amount = round2(Number(e.target.value) || 0)
                setSupplierInvoiceForm((f) => ({
                  ...f,
                  amount,
                  amount_ex_vat: amount,
                  vat_amount: 0,
                }))
              }}
            />
          </div>
        )}
      </div>
      {supplierInvoiceProfitPreview ? (
        <div style={{ ...cardStyle, padding: 12, marginTop: 8, fontSize: 13, lineHeight: 1.55 }}>
          <div>
            Customer revenue (ex-VAT):{' '}
            <strong>{formatAED(supplierInvoiceProfitPreview.revenueExclusive)}</strong>
          </div>
          <div>
            Supplier cost (ex-VAT):{' '}
            <strong>{formatAED(supplierInvoiceProfitPreview.expenseExclusive)}</strong>
          </div>
          <div>
            VAT paid: <strong>{formatAED(supplierInvoiceProfitPreview.expenseVat)}</strong>
          </div>
          <div>
            Gross profit:{' '}
            <strong
              style={{
                color:
                  supplierInvoiceProfitPreview.profit >= 0 ? colors.success : colors.danger,
              }}
            >
              {formatAED(supplierInvoiceProfitPreview.profit)}
            </strong>{' '}
            <span style={{ color: colors.muted2 }}>
              ({supplierInvoiceProfitPreview.marginPct}% margin)
            </span>
          </div>
        </div>
      ) : null}
      <div style={fieldStyle}>
        <label style={labelStyle}>Notes</label>
        <textarea
          style={{ ...inputStyle, minHeight: 60, resize: 'vertical' }}
          value={supplierInvoiceForm.notes}
          onChange={(e) => setSupplierInvoiceForm((f) => ({ ...f, notes: e.target.value }))}
        />
      </div>
      {supplierInvoiceAttachments.length > 0 ? (
        <div style={fieldStyle}>
          <label style={labelStyle}>Google Drive links on this quotation</label>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13 }}>
            {supplierInvoiceAttachments.map((a) => (
              <li key={a.id}>
                <a href={a.url} target="_blank" rel="noreferrer" style={{ color: colors.accentText }}>
                  {a.file_name || 'Supplier invoice'}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <input
          ref={importInputRef}
          type="file"
          accept=".csv,text/csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void importSupplierInvoiceCsv(file)
          }}
        />
        <button
          type="button"
          style={buttonSecondaryStyle}
          disabled={importing}
          onClick={() => importInputRef.current?.click()}
        >
          {importing ? 'Importing…' : 'Import CSV'}
        </button>
        {supplierInvoiceExpenses.length > 0 || supplierInvoiceAttachments.length > 0 ? (
          <button
            type="button"
            style={buttonSecondaryStyle}
            onClick={() => {
              const ref = quote?.reference_number || 'quote'
              const expenseRows = supplierInvoiceExpenses.map((e) => ({
                kind: 'expense',
                date: e.date || '',
                vendor: e.vendor,
                category: e.category,
                amount: e.amount,
                amount_ex_vat: e.amount_ex_vat ?? '',
                vat_amount: e.vat_amount ?? '',
                payment_method: e.payment_method,
                supplier_invoice_no: e.supplier_invoice_no || '',
                status: e.status || '',
                notes: e.notes || '',
                file_name: '',
                url: '',
              }))
              const attachmentRows = supplierInvoiceAttachments.map((a) => ({
                kind: 'attachment',
                date: a.uploaded_at || '',
                vendor: '',
                category: '',
                amount: '',
                amount_ex_vat: '',
                vat_amount: '',
                payment_method: '',
                supplier_invoice_no: '',
                status: '',
                notes: '',
                file_name: a.file_name || '',
                url: a.url || '',
              }))
              exportListCsv(
                `supplier-invoice-${ref}.csv`,
                [...SUPPLIER_INVOICE_CSV_HEADERS],
                [...expenseRows, ...attachmentRows],
              )
              showToast('Supplier invoice CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
        ) : null}
        <button
          type="button"
          style={buttonSecondaryStyle}
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          style={buttonPrimaryStyle}
          disabled={saving}
          onClick={() => void saveSupplierInvoice()}
        >
          {saving ? 'Saving…' : 'Save on quotation'}
        </button>
      </div>
    </Modal>
  )
}
