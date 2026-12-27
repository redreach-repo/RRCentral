import { useEffect, useMemo, useState } from 'react'
import { Camera, Link2, PenLine, Plus, Save, Search, Trash2, X } from 'lucide-react'
import SideSheet from '../SideSheet'
import QtyStepper from './QtyStepper'
import VoiceItemsInput from './VoiceItemsInput'
import CompressedPhotoCapture, { type LocalPhoto } from './CompressedPhotoCapture'
import HandToClientScreen, { type SignedResult } from './HandToClientScreen'
import DropOffLinkSheet from './DropOffLinkSheet'
import SignedReceiptSheet from './SignedReceiptSheet'
import { dueDateIn, dubaiToday, itemsValueAed, type ParsedItem } from '../../lib/handover/fieldHandover'
import {
  aiHelpersEnabled,
  aiItemsFromPhoto,
  createSample,
  searchClients,
  type ClientPick,
  type SampleLoan,
} from '../../lib/handover/handoverStore'
import { blobToBase64 } from '../../lib/handover/imageCompress'
import { startGps } from '../../lib/handover/gps'
import { saveSignedHandover } from '../../lib/handover/saveHandover'
import { isConnectionError } from '../../lib/handover/pendingSave'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { useToast } from '../../contexts/ToastContext'
import styles from './handover.module.css'

type Row = { key: string; item_name: string; qty: number; unit_value: string }

type Props = {
  open: boolean
  onClose: () => void
  onSaved: (s: SampleLoan) => void
  recentClients: ClientPick[]
  recentItems: string[]
  /** Pre-chosen client (from a client or deal page). */
  presetClient?: ClientPick | null
  dealId?: string | null
}

const BY_KEY = 'highmast.handover.lastBy'
const SITE_KEY = 'highmast.handover.lastSite'
const DUE_PILLS = [7, 14, 30]

const newRow = (p: Partial<Row> = {}): Row => ({ key: crypto.randomUUID(), item_name: '', qty: 1, unit_value: '', ...p })

/**
 * "+ Log Sample" in three one-thumb steps:
 *   1 Who and what   client chips or search, recipient, items with + / -, voice, due date pills
 *   2 Snap           big camera button, 1 to 3 compressed photos, optional Snap-to-Fill
 *   3 Hand and sign  Hand Phone to Client, or Save and Share Drop-Off Link, or Save Without Signature
 */
