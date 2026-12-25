import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useToast } from '../contexts/ToastContext'
import ClientLinkReview from '../components/ClientLinkReview'
import ClientMergePanel from '../components/ClientMergePanel'
import SavedViewsBar from '../components/SavedViewsBar'
import { accountFills, findAccountDuplicates, findContactDuplicates, mergeSummary, suggestKeep, type DuplicateKind, type DuplicatePair } from '../lib/duplicates'
import { DUPLICATES_CSV_COLUMNS, DUPLICATES_CSV_HEADERS, parseDuplicateCsvAction } from '../lib/duplicatesCsv'
import { accountWeights, dismissPair, loadDuplicateData, mergePair, type DuplicateData } from '../lib/duplicatesStore'
import { errorMessage } from '../lib/errors'
import { csvRowsToObjects, exportListCsv, parseCsv, parseListIoRows } from '../lib/listIo'
import { roleAtLeast } from '../lib/permissions'
import type { Account, AccountContact } from '../lib/types'
import { buttonDangerStyle, buttonSecondaryStyle, cardStyle, colors } from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const smallBtn = { ...buttonSecondaryStyle, padding: '6px 10px', fontSize: 13 }
const muted = { color: colors.muted, fontSize: 13 }
const tab = (on: boolean) => ({ ...smallBtn, borderColor: on ? colors.accent : colors.border, color: on ? colors.text : colors.muted })
const nice = (t: string) => t.replace(/_/g, ' ')

/**
 * Duplicates: accounts and contacts that look like the same one. Pick the one
 * to keep and merge; everything on the other one (timeline included) moves
 * over. Or mark the pair "Not a duplicate" so it stops showing.
 */
