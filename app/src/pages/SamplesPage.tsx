import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Image as ImageIcon, Plus } from 'lucide-react'
import BottomActionBar from '../components/handover/BottomActionBar'
import LogSampleFlow from '../components/handover/LogSampleFlow'
import SampleDetailSheet from '../components/handover/SampleDetailSheet'
import styles from '../components/handover/handover.module.css'
import {
  dubaiToday,
  filterSamples,
  formatAed,
  itemProgress,
  itemsSummary,
  moneyOnStreet,
  samplePill,
  type SampleFilter,
} from '../lib/handover/fieldHandover'
import {
  clientName,
  clientsByIds,
  HandoverNotReady,
  listSamples,
  signedHandoverUrls,
  type ClientPick,
  type SampleLoan,
} from '../lib/handover/handoverStore'
import { useAuth } from '../contexts/AuthContext'

const FILTERS: Array<{ id: SampleFilter; label: string }> = [
  { id: 'out', label: 'Out' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'held', label: 'Held for Order' },
  { id: 'closed', label: 'Returned / Closed' },
  { id: 'all', label: 'All' },
]

/**
 * Samples: what is out with clients, photo first, one thumb. The strip on top
 * is the "Money on the Street": AED out, overdue (tap to filter) and how many
 * samples turned into a quote or order.
 */
