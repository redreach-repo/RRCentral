import { useEffect, useState } from 'react'
import { FlaskConical } from 'lucide-react'
import { applyHeldSamples, type HeldPick, type OrderLine } from '../../lib/handover/fieldHandover'
import { adjustHeldInOrder, heldSampleLines, type HeldLine } from '../../lib/handover/handoverStore'
import { colors } from '../../lib/pageStyles'

type Props<T extends OrderLine> = {
  clientId?: string | null
  clientName?: string | null
  lines: T[]
  docType: 'delivery_note' | 'invoice'
  /** Reference of the document (DN number, invoice number) when known. */
  docId?: string
  makeLine: (partial: Partial<OrderLine>) => T
  onApply: (lines: T[]) => void
  onDone?: (message: string) => void
}

/**
 * Held-Sample Auto-Adjustment Banner. When the client still holds samples
 * "for order", offer to take them off this delivery (or add a credit line on
 * an invoice) and mark those sample items Adjusted in order.
 */
export default function HeldSampleBanner<T extends OrderLine>({ clientId, clientName, lines, docType, docId, makeLine, onApply, onDone }: Props<T>) {
  const [held, setHeld] = useState<HeldLine[]>([])
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setHidden(false)
    // Wait for typing to settle before asking the database.
    const timer = window.setTimeout(() => {
      void heldSampleLines({ clientId, clientName }).then((h) => {
        if (live) setHeld(h)
      })
    }, 600)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [clientId, clientName])

  if (hidden || !held.length) return null

  const picks: HeldPick[] = held.map((h) => ({
    itemId: h.item.id,
    itemName: h.item.item_name,
    sampleCode: h.sample.sample_code,
    qty: h.qty,
    unitValueAed: h.item.unit_value_aed,
  }))

  async function apply(mode: 'deduct' | 'credit') {
    setBusy(true)
    setError('')
    try {
      const r = applyHeldSamples(lines, picks, mode, makeLine)
      if (!r.applied.length) {
        setError('None of the held items match a line here. Add the line first, or use a credit line.')
        return
      }
      const byId = new Map(held.map((h) => [h.item.id, h]))
      const moves = r.applied.map((a) => ({ ...(byId.get(a.itemId) as HeldLine), qty: a.qty }))
      await adjustHeldInOrder(moves, docType, docId || '')
      onApply(r.lines)
      setHidden(true)
      onDone?.(`${r.applied.length} held sample item${r.applied.length === 1 ? '' : 's'} adjusted in this order`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not adjust the samples')
    } finally {
      setBusy(false)
    }
  }

  const btn = {
    minHeight: 44,
    borderRadius: 10,
    padding: '0 14px',
    border: `1px solid ${colors.border}`,
    background: 'transparent',
    color: colors.text,
    fontWeight: 600,
    cursor: 'pointer',
  } as const

  return (
    <div
      role="status"
      style={{ border: `1px solid ${colors.warn}`, borderRadius: 12, padding: '10px 12px', margin: '0 0 10px', display: 'grid', gap: 8 }}
    >
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <FlaskConical size={16} style={{ color: colors.warn, flexShrink: 0, marginTop: 2 }} aria-hidden />
        <div style={{ fontSize: 13 }}>
          <div style={{ fontWeight: 700 }}>This client still holds samples for this order</div>
          {picks.map((p) => (
            <div key={p.itemId}>
              {p.qty} x {p.itemName} ({p.sampleCode})
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...btn, background: colors.accent, color: 'var(--on-primary, #fff)', borderColor: colors.accent }} disabled={busy} onClick={() => void apply('deduct')}>
          {docType === 'delivery_note' ? 'Deduct from this delivery' : 'Deduct from this invoice'}
        </button>
        {docType === 'invoice' ? (
          <button type="button" style={btn} disabled={busy} onClick={() => void apply('credit')}>
            Add credit line
          </button>
        ) : null}
        <button type="button" style={btn} disabled={busy} onClick={() => setHidden(true)}>
          Not now
        </button>
      </div>
      {error ? <div style={{ color: colors.danger, fontSize: 12 }}>{error}</div> : null}
    </div>
  )
}
