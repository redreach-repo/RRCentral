import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { Notice, Section, meta, segment, segmentTrack } from '../components/myspace/shared'
import { useAuth } from '../contexts/AuthContext'
import { loadAgingData } from '../lib/arChaseStore'
import { add, moneyOrZero, zero } from '../lib/money/index'
import { moneyText } from '../lib/mySpace'
import { roleAtLeast } from '../lib/permissions'
import { loadQuoteChaseData } from '../lib/quoteChaseStore'
import {
  DEAL_KIND_NAME,
  STALE_DAYS,
  buildFunnel,
  followUpsDue,
  outreachFollowUps,
  outreachToday,
  staleDeals,
  type DeskDeal,
  type DeskDealKind,
  type DeskOutreach,
} from '../lib/salesDesk'
import { loadDeskDeals, loadDeskOutreach, loadUserNames } from '../lib/salesDeskStore'
import { loadProspectingCosts, type DealCost } from '../lib/timesheetsStore'
import { kpiGridStyle, kpiLabelStyle, kpiTileStyle, kpiValueStyle, tableStyle, tdStyle, thStyle } from '../lib/uiStyles'

/**
 * Sales Desk (HighMast Phase 3D): the salesperson's daily cockpit. Read only:
 * quotas, funnel, stale deals, follow-ups, outreach Day 4 and Day 10 queues,
 * quotes and invoices to chase, and (for managers) prospecting cost per deal.
 */

type QuoteDue = { id: string; reference: string; client: string; text: string; due: string | null; amount: number; currency: string }
type InvoiceDue = { id: string; reference: string; client: string; text: string; days: number; balance: number; currency: string }

const DEAL_PAGE: Record<DeskDealKind, string> = { company: '/crm', ai_crm: '/sales', ctrm_next: '/ctrm' }
const isoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div style={kpiTileStyle}>
      <div style={kpiLabelStyle}>{label}</div>
      <div style={kpiValueStyle}>{value}</div>
      {hint ? <div style={meta}>{hint}</div> : null}
    </div>
  )
}