export default function LogSampleFlow({ open, onClose, onSaved, recentClients, recentItems, presetClient, dealId }: Props) {
  const { tenantId, user } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const [step, setStep] = useState(1)
  const [client, setClient] = useState<ClientPick | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ClientPick[]>([])
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [recipient, setRecipient] = useState('')
  const [by, setBy] = useState('')
  const [site, setSite] = useState('')
  const [rows, setRows] = useState<Row[]>([newRow()])
  const [value, setValue] = useState('')
  const [due, setDue] = useState(dueDateIn(7))
  const [photos, setPhotos] = useState<LocalPhoto[]>([])
  const [ai, setAi] = useState(false)
  const [snapBusy, setSnapBusy] = useState(false)
  const [snapPreview, setSnapPreview] = useState<ParsedItem[] | null>(null)
  const [saved, setSaved] = useState<SampleLoan | null>(null)
  const [busy, setBusy] = useState(false)
  const [lost, setLost] = useState(false)
  const [signing, setSigning] = useState(false)
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [dropOpen, setDropOpen] = useState(false)
  const [signedName, setSignedName] = useState('')

  useEffect(() => {
    if (!open) return
    setStep(1)
    setClient(presetClient || null)
    setQuery('')
    setContactName(presetClient?.primary_contact || '')
    setContactEmail(presetClient?.email || '')
    setContactPhone(presetClient?.mobile || '')
    setRecipient('')
    setBy(localStorage.getItem(BY_KEY) || (user?.user_metadata?.full_name as string) || '')
    setSite(localStorage.getItem(SITE_KEY) || '')
    setRows([newRow()])
    setValue('')
    setDue(dueDateIn(7))
    setPhotos([])
    setSaved(null)
    setLost(false)
    setSnapPreview(null)
    void aiHelpersEnabled().then(setAi)
  }, [open, presetClient, user])

  useEffect(() => {
    if (!open || client) return
    const t = window.setTimeout(() => {
      void searchClients(query).then(setResults).catch(() => setResults([]))
    }, 200)
    return () => window.clearTimeout(t)
  }, [query, open, client])

  const items = rows.filter((r) => r.item_name.trim() && r.qty > 0)
  const itemsValue = useMemo(
    () => itemsValueAed(items.map((r) => ({ qty_given: r.qty, unit_value_aed: r.unit_value ? Number(r.unit_value) : null }))),
    [items],
  )
  const canNext1 = Boolean((client || contactName.trim()) && items.length)

  function pickClient(c: ClientPick) {
    setClient(c)
    setContactName((v) => v || c.primary_contact || '')
    setContactEmail((v) => v || c.email || '')
    setContactPhone((v) => v || c.mobile || '')
  }

  function addParsed(list: ParsedItem[]) {
    setRows((r) => [...r.filter((x) => x.item_name.trim()), ...list.map((p) => newRow({ item_name: p.item_name, qty: p.qty }))])
  }

  /** Create the sample once (retries reuse it). */
  async function ensureSaved(): Promise<SampleLoan> {
    if (saved) return saved
    localStorage.setItem(BY_KEY, by.trim())
    if (site.trim()) localStorage.setItem(SITE_KEY, site.trim())
    const row = await createSample({
      client_id: client?.id || null,
      deal_id: dealId || null,
      contact_name: contactName.trim() || client?.primary_contact || '',
      contact_email: contactEmail.trim() || null,
      contact_phone: contactPhone.trim() || null,
      recipient_name: recipient.trim(),
      handed_over_by: by.trim(),
      site_location: site.trim(),
      estimated_value_aed: value ? Number(value) : itemsValue,
      return_due_date: due,
      items: items.map((r) => ({ item_name: r.item_name, qty: r.qty, unit_value_aed: r.unit_value ? Number(r.unit_value) : null })),
    })
    setSaved(row)
    return row
  }

  async function saveUnsigned(then: 'close' | 'dropoff') {
    setBusy(true)
    setLost(false)
    try {
      const s = await ensureSaved()
      if (photos.length && tenantId) {
        await saveSignedHandover({ tenantId, targetType: 'sample_loan', targetId: s.id, stage: 'handover', photos, signature: null, recipientName: recipient.trim(), signedAt: null, gps: null })
      }
      onSaved(s)
      if (then === 'dropoff') setDropOpen(true)
      else {
        showToast(`${s.sample_code} logged`, 'success')
        onClose()
      }
    } catch (e) {
      if (isConnectionError(e)) setLost(true)
      showToast(e instanceof Error ? e.message : 'Could not save', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function onSigned(r: SignedResult) {
    const s = await ensureSaved()
    if (!tenantId) throw new Error('Not signed in')
    await saveSignedHandover({
      tenantId,
      targetType: 'sample_loan',
      targetId: s.id,
      stage: 'handover',
      photos,
      signature: r.signature,
      recipientName: r.recipientName,
      signedAt: r.signedAt,
      gps: r.gps,
    })
    setSignedName(r.recipientName)
    setSigning(false)
    onSaved(s)
    setReceiptOpen(true)
  }

  async function snapToFill(p: LocalPhoto) {
    setSnapBusy(true)
    try {
      const found = await aiItemsFromPhoto(await blobToBase64(p.blob), p.type)
      setSnapPreview(found)
      if (!found.length) showToast('No items recognised in that photo', 'info')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Snap-to-Fill did not work', 'error')
    } finally {
      setSnapBusy(false)
    }
  }

  const reference = saved?.sample_code || 'New sample'
  const clientLabel = client?.company_name || contactName || 'Client'

  return (
    <>
      <SideSheet open={open && !signing && !receiptOpen && !dropOpen} onClose={onClose} title={`Log sample: step ${step} of 3`} width={520}>
        <div className={styles.stack}>
          <div className={styles.steps} aria-hidden>
            {[1, 2, 3].map((n) => (
              <span key={n} className={`${styles.stepDot} ${n <= step ? styles.stepDotOn : ''}`} />
            ))}
          </div>

          {step === 1 ? (
            <>
              <div className={styles.field}>
                Client
                {client ? (
                  <div className={styles.row} style={{ justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: 16, color: 'var(--text)' }}>{client.company_name}</strong>
                    <button type="button" className={styles.pill} onClick={() => setClient(null)}>
                      <X size={14} aria-hidden /> Change
                    </button>
                  </div>
                ) : (
                  <>
                    {recentClients.length ? (
                      <div className={styles.chips} aria-label="Recent clients">
                        {recentClients.slice(0, 6).map((c) => (
                          <button key={c.id} type="button" className={styles.pill} onClick={() => pickClient(c)}>
                            {c.company_name}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <div style={{ position: 'relative' }}>
                      <Search size={16} aria-hidden style={{ position: 'absolute', left: 14, top: 16, color: 'var(--muted)' }} />
                      <input className={styles.input} style={{ paddingLeft: 38 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search clients" aria-label="Search clients" />
                    </div>
                    {query.trim() && results.length ? (
                      <div className={styles.chips}>
                        {results.slice(0, 8).map((c) => (
                          <button key={c.id} type="button" className={styles.pill} onClick={() => pickClient(c)}>
                            {c.company_name}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
              <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
                <label className={styles.field}>
                  Contact name
                  <input className={styles.input} value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="off" />
                </label>
                <label className={styles.field}>
                  Recipient name
                  <input className={styles.input} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Who receives it" autoComplete="off" />
                </label>
                <label className={styles.field}>
                  Contact email
                  <input className={styles.input} type="email" inputMode="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
                </label>
                <label className={styles.field}>
                  Contact phone
                  <input className={styles.input} type="tel" inputMode="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
                </label>
                <label className={styles.field}>
                  Handed over by
                  <input className={styles.input} value={by} onChange={(e) => setBy(e.target.value)} placeholder="You" />
                </label>
                <label className={styles.field}>
                  Site / location
                  <input className={styles.input} value={site} onChange={(e) => setSite(e.target.value)} placeholder="Receiving bay, hotel, office" />
                </label>
              </div>

              <div className={styles.field}>
                Items
                <VoiceItemsInput onItems={addParsed} />
                {recentItems.length ? (
                  <div className={styles.chips} aria-label="Recent items">
                    {recentItems.slice(0, 8).map((name) => (
                      <button key={name} type="button" className={styles.pill} onClick={() => addParsed([{ item_name: name, qty: 1 }])}>
                        <Plus size={14} aria-hidden /> {name}
                      </button>
                    ))}
                  </div>
                ) : null}
                {rows.map((r, idx) => (
                  <div key={r.key} className={styles.itemRow}>
                    <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
                      <input
                        className={styles.input}
                        value={r.item_name}
                        onChange={(e) => setRows((list) => list.map((x) => (x.key === r.key ? { ...x, item_name: e.target.value } : x)))}
                        placeholder={`Item ${idx + 1}, for example Chef jacket XL`}
                        aria-label={`Item ${idx + 1}`}
                      />
                      <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
                        <input
                          className={styles.input}
                          style={{ maxWidth: 160 }}
                          inputMode="decimal"
                          value={r.unit_value}
                          onChange={(e) => setRows((list) => list.map((x) => (x.key === r.key ? { ...x, unit_value: e.target.value.replace(/[^\d.]/g, '') } : x)))}
                          placeholder="AED each"
                          aria-label={`Value each for item ${idx + 1} (optional)`}
                        />
                        {rows.length > 1 ? (
                          <button type="button" className={styles.step} aria-label={`Remove item ${idx + 1}`} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
                            <Trash2 size={18} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <QtyStepper value={r.qty} min={1} label={`quantity of item ${idx + 1}`} onChange={(q) => setRows((list) => list.map((x) => (x.key === r.key ? { ...x, qty: q } : x)))} />
                  </div>
                ))}
                <button type="button" className={styles.big} onClick={() => setRows((r) => [...r, newRow()])}>
                  <Plus size={18} aria-hidden /> Add item
                </button>
              </div>

              <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
                <label className={styles.field}>
                  Estimated value, AED (optional)
                  <input className={styles.input} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} placeholder={itemsValue != null ? String(itemsValue) : 'AED'} />
                </label>
                <div className={styles.field}>
                  Return due
                  <div className={styles.chips}>
                    {DUE_PILLS.map((d) => {
                      const v = dueDateIn(d, dubaiToday())
                      return (
                        <button key={d} type="button" className={`${styles.pill} ${due === v ? styles.pillOn : ''}`} aria-pressed={due === v} onClick={() => setDue(v)}>
                          +{d}d
                        </button>
                      )
                    })}
                    <input className={styles.input} style={{ maxWidth: 170 }} type="date" value={due} onChange={(e) => e.target.value && setDue(e.target.value)} aria-label="Return due date" />
                  </div>
                </div>
              </div>
              <button type="button" className={`${styles.big} ${styles.primary}`} disabled={!canNext1} onClick={() => setStep(2)}>
                Next: photos
              </button>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <CompressedPhotoCapture photos={photos} onChange={setPhotos} big onSnapToFill={ai ? (p) => void snapToFill(p) : undefined} snapBusy={snapBusy} />
              {snapPreview && snapPreview.length ? (
                <div className={styles.notice}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Seen in the photo:</div>
                  {snapPreview.map((p, i) => (
                    <div key={`${p.item_name}-${i}`}>
                      {p.qty} x {p.item_name}
                    </div>
                  ))}
                  <div className={styles.row} style={{ marginTop: 10 }}>
                    <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => { addParsed(snapPreview); setSnapPreview(null) }}>
                      Add to items
                    </button>
                    <button type="button" className={styles.big} onClick={() => setSnapPreview(null)}>
                      Skip
                    </button>
                  </div>
                </div>
              ) : null}
              <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
                <button type="button" className={styles.big} onClick={() => setStep(1)}>
                  Back
                </button>
                <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => { startGps(); setStep(3) }}>
                  <Camera size={18} aria-hidden /> {photos.length ? 'Next: sign' : 'Skip photos'}
                </button>
              </div>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <div className={styles.notice}>
                <strong>{clientLabel}</strong>
                <div className={styles.muted}>
                  {items.map((i) => `${i.qty}x ${i.item_name}`).join(', ')}
                  {photos.length ? `. ${photos.length} photo${photos.length === 1 ? '' : 's'}.` : ''}
                </div>
              </div>
              {lost ? (
                <div role="alert" className={`${styles.notice} ${styles.noticeWarn}`}>
                  Connection lost. Everything is kept on this phone. Tap the same button again to Retry Save.
                </div>
              ) : null}
              <button type="button" className={`${styles.big} ${styles.primary} ${styles.camera}`} style={{ minHeight: 96 }} onClick={() => setSigning(true)} disabled={busy}>
                <PenLine size={28} aria-hidden /> Hand Phone to Client
              </button>
              <button type="button" className={styles.big} onClick={() => void saveUnsigned('dropoff')} disabled={busy}>
                <Link2 size={18} aria-hidden /> Save &amp; Share Drop-Off Link
              </button>
              <button type="button" className={styles.big} onClick={() => void saveUnsigned('close')} disabled={busy}>
                <Save size={18} aria-hidden /> {busy ? 'Saving...' : 'Save Without Signature'}
              </button>
              <button type="button" className={styles.big} onClick={() => setStep(2)} disabled={busy}>
                Back
              </button>
            </>
          ) : null}
        </div>
      </SideSheet>

      <HandToClientScreen
        open={signing}
        companyName={settings.companyName || settings.accountName || ''}
        logoUrl={settings.logoUrl || undefined}
        reference={reference === 'New sample' ? `Samples for ${clientLabel}` : reference}
        title="Samples received. Please check and sign."
        items={items.map((i) => ({ name: i.item_name, qty: i.qty }))}
        defaultRecipient={recipient}
        onConfirm={onSigned}
        onExit={() => setSigning(false)}
      />

      {saved ? (
        <SignedReceiptSheet
          open={receiptOpen}
          onClose={() => {
            setReceiptOpen(false)
            onClose()
          }}
          targetType="sample_loan"
          targetId={saved.id}
          kind="sample"
          reference={saved.sample_code}
          recipientName={signedName}
          email={contactEmail}
          phone={contactPhone}
        />
      ) : null}
      {saved ? (
        <DropOffLinkSheet
          open={dropOpen}
          onClose={() => {
            setDropOpen(false)
            onClose()
          }}
          targetType="sample_loan"
          targetId={saved.id}
          reference={saved.sample_code}
          client={clientLabel}
          site={site}
        />
      ) : null}
    </>
  )
}
