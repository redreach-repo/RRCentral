import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { TIME_CATEGORIES } from '../../lib/delivery'
import { errorMessage } from '../../lib/errors'
import { loadDealOptions, type DealOption } from '../../lib/expenseClaimsStore'
import { parseDealRef } from '../../lib/expenseClaims'
import {
  TIMESHEET_STATUS_LABEL,
  addDays,
  buildGrid,
  dayHoursProblem,
  dayLabel,
  weekDates,
  weekLocked,
  weekStart,
  type GridEntry,
  type Timesheet,
} from '../../lib/timesheets'
import {
  addTimeEntry,
  deleteTimeEntry,
  loadAccountOptions,
  loadMyTimesheet,
  loadWeekEntries,
  submitWeek,
  withdrawWeek,
} from '../../lib/timesheetsStore'
import { buttonPrimaryStyle, inputStyle, labelStyle, tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, StatusTag, grid2, loadErrorText, meta, smallBtn, todayIso } from './shared'

const categoryLabel = (v: string) => TIME_CATEGORIES.find((c) => c.value === v)?.label ?? v

export default function TimesheetTab() {
  const { appUserId, user } = useAuth()
  const { showToast } = useToast()
  const [week, setWeek] = useState(() => weekStart(todayIso()))
  const [entries, setEntries] = useState<GridEntry[]>([])
  const [sheet, setSheet] = useState<Timesheet | null>(null)
  const [error, setError] = useState('')
  const [accounts, setAccounts] = useState<DealOption[]>([])
  const [deals, setDeals] = useState<DealOption[]>([])
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ accountId: '', date: todayIso(), hours: '', category: 'build', dealRef: '', note: '' })

  const dates = useMemo(() => weekDates(week), [week])
  const grid = useMemo(() => buildGrid(entries, dates), [entries, dates])
  const locked = weekLocked(sheet?.status)

  const load = useCallback(async () => {
    if (!appUserId) return
    try {
      const [e, s] = await Promise.all([loadWeekEntries(appUserId, week, addDays(week, 6)), loadMyTimesheet(appUserId, week)])
      setEntries(e)
      setSheet(s)
      setError('')
    } catch (err) {
      setError(loadErrorText(err, 'your timesheet'))
    }
  }, [appUserId, week])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    void loadAccountOptions().then(setAccounts)
    void loadDealOptions().then(setDeals).catch(() => setDeals([]))
  }, [])
  useEffect(() => {
    // Keep the entry date inside the week on view.
    setForm((f) => (f.date >= week && f.date <= addDays(week, 6) ? f : { ...f, date: week }))
  }, [week])

  async function add() {
    if (!appUserId) return
    if (!form.accountId) return showToast('Pick the account the time was for', 'error')
    const p = dayHoursProblem(form.hours) || (form.hours.trim() === '' || Number(form.hours) <= 0 ? 'Enter the hours' : null)
    if (p) return showToast(p, 'error')
    const deal = form.dealRef ? parseDealRef(form.dealRef) : null
    setBusy(true)
    try {
      await addTimeEntry({
        userId: appUserId,
        userEmail: user?.email || '',
        accountId: form.accountId,
        date: form.date,
        hours: form.hours.trim(),
        category: form.category,
        note: form.note.trim(),
        dealKind: deal?.kind ?? null,
        dealId: deal?.id ?? null,
      })
      setForm((f) => ({ ...f, hours: '', note: '' }))
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not add the time'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    try {
      await deleteTimeEntry(id)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not remove the time'), 'error')
    }
  }

  async function submit() {
    setBusy(true)
    try {
      await submitWeek(week)
      showToast('Week submitted to your manager', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not submit the week'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function withdraw() {
    setBusy(true)
    try {
      await withdrawWeek(week)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not withdraw the week'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const dealName = (kind: string | null, id: string | null) => (kind && id ? deals.find((d) => d.value === `${kind}:${id}`)?.label || 'Deal' : '')

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section
        title="Weekly timesheet"
        actions={
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" style={smallBtn} onClick={() => setWeek(addDays(week, -7))}>
              Previous week
            </button>
            <button type="button" style={smallBtn} onClick={() => setWeek(weekStart(todayIso()))}>
              This week
            </button>
            <button type="button" style={smallBtn} onClick={() => setWeek(addDays(week, 7))}>
              Next week
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong>
            Week of {dayLabel(week)} to {dayLabel(addDays(week, 6))}
          </strong>
          <StatusTag status={sheet?.status || 'draft'} label={TIMESHEET_STATUS_LABEL[sheet?.status || 'draft']} />
          {sheet?.decision_note ? <span style={meta}>{sheet.decision_note}</span> : null}
        </div>
        {error ? <Notice tone="warn">{error}</Notice> : null}
        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Account and work</th>
                {dates.map((d) => (
                  <th key={d} style={{ ...thStyle, textAlign: 'right' }}>
                    {dayLabel(d)}
                  </th>
                ))}
                <th style={{ ...thStyle, textAlign: 'right' }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {grid.rows.length === 0 ? (
                <tr>
                  <td style={tdStyle} colSpan={9}>
                    No time logged this week.
                  </td>
                </tr>
              ) : null}
              {grid.rows.map((r) => (
                <tr key={r.key}>
                  <td style={tdStyle}>
                    {r.account_name}
                    <div style={meta}>
                      {categoryLabel(r.category)}
                      {r.deal_id ? `, ${dealName(r.deal_kind, r.deal_id)}` : ''}
                    </div>
                  </td>
                  {dates.map((d) => (
                    <td key={d} style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {r.hours[d] ? r.hours[d] : ''}
                      {!locked
                        ? (r.entries[d] || []).map((e) => (
                            <button
                              key={e.id}
                              type="button"
                              aria-label={`Remove ${e.hours} hours on ${dayLabel(d)}`}
                              title={e.note || 'Remove'}
                              style={{ ...smallBtn, padding: '0 6px', marginLeft: 4 }}
                              onClick={() => void remove(e.id)}
                            >
                              x
                            </button>
                          ))
                        : null}
                    </td>
                  ))}
                  <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 600 }}>{r.total}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...tdStyle, fontWeight: 600 }}>Day total</td>
                {dates.map((d) => (
                  <td key={d} style={{ ...tdStyle, textAlign: 'right', fontWeight: 600 }}>
                    {grid.dayTotals[d] || ''}
                  </td>
                ))}
                <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700 }}>{grid.total}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {!locked ? (
            <button type="button" style={buttonPrimaryStyle} disabled={busy || grid.total <= 0} onClick={() => void submit()}>
              Submit week for approval
            </button>
          ) : null}
          {sheet?.status === 'submitted' ? (
            <button type="button" style={smallBtn} disabled={busy} onClick={() => void withdraw()}>
              Withdraw to change it
            </button>
          ) : null}
        </div>
      </Section>

      {!locked ? (
        <Section title="Log time">
          <div style={grid2}>
            <label style={labelStyle}>
              Account
              <select style={inputStyle} value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                <option value="">Pick an account</option>
                {accounts.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Day
              <select style={inputStyle} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })}>
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {dayLabel(d)}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Hours
              <input inputMode="decimal" style={inputStyle} placeholder="7.5" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Work type
              <select style={inputStyle} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {TIME_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Deal (prospecting time, optional)
              <select style={inputStyle} value={form.dealRef} onChange={(e) => setForm({ ...form, dealRef: e.target.value })}>
                <option value="">No deal</option>
                {deals.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Note
              <input style={inputStyle} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </label>
          </div>
          <button type="button" style={{ ...buttonPrimaryStyle, justifySelf: 'start' }} disabled={busy} onClick={() => void add()}>
            Add time
          </button>
        </Section>
      ) : (
        <Notice>This week is {sheet?.status === 'approved' ? 'approved' : 'with your manager'}, so its hours are locked.</Notice>
      )}
    </div>
  )
}