export default function DuplicatesPage() {
  const { t } = useI18n()
  const { userRole, user, appUserId } = useAuth()
  const { showToast } = useToast()
  const [data, setData] = useState<DuplicateData | null>(null)
  const [kind, setKind] = useState<DuplicateKind>('account')
  const [panel, setPanel] = useState<'pairs' | 'links' | 'merge'>('pairs')
  const showLinks = panel !== 'pairs'
  const [linkCount, setLinkCount] = useState<number | null>(null)
  const [open, setOpen] = useState<DuplicatePair | null>(null)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const duplicatesViewFilters = useMemo(() => ({ kind }), [kind])

  const load = useCallback(async () => {
    try {
      setData(await loadDuplicateData())
    } catch (e) {
      showToast(errorMessage(e, 'Could not load accounts'), 'error')
    }
  }, [showToast])

  useEffect(() => {
    void load()
  }, [load])

  const pairs = useMemo(() => {
    if (!data) return { account: [], contact: [] }
    return {
      account: findAccountDuplicates(data.accounts, data.contacts, data.dismissed, data.countryCode),
      contact: findContactDuplicates(data.contacts, data.dismissed, data.countryCode),
    }
  }, [data])

  if (!roleAtLeast(userRole, 'manager')) {
    return (
      <div className={docsStyles.page}>
        <header className={docsStyles.hero}>
          <div>
            <p className={docsStyles.kicker}>{t('page.finance.kicker')}</p>
            <h1 className={docsStyles.title}>{t('page.duplicates.title')}</h1>
            <p className={docsStyles.subtitle}>{t('page.duplicates.restricted')}</p>
          </div>
        </header>
      </div>
    )
  }

  const accounts = new Map((data?.accounts || []).map((a) => [a.id, a]))
  const contacts = new Map((data?.contacts || []).map((c) => [c.id, c]))
  const list = pairs[kind]

  async function notDuplicate(p: DuplicatePair) {
    try {
      await dismissPair(p.kind, p.a, p.b, user?.email || '')
      showToast('Marked as not a duplicate', 'success')
      setOpen(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save that'), 'error')
    }
  }

  async function importDuplicatesCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows } = parseCsv(text)
      const objects = csvRowsToObjects(headers, rows).map((row) => {
        const normalized: Record<string, string> = {}
        for (const c of DUPLICATES_CSV_COLUMNS) {
          normalized[c.key] = String(row[c.label] ?? row[c.key] ?? '').trim()
        }
        return normalized
      })
      const { ok, errors } = parseListIoRows(objects, DUPLICATES_CSV_COLUMNS)
      if (!ok.length && errors.length) {
        showToast(errors[0] || 'No valid duplicate rows', 'error')
        return
      }
      const planned: Array<{ kind: DuplicateKind; keep_id: string; dup_id: string; action: 'merge' | 'dismiss' }> = []
      for (const row of ok) {
        const action = parseDuplicateCsvAction(row.action)
        const rowKind: DuplicateKind | null = row.kind === 'contact' ? 'contact' : row.kind === 'account' ? 'account' : null
        if (!action || !rowKind || !row.keep_id || !row.dup_id || row.keep_id === row.dup_id) continue
        planned.push({ kind: rowKind, keep_id: row.keep_id, dup_id: row.dup_id, action })
      }
      const merges = planned.filter((r) => r.action === 'merge')
      if (merges.length && !window.confirm(`Merge ${merges.length} duplicate pair(s) from CSV? This cannot be undone.`)) {
        return
      }
      let merged = 0
      let dismissed = 0
      let skipped = errors.length + (ok.length - planned.length)
      for (const row of planned) {
        try {
          if (row.action === 'merge') {
            await mergePair(row.kind, row.keep_id, row.dup_id)
            merged += 1
          } else {
            await dismissPair(row.kind, row.keep_id, row.dup_id, user?.email || '')
            dismissed += 1
          }
        } catch {
          skipped += 1
        }
      }
      const parts = [
        merged ? `${merged} merged` : '',
        dismissed ? `${dismissed} dismissed` : '',
        skipped ? `${skipped} skipped` : '',
      ].filter(Boolean)
      showToast(parts.length ? `Duplicates CSV: ${parts.join(' · ')}` : 'No duplicate actions in CSV', 'success')
      setOpen(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Duplicates CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const label = (p: DuplicatePair, id: string) => {
    if (p.kind === 'account') return accounts.get(id)?.name || 'Account'
    const c = contacts.get(id)
    return c ? `${c.name || 'Contact'} (${accounts.get(c.account_id)?.name || 'account'})` : 'Contact'
  }

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.finance.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.duplicates.title')}</h1>
          <p className={docsStyles.subtitle}>{t('page.duplicates.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importDuplicatesCsv(file)
            }}
          />
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!list.length}
            onClick={() => {
              exportListCsv(
                `duplicates-${kind}.csv`,
                DUPLICATES_CSV_HEADERS,
                list.map((p) => ({
                  kind: p.kind,
                  keep_id: p.a,
                  dup_id: p.b,
                  keep_label: label(p, p.a),
                  dup_label: label(p, p.b),
                  reasons: p.reasons.join('; '),
                  action: '',
                })),
              )
              showToast('Duplicates CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
        </div>
      </header>
      <SavedViewsBar
        moduleId="duplicates"
        filters={duplicatesViewFilters}
        ownerUserId={appUserId}
        canWrite
        applyDefaultOnLoad={false}
        onApply={(f) => {
          const next = String(f.kind || 'account') as DuplicateKind
          setKind(next === 'contact' ? 'contact' : 'account')
          setOpen(null)
        }}
        onToast={showToast}
        filtersEqual={(a, b) => String(a.kind || 'account') === String(b.kind || 'account')}
      />
      <div style={{ display: 'flex', gap: 8, margin: '12px 0 16px' }}>
        <button type="button" style={tab(!showLinks && kind === 'account')} onClick={() => (setKind('account'), setPanel('pairs'), setOpen(null))}>
          Accounts ({pairs.account.length})
        </button>
        <button type="button" style={tab(!showLinks && kind === 'contact')} onClick={() => (setKind('contact'), setPanel('pairs'), setOpen(null))}>
          Contacts ({pairs.contact.length})
        </button>
        <button type="button" style={tab(panel === 'links')} onClick={() => (setPanel('links'), setOpen(null))}>
          Documents to link{linkCount === null ? '' : ` (${linkCount})`}
        </button>
        {userRole === 'admin' ? (
          <button type="button" style={tab(panel === 'merge')} onClick={() => (setPanel('merge'), setOpen(null))}>
            Merge clients
          </button>
        ) : null}
      </div>

      {panel === 'links' ? <ClientLinkReview isAdmin={userRole === 'admin'} onCount={setLinkCount} /> : null}
      {panel === 'merge' && userRole === 'admin' ? <ClientMergePanel /> : null}
      {!showLinks && !data ? <p style={muted}>Looking for duplicates…</p> : null}
      {!showLinks && data && !list.length ? <p style={muted}>No possible duplicates found.</p> : null}

      <div style={{ display: showLinks ? 'none' : 'grid', gap: 10 }}>
        {list.map((p) => {
          const isOpen = open && open.a === p.a && open.b === p.b
          return (
            <section key={`${p.a}-${p.b}`} style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <strong>{label(p, p.a)}</strong> and <strong>{label(p, p.b)}</strong>
                  <div style={muted}>{p.reasons.join(', ')}</div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" style={smallBtn} onClick={() => setOpen(isOpen ? null : p)}>
                    {isOpen ? 'Close' : 'Review'}
                  </button>
                  <button type="button" style={smallBtn} onClick={() => void notDuplicate(p)}>
                    Not a duplicate
                  </button>
                </div>
              </div>
              {isOpen && data ? (
                p.kind === 'account' ? (
                  <AccountMerge pair={p} a={accounts.get(p.a)} b={accounts.get(p.b)} data={data} onDone={load} />
                ) : (
                  <ContactMerge pair={p} a={contacts.get(p.a)} b={contacts.get(p.b)} accounts={accounts} onDone={load} />
                )
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
}

function useMerge(kind: DuplicateKind, onDone: () => Promise<void>) {
  const { showToast } = useToast()
  const [busy, setBusy] = useState(false)
  async function merge(keep: string, dup: string, dupName: string) {
    if (!window.confirm(`Merge "${dupName}" into the one you keep? This cannot be undone.`)) return
    setBusy(true)
    try {
      const r = await mergePair(kind, keep, dup)
      showToast(mergeSummary(r), 'success')
      await onDone()
    } catch (e) {
      showToast(errorMessage(e, 'Could not merge'), 'error')
    } finally {
      setBusy(false)
    }
  }
  return { busy, merge }
}

function AccountMerge({ pair, a, b, data, onDone }: { pair: DuplicatePair; a?: Account; b?: Account; data: DuplicateData; onDone: () => Promise<void> }) {
  const [weights, setWeights] = useState<Record<string, Record<string, number>> | null>(null)
  const [keepId, setKeepId] = useState<string | null>(null)
  const { busy, merge } = useMerge('account', onDone)

  useEffect(() => {
    accountWeights([pair.a, pair.b])
      .then(setWeights)
      .catch(() => setWeights({}))
  }, [pair.a, pair.b])

  if (!a || !b) return <p style={muted}>One of these accounts is gone. Refresh the page.</p>
  const total = (id: string) => Object.values(weights?.[id] ?? {}).reduce((s, n) => s + n, 0)
  const keep = keepId ? (keepId === a.id ? a : b) : weights ? suggestKeep(a, b, (x) => total(x.id)) : a
  const dup = keep.id === a.id ? b : a
  const fills = accountFills(keep, dup)
  const contactsOf = (id: string) => data.contacts.filter((c) => c.account_id === id).length

  return (
    <div style={{ marginTop: 12, borderTop: `1px solid ${colors.border}`, paddingTop: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        {[a, b].map((x) => (
          <label key={x.id} style={{ ...cardStyle, cursor: 'pointer', borderColor: keep.id === x.id ? colors.accent : colors.border }}>
            <input type="radio" name={`keep-${pair.a}`} checked={keep.id === x.id} onChange={() => setKeepId(x.id)} /> Keep this one
            <div style={{ marginTop: 6 }}>
              <Link to={`/accounts/${x.id}`}>{x.name}</Link> <span style={muted}>{x.reference}</span>
            </div>
            <div style={muted}>
              {x.type}
              {x.city ? `, ${x.city}` : ''}
              {x.website ? `, ${x.website}` : ''}
            </div>
            <div style={muted}>Added {x.created_at.slice(0, 10)}</div>
            <div style={{ ...muted, marginTop: 6 }}>
              {weights
                ? Object.entries(weights[x.id] ?? {})
                    .map(([t, n]) => `${n} ${nice(t)}`)
                    .join(', ') || `${contactsOf(x.id)} contacts, nothing else yet`
                : 'Counting…'}
            </div>
          </label>
        ))}
      </div>
      <p style={{ fontSize: 14, marginBottom: 6 }}>
        Everything on <strong>{dup.name}</strong> moves to <strong>{keep.name}</strong>, and a line goes on its timeline.
      </p>
      {fills.length ? <p style={muted}>Blank details filled from the duplicate: {fills.map((f) => `${f.field} (${f.value})`).join(', ')}.</p> : null}
      <button type="button" style={{ ...buttonDangerStyle, marginTop: 6 }} disabled={busy} onClick={() => void merge(keep.id, dup.id, dup.name)}>
        {busy ? 'Merging…' : `Merge into ${keep.name}`}
      </button>
    </div>
  )
}

function ContactMerge({
  pair,
  a,
  b,
  accounts,
  onDone,
}: {
  pair: DuplicatePair
  a?: AccountContact
  b?: AccountContact
  accounts: Map<string, Account>
  onDone: () => Promise<void>
}) {
  const [keepId, setKeepId] = useState<string | null>(null)
  const { busy, merge } = useMerge('contact', onDone)
  if (!a || !b) return <p style={muted}>One of these contacts is gone. Refresh the page.</p>
  const filled = (c: AccountContact) => [c.email, c.phone, c.whatsapp, c.role].filter((v) => String(v || '').trim()).length + (c.is_primary ? 1 : 0)
  const keep = keepId ? (keepId === a.id ? a : b) : suggestKeep(a, b, filled)
  const dup = keep.id === a.id ? b : a

  return (
    <div style={{ marginTop: 12, borderTop: `1px solid ${colors.border}`, paddingTop: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        {[a, b].map((x) => (
          <label key={x.id} style={{ ...cardStyle, cursor: 'pointer', borderColor: keep.id === x.id ? colors.accent : colors.border }}>
            <input type="radio" name={`keep-${pair.a}`} checked={keep.id === x.id} onChange={() => setKeepId(x.id)} /> Keep this one
            <div style={{ marginTop: 6 }}>
              <strong>{x.name || 'No name'}</strong>
              {x.is_primary ? <span style={muted}> (primary)</span> : null}
            </div>
            <div style={muted}>
              <Link to={`/accounts/${x.account_id}`}>{accounts.get(x.account_id)?.name || 'Account'}</Link>
            </div>
            <div style={muted}>{[x.role, x.email, x.phone, x.whatsapp].filter(Boolean).join(', ') || 'No details'}</div>
          </label>
        ))}
      </div>
      <p style={{ fontSize: 14, marginBottom: 6 }}>Blank details on the kept contact are filled from the other one.</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={buttonDangerStyle} disabled={busy} onClick={() => void merge(keep.id, dup.id, dup.name || 'the duplicate')}>
          {busy ? 'Merging…' : 'Merge contacts'}
        </button>
      </div>
    </div>
  )
}