export default function SamplesPage() {
  const { userRole } = useAuth()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<SampleLoan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [logOpen, setLogOpen] = useState(false)
  const [recentClients, setRecentClients] = useState<ClientPick[]>([])
  const filter = (FILTERS.find((f) => f.id === params.get('f'))?.id || 'out') as SampleFilter
  const openId = params.get('id') || ''
  /** From the Samples out badge on a client page: /samples?client=<id>. */
  const clientFilter = params.get('client') || ''
  const today = dubaiToday()

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const list = await listSamples()
      setRows(list)
      const firsts = list.map((s) => s.handover_photo_paths?.[0]).filter((p): p is string => Boolean(p)).slice(0, 120)
      void signedHandoverUrls(firsts, 1800).then(setThumbs)
      const ids = [...new Set(list.map((s) => s.client_id).filter((x): x is string => Boolean(x)))].slice(0, 8)
      void clientsByIds(ids).then((cs) => setRecentClients(ids.map((id) => cs.find((c) => c.id === id)).filter((c): c is ClientPick => Boolean(c))))
    } catch (e) {
      setError(e instanceof HandoverNotReady || e instanceof Error ? e.message : 'Could not load samples')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (params.get('new') === '1') {
      setLogOpen(true)
      const next = new URLSearchParams(params)
      next.delete('new')
      setParams(next, { replace: true })
    }
  }, [params, setParams])

  const strip = useMemo(() => moneyOnStreet(rows, today), [rows, today])
  const shown = useMemo(
    () => filterSamples(clientFilter ? rows.filter((r) => r.client_id === clientFilter) : rows, filter, today),
    [rows, filter, today, clientFilter],
  )
  const recentItems = useMemo(() => {
    const count = new Map<string, number>()
    for (const s of rows.slice(0, 80)) for (const i of s.sample_loan_items || []) count.set(i.item_name, (count.get(i.item_name) || 0) + 1)
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 8)
  }, [rows])
  const selected = rows.find((r) => r.id === openId) || null

  function setFilter(f: SampleFilter) {
    const next = new URLSearchParams(params)
    next.set('f', f)
    setParams(next, { replace: true })
  }
  function openSample(id: string | null) {
    const next = new URLSearchParams(params)
    if (id) next.set('id', id)
    else next.delete('id')
    setParams(next, { replace: !id })
  }

  const canLog = userRole === 'admin' || userRole === 'manager' || userRole === 'sales'

  return (
    <div className={styles.page}>
      <div className={styles.headRow}>
        <div>
          <h1 className={styles.title}>Samples</h1>
          <p className={styles.sub}>Samples with clients, returns and orders.</p>
        </div>
      </div>

      <div className={styles.strip}>
        <button type="button" className={styles.stripPill} onClick={() => setFilter('out')} aria-label={`AED out: ${formatAed(strip.aedOut) || 'AED 0'}`}>
          <span className={styles.stripValue}>{formatAed(strip.aedOut) || 'AED 0'}</span>
          <span className={styles.stripLabel}>AED Out</span>
        </button>
        <button type="button" className={styles.stripPill} onClick={() => setFilter('overdue')} aria-label={`${strip.overdue} overdue, show them`}>
          <span className={`${styles.stripValue} ${strip.overdue ? styles.danger : ''}`}>{strip.overdue}</span>
          <span className={styles.stripLabel}>Overdue</span>
        </button>
        <button type="button" className={styles.stripPill} onClick={() => setFilter('closed')} aria-label={`Sample to quote ${strip.sampleToQuotePct} percent`}>
          <span className={styles.stripValue}>{strip.sampleToQuotePct}%</span>
          <span className={styles.stripLabel}>Sample-to-Quote</span>
        </button>
      </div>

      <div className={styles.pills} role="tablist" aria-label="Filter samples">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={`${styles.pill} ${filter === f.id ? styles.pillOn : ''}`} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>

      {clientFilter ? (
        <div className={styles.row}>
          <button
            type="button"
            className={`${styles.pill} ${styles.pillOn}`}
            onClick={() => {
              const next = new URLSearchParams(params)
              next.delete('client')
              setParams(next, { replace: true })
            }}
            aria-label="Show samples for every client"
          >
            {rows.find((r) => r.client_id === clientFilter)?.clients?.company_name || 'One client'} only, tap to show all
          </button>
        </div>
      ) : null}

      {error ? <div role="alert" className={`${styles.notice} ${styles.noticeWarn}`}>{error}</div> : null}
      {loading && !rows.length ? <p className={styles.muted}>Loading samples...</p> : null}
      {!loading && !error && !shown.length ? (
        <div className={styles.notice}>{filter === 'out' ? 'No samples out. Tap + Log Sample when you hand one over.' : 'Nothing here.'}</div>
      ) : null}

      <div className={styles.cards}>
        {shown.map((s) => {
          const pill = samplePill(s, today)
          const items = s.sample_loan_items || []
          const prog = itemProgress(items)
          const thumb = s.handover_photo_paths?.[0] ? thumbs[s.handover_photo_paths[0]] : ''
          return (
            <button key={s.id} type="button" className={styles.card} onClick={() => openSample(s.id)}>
              {thumb ? <img className={styles.thumb} src={thumb} alt="" loading="lazy" /> : <span className={styles.thumb}><ImageIcon size={26} aria-hidden /></span>}
              <span className={styles.cardBody}>
                <span className={styles.cardTop}>
                  <span className={styles.cardClient}>{clientName(s)}</span>
                  <span className={`${styles.status} ${styles[`tone_${pill.tone}`]}`}>{pill.label}</span>
                </span>
                <span className={styles.cardMeta}>
                  {s.sample_code}
                  {s.site_location ? `, ${s.site_location}` : ''}
                  {s.estimated_value_aed != null ? `, ${formatAed(Number(s.estimated_value_aed))}` : ''}
                </span>
                <span className={styles.cardMeta}>{itemsSummary(items, 3)}</span>
                <span className={styles.bar} aria-label={prog.label}>
                  <span className={styles.barFill} style={{ width: `${prog.pct}%`, display: 'block' }} />
                </span>
                <span className={styles.cardMeta}>
                  {prog.label}
                  {s.client_action_status === 'approved_for_quote' ? ', client wants a quote' : s.client_action_status === 'ready_for_pickup' ? ', ready for pickup' : ''}
                </span>
              </span>
            </button>
          )
        })}
      </div>

      {canLog ? (
        <BottomActionBar>
          <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => setLogOpen(true)}>
            <Plus size={22} aria-hidden /> Log Sample
          </button>
        </BottomActionBar>
      ) : null}

      <LogSampleFlow
        open={logOpen}
        onClose={() => setLogOpen(false)}
        onSaved={() => void load()}
        recentClients={recentClients}
        recentItems={recentItems}
      />
      <SampleDetailSheet sample={selected} onClose={() => openSample(null)} onChanged={() => void load()} />
    </div>
  )
}