export default function SalesDeskPage() {
  const { userRole, appUserId } = useAuth()
  const isManager = roleAtLeast(userRole, 'manager')
  const today = useMemo(isoToday, [])
  const [deals, setDeals] = useState<DeskDeal[]>([])
  const [outreach, setOutreach] = useState<{ messages: DeskOutreach[]; quota: number; available: boolean }>({ messages: [], quota: 0, available: false })
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [quotes, setQuotes] = useState<QuoteDue[]>([])
  const [invoices, setInvoices] = useState<InvoiceDue[]>([])
  const [costs, setCosts] = useState<DealCost[] | null>(null)
  const [mineOnly, setMineOnly] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let live = true
    void (async () => {
      const [d, o, n] = await Promise.all([loadDeskDeals(), loadDeskOutreach(today), loadUserNames()])
      if (!live) return
      setDeals(d)
      setOutreach(o)
      setNames(n)
      setLoading(false)
      try {
        const q = await loadQuoteChaseData()
        if (live)
          setQuotes(
            q.rows
              .filter((r) => r.next_action.kind !== 'none' && (!r.next_action.due_on || r.next_action.due_on <= today))
              .map((r) => ({ id: r.quote_id, reference: r.reference, client: r.client, text: r.next_action.text, due: r.next_action.due_on, amount: r.amount, currency: r.currency })),
          )
      } catch {
        if (live) setQuotes([])
      }
      try {
        const a = await loadAgingData()
        if (live)
          setInvoices(
            a.rows
              .filter((r) => r.next_action.kind !== 'none' && r.next_action.kind !== 'await_promise' && (!r.next_action.due_on || r.next_action.due_on <= today))
              .map((r) => ({ id: r.invoice_id, reference: r.reference, client: r.client, text: r.next_action.text, days: r.days_overdue, balance: r.balance, currency: r.currency })),
          )
      } catch {
        if (live) setInvoices([])
      }
      if (isManager) {
        try {
          const c = await loadProspectingCosts()
          if (live) setCosts(c)
        } catch {
          if (live) setCosts(null)
        }
      }
    })()
    return () => {
      live = false
    }
  }, [today, isManager])

  const myName = appUserId ? names.get(appUserId) || '' : ''
  const visible = useMemo(
    () => (mineOnly && appUserId ? deals.filter((d) => d.owner === appUserId || (myName && d.owner.toLowerCase() === myName.toLowerCase())) : deals),
    [deals, mineOnly, appUserId, myName],
  )
  const funnel = useMemo(() => buildFunnel(visible), [visible])
  const stale = useMemo(() => staleDeals(visible, today), [visible, today])
  const due = useMemo(() => followUpsDue(visible, today), [visible, today])
  const fu = useMemo(() => outreachFollowUps(outreach.messages, today), [outreach.messages, today])
  const quota = useMemo(() => outreachToday(outreach.messages, today, outreach.quota), [outreach, today])
  const ownerName = (d: DeskDeal) => names.get(d.owner) || d.owner || 'No owner'

  const costByOutcome = useMemo(() => {
    if (!costs) return null
    const out = { open: { n: 0, total: zero('AED') }, won: { n: 0, total: zero('AED') }, lost: { n: 0, total: zero('AED') } }
    for (const c of costs) {
      out[c.outcome].n += 1
      out[c.outcome].total = add(out[c.outcome].total, moneyOrZero(c.total_cost, 'AED'))
    }
    return out
  }, [costs])

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <PageHeader title="Sales Desk" subtitle="Today's outreach, follow-ups, stale deals and chase lists in one place. Nothing here sends a message on its own." />
      <div style={{ ...segmentTrack, marginTop: -8 }}>
        <button type="button" style={segment(!mineOnly)} onClick={() => setMineOnly(false)}>
          All deals
        </button>
        <button type="button" style={segment(mineOnly)} onClick={() => setMineOnly(true)}>
          My deals
        </button>
      </div>
      {loading ? <Notice>Loading...</Notice> : null}

      <div style={kpiGridStyle}>
        <Kpi
          label="Outreach sent today"
          value={outreach.available ? (quota.quota ? `${quota.sent} of ${quota.quota}` : String(quota.sent)) : 'n/a'}
          hint={outreach.available ? (quota.quota ? `${quota.left} left, ${quota.queued} approved and waiting` : 'No daily quota set') : 'Outreach is for managers'}
        />
        <Kpi label="Follow-ups due" value={String(due.length)} hint="Next action date today or earlier" />
        <Kpi label="Stale deals" value={String(stale.length)} hint={`No activity for over ${STALE_DAYS} days`} />
        <Kpi label="Quotes to chase" value={String(quotes.length)} />
        <Kpi label="Invoices to chase" value={String(invoices.length)} />
      </div>

      <Section title="Funnel">
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
          {(Object.keys(funnel) as DeskDealKind[]).map((k) => {
            const max = Math.max(1, ...funnel[k].map((r) => r.count))
            return (
              <div key={k}>
                <strong>{DEAL_KIND_NAME[k]}</strong>
                <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
                  {funnel[k].map((r) => (
                    <div key={r.stage} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 36px', gap: 6, alignItems: 'center', fontSize: 13 }}>
                      <span>{r.label}</span>
                      <span aria-hidden="true" style={{ height: 8, borderRadius: 999, background: 'var(--accent)', width: `${Math.max(2, (r.count * 100) / max)}%`, opacity: r.count ? 1 : 0.2 }} />
                      <span className="rr-num" style={{ textAlign: 'end' }}>{r.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </Section>

      <Section title={`Follow-ups due (${due.length})`}>
        {due.length === 0 ? <Notice>Nothing due. Nice.</Notice> : null}
        {due.length ? (
          <DealTable
            rows={due.slice(0, 50).map((d) => ({ d, extra: d.days_late ? `${d.days_late} days late` : 'Today' }))}
            ownerName={ownerName}
            extraLabel="Due"
          />
        ) : null}
      </Section>

      <Section title={`Stale deals (${stale.length})`}>
        {stale.length === 0 ? <Notice>No open deal has gone quiet for {STALE_DAYS} days.</Notice> : null}
        {stale.length ? (
          <DealTable
            rows={stale.slice(0, 50).map((d) => ({ d, extra: d.days_quiet === null ? 'No activity recorded' : `${d.days_quiet} days quiet` }))}
            ownerName={ownerName}
            extraLabel="Quiet for"
          />
        ) : null}
      </Section>

      {outreach.available ? (
        <Section title="Outreach follow-ups">
          <p style={{ ...meta, margin: 0 }}>
            Prospects who have not replied. Write the follow-up on <Link to="/outreach">Prospect outreach</Link>, where every email still needs approval before it
            goes.
          </p>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
            {(
              [
                ['Day 4 follow-up', fu.day4],
                ['Day 10 follow-up', fu.day10],
              ] as const
            ).map(([title, list]) => (
              <div key={title}>
                <strong>
                  {title} ({list.length})
                </strong>
                {list.length === 0 ? <div style={meta}>Nobody waiting.</div> : null}
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {list.slice(0, 25).map((m) => (
                    <li key={m.id}>
                      {m.company || m.to_name || 'Prospect'} <span style={meta}>{m.days_since_sent} days since first email</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      <Section title={`Quotes to chase (${quotes.length})`}>
        {quotes.length === 0 ? <Notice>No quote follow-ups due.</Notice> : null}
        {quotes.length ? (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Quote</th>
                <th style={thStyle}>Client</th>
                <th style={thStyle}>Amount</th>
                <th style={thStyle}>Next step</th>
              </tr>
            </thead>
            <tbody>
              {quotes.slice(0, 30).map((q) => (
                <tr key={q.id}>
                  <td style={tdStyle}>
                    <Link to="/quote-followup">{q.reference}</Link>
                  </td>
                  <td style={tdStyle}>{q.client}</td>
                  <td style={tdStyle}>{moneyText(moneyOrZero(q.amount, q.currency || 'AED'))}</td>
                  <td style={tdStyle}>{q.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>

      <Section title={`Invoices to chase (${invoices.length})`}>
        {invoices.length === 0 ? <Notice>No invoice chasing due.</Notice> : null}
        {invoices.length ? (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Invoice</th>
                <th style={thStyle}>Client</th>
                <th style={thStyle}>Owing</th>
                <th style={thStyle}>Next step</th>
              </tr>
            </thead>
            <tbody>
              {invoices.slice(0, 30).map((i) => (
                <tr key={i.id}>
                  <td style={tdStyle}>
                    <Link to="/receivables">{i.reference}</Link>
                    {i.days > 0 ? <div style={meta}>{i.days} days overdue</div> : null}
                  </td>
                  <td style={tdStyle}>{i.client}</td>
                  <td style={tdStyle}>{moneyText(moneyOrZero(i.balance, i.currency || 'AED'))}</td>
                  <td style={tdStyle}>{i.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>

      {isManager && costByOutcome ? (
        <Section title="Prospecting cost: staff time and claims spent on deals">
          <div style={kpiGridStyle}>
            {(['open', 'won', 'lost'] as const).map((o) => (
              <Kpi
                key={o}
                label={o === 'open' ? 'Open deals' : o === 'won' ? 'Won deals' : 'Lost deals'}
                value={moneyText(costByOutcome[o].total)}
                hint={`${costByOutcome[o].n} deals`}
              />
            ))}
          </div>
          <p style={{ ...meta, margin: 0 }}>
            Detail per deal is under <Link to="/hr/requests?tab=costs">Team requests, Cost rates and margins</Link>.
          </p>
        </Section>
      ) : null}
    </div>
  )
}

function DealTable({ rows, ownerName, extraLabel }: { rows: { d: DeskDeal; extra: string }[]; ownerName: (d: DeskDeal) => string; extraLabel: string }) {
  return (
    <table style={tableStyle}>
      <thead>
        <tr>
          <th style={thStyle}>Deal</th>
          <th style={thStyle}>Stage</th>
          <th style={thStyle}>Owner</th>
          <th style={thStyle}>Next action</th>
          <th style={thStyle}>{extraLabel}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ d, extra }) => (
          <tr key={`${d.kind}:${d.id}`}>
            <td style={tdStyle}>
              <Link to={DEAL_PAGE[d.kind]}>{d.name}</Link>
              <div style={meta}>{DEAL_KIND_NAME[d.kind]}</div>
            </td>
            <td style={tdStyle}>{d.stage}</td>
            <td style={tdStyle}>{ownerName(d)}</td>
            <td style={tdStyle}>{d.next_action || <span style={meta}>None set</span>}</td>
            <td style={tdStyle}>{extra}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
