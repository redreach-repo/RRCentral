/**
 * A finalised invoice (it has its RR number): it can't be edited. Status can
 * still move (Sent, Awarded); corrections go through a credit note, made here
 * from the invoice's lines (supabase/migrations/20261347090000_invoice_lock_credit_notes.sql).
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import Modal from '../Modal'
import { db } from '../../lib/db'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { formatMoneyAmount } from '../../lib/currency'
import { logActivity } from '../../lib/activity'
import { calcTotals, loadLineItems, newDraftLine, saveLineItems, savedVatRate } from '../../lib/lineItems'
import { VAT_RATE } from '../../lib/config'
import { creditNoteProblem, creditTotal, creditedOn, isCreditNote, type CreditLine } from '../../lib/invoiceLock'
import { canGenerateInvoiceReceipt } from '../../lib/invoiceReceipt'
import type { Invoice } from '../../lib/types'
import { CREDIT_REASONS, type CreditReasonCode } from '../../lib/phase4/einvoice'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors, fieldStyle, inputStyle, labelStyle } from '../../lib/uiStyles'

const STATUSES = ['Sent', 'Awarded'] as const

export default function FinalisedInvoiceModal({
  invoice,
  allInvoices,
  canWrite,
  who,
  onClose,
  onChanged,
}: {
  invoice: Invoice | null
  /** Every invoice loaded, to add up credit notes already issued. */
  allInvoices: Invoice[]
  canWrite: boolean
  who: string
  onClose: () => void
  onChanged: () => void | Promise<void>
}) {
  const { showToast } = useToast()
  const [mode, setMode] = useState<'view' | 'credit'>('view')
  const [status, setStatus] = useState('Sent')
  const [lines, setLines] = useState<CreditLine[]>([])
  const [vatRate, setVatRate] = useState(VAT_RATE)
  const [reason, setReason] = useState('')
  const [reasonCode, setReasonCode] = useState<CreditReasonCode | ''>('')
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'))
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!invoice) return
    setMode('view')
    setStatus(STATUSES.includes(invoice.status as (typeof STATUSES)[number]) ? invoice.status : 'Sent')
    setReason('')
    setReasonCode('')
    setDate(format(new Date(), 'yyyy-MM-dd'))
  }, [invoice])

  const currency = invoice?.currency || 'AED'
  const credited = useMemo(() => (invoice ? creditedOn(invoice.id, allInvoices) : 0), [invoice, allInvoices])
  const credits = useMemo(
    () => (invoice ? allInvoices.filter((c) => c.credits_invoice_id === invoice.id && isCreditNote(c)) : []),
    [invoice, allInvoices],
  )
  const totals = creditTotal(lines, vatRate)
  const left = invoice ? Number(invoice.amount) - credited : 0
  const creditNote = invoice ? isCreditNote(invoice) : false

  async function startCredit() {
    if (!invoice) return
    try {
      const items = await loadLineItems('Invoice', invoice.reference_number)
      setVatRate(savedVatRate(items, VAT_RATE))
      setLines(
        items.map((it) => ({
          description: it.description,
          qty: Number(it.qty) || 0,
          unit_price: Number(it.unit_price) || 0,
          include: false,
          personnel_id: it.personnel_id || null,
        })),
      )
      setMode('credit')
    } catch (e) {
      showToast(errorMessage(e, 'Could not load the invoice lines'), 'error')
    }
  }

  async function saveStatus() {
    if (!invoice || status === invoice.status) return onClose()
    setSaving(true)
    try {
      const { error } = await db
        .from('invoices')
        .update({ status, updated_by: who, updated_at: new Date().toISOString() })
        .eq('id', invoice.id)
      if (error) throw error
      await logActivity('invoice_status', 'invoice', invoice.reference_number, status, who)
      showToast('Status saved', 'success')
      await onChanged()
      onClose()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the status'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function issueCreditNote() {
    if (!invoice) return
    const problem = creditNoteProblem(lines, reason, totals.total, Number(invoice.amount), credited)
    if (problem) return showToast(problem, 'error')
    if (!reasonCode) return showToast('Pick a reason code for the credit note.', 'error')
    // Same rounding as the printed lines, so the credit note total matches its lines.
    const draft = lines
      .filter((l) => l.include)
      .map((l) =>
        newDraftLine({
          description: l.description.trim(),
          qty: Number(l.qty),
          unit_price: -Math.abs(Number(l.unit_price)),
          personnel_id: l.personnel_id || null,
        }),
      )
    const amount = calcTotals(draft, vatRate, undefined, currency).total
    if (-amount > left + 0.01) return showToast('The credit is more than what is left to credit on this invoice.', 'error')
    setSaving(true)
    let createdId = ''
    try {
      const { data, error } = await db
        .from('invoices')
        .insert({
          client: invoice.client,
          ...(invoice.client_id !== undefined ? { client_id: invoice.client_id } : {}),
          ...(invoice.account_id !== undefined ? { account_id: invoice.account_id } : {}),
          vertical: invoice.vertical,
          reference_number: '',
          date,
          description: `Credit note against Tax Invoice ${invoice.reference_number}${invoice.date ? ` dated ${invoice.date}` : ''}: ${reason.trim()}`,
          amount,
          currency,
          document_kind: 'credit_note',
          credits_invoice_id: invoice.id,
          // Only once the Phase 4F SQL has added the column (rows then carry einvoice_status).
          ...(invoice.einvoice_status !== undefined ? { credit_reason_code: reasonCode } : {}),
          payment_terms: '',
          moq: '',
          notes: reason.trim(),
          delivery_terms: '',
          created_by: who,
          updated_by: who,
        })
        .select('id, reference_number')
        .single()
      if (error) throw error
      const cn = data as { id: string; reference_number: string }
      createdId = cn.id
      await saveLineItems('Invoice', cn.reference_number, draft, vatRate)
      createdId = ''
      await logActivity('credit_note', 'invoice', invoice.reference_number, `${cn.reference_number} · ${amount}`, who)
      showToast(`Credit note ${cn.reference_number} issued. Open it from the invoice list to print or email.`, 'success')
      await onChanged()
      onClose()
    } catch (e) {
      // Don't leave a credit note without lines behind (the database allows this within minutes).
      if (createdId) await db.from('invoices').delete().eq('id', createdId)
      showToast(errorMessage(e, 'Could not issue the credit note'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const setLine = (i: number, patch: Partial<CreditLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  if (!invoice) return null
  const title = creditNote ? `Credit note ${invoice.reference_number}` : `Tax invoice ${invoice.reference_number}`

  return (
    <Modal open={!!invoice} title={mode === 'credit' ? `Credit note for ${invoice.reference_number}` : title} onClose={onClose} width={760}>
      {mode === 'view' ? (
        <>
          <p style={{ margin: '0 0 12px', fontSize: 14, lineHeight: 1.5 }}>
            {creditNote
              ? 'Credit notes are final as soon as they are issued and cannot be changed.'
              : 'This invoice has its RR number, so it is final and cannot be edited, cancelled or deleted. To correct it, issue a credit note. Payments, status, card links and archiving still work.'}
          </p>
          <div style={{ fontSize: 13, marginBottom: 12 }}>
            {invoice.client} · {invoice.date || ''} · {formatMoneyAmount(Number(invoice.amount), currency)}
            {credited > 0 ? (
              <div style={{ color: colors.muted }}>
                Credited {formatMoneyAmount(credited, currency)} ({credits.map((c) => c.reference_number).join(', ')}); left{' '}
                {formatMoneyAmount(left, currency)}
              </div>
            ) : null}
          </div>
          {!creditNote && canWrite ? (
            <div style={{ ...fieldStyle, maxWidth: 240 }}>
              <label style={labelStyle} htmlFor="fin-status">Status</label>
              <select id="fin-status" style={inputStyle} value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
            <Link to={`/document/invoice/${invoice.id}`} style={{ ...buttonSecondaryStyle, textDecoration: 'none' }}>
              PDF / Email
            </Link>
            {canGenerateInvoiceReceipt(invoice) ? (
              <Link to={`/document/receipt/${invoice.id}`} style={{ ...buttonSecondaryStyle, textDecoration: 'none' }}>
                Receipt
              </Link>
            ) : null}
            {!creditNote && canWrite && left > 0.009 ? (
              <button type="button" style={buttonSecondaryStyle} onClick={() => void startCredit()}>
                Issue credit note
              </button>
            ) : null}
            {!creditNote && canWrite ? (
              <button type="button" style={buttonPrimaryStyle} disabled={saving} onClick={() => void saveStatus()}>
                Save status
              </button>
            ) : (
              <button type="button" style={buttonPrimaryStyle} onClick={onClose}>
                Close
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: colors.muted }}>
            Tick the lines to credit and change the quantity or price for a part credit (for example days not worked).
            Amounts are before VAT; VAT is worked out at the invoice's rate. Up to {formatMoneyAmount(left, currency)} can
            still be credited. The credit note gets its own number (CN-{date.slice(0, 4)}-…) and cannot be changed after.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: colors.muted }}>
                  <th style={{ padding: 4 }}>Credit</th>
                  <th style={{ padding: 4 }}>Description</th>
                  <th style={{ padding: 4, width: 80 }}>Qty</th>
                  <th style={{ padding: 4, width: 120 }}>Unit price</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--border)' }}>
                    <td style={{ padding: 4 }}>
                      <input
                        type="checkbox"
                        aria-label={`Credit line ${i + 1}`}
                        checked={l.include}
                        onChange={(e) => setLine(i, { include: e.target.checked })}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        aria-label={`Line ${i + 1} description`}
                        style={inputStyle}
                        value={l.description}
                        onChange={(e) => setLine(i, { description: e.target.value })}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        aria-label={`Line ${i + 1} quantity`}
                        inputMode="decimal"
                        style={inputStyle}
                        value={String(l.qty)}
                        onChange={(e) => setLine(i, { qty: Number(e.target.value) || 0 })}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        aria-label={`Line ${i + 1} unit price`}
                        inputMode="decimal"
                        style={inputStyle}
                        value={String(l.unit_price)}
                        onChange={(e) => setLine(i, { unit_price: Number(e.target.value) || 0 })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            style={{ ...buttonSecondaryStyle, marginTop: 8, padding: '4px 10px', fontSize: 12 }}
            onClick={() => setLines((ls) => [...ls, { description: '', qty: 1, unit_price: 0, include: true }])}
          >
            Add a line
          </button>
          <button
            type="button"
            style={{ ...buttonSecondaryStyle, marginTop: 8, marginInlineStart: 8, padding: '4px 10px', fontSize: 12 }}
            onClick={() => {
              setLines((ls) => ls.map((l) => ({ ...l, include: true })))
              if (!reasonCode) setReasonCode('cancelled_supply')
            }}
          >
            Credit in full
          </button>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginTop: 12 }}>
            <div style={fieldStyle}>
              <label style={labelStyle} htmlFor="cn-reason-code">Reason code (required)</label>
              <select id="cn-reason-code" style={inputStyle} value={reasonCode} onChange={(e) => setReasonCode(e.target.value as CreditReasonCode)}>
                <option value="">Choose a reason</option>
                {CREDIT_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle} htmlFor="cn-reason">Reason (printed)</label>
              <input
                id="cn-reason"
                style={inputStyle}
                value={reason}
                placeholder="e.g. 1 day not worked in November 2026"
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle} htmlFor="cn-date">Credit note date</label>
              <input id="cn-date" type="date" style={inputStyle} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <p style={{ margin: '12px 0 0', fontSize: 13 }}>
            Subtotal {formatMoneyAmount(totals.subtotal, currency)} · VAT {formatMoneyAmount(totals.vat, currency)} ·{' '}
            <strong>Credit {formatMoneyAmount(totals.total, currency)}</strong>
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" style={buttonSecondaryStyle} onClick={() => setMode('view')} disabled={saving}>
              Back
            </button>
            <button type="button" style={buttonPrimaryStyle} disabled={saving} onClick={() => void issueCreditNote()}>
              {saving ? 'Issuing…' : 'Issue credit note'}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
