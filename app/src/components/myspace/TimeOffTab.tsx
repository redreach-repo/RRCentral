import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import {
  MY_LEAVE_TYPES,
  awayByDate,
  formatDays,
  leaveTypeLabel,
  monthDates,
  workingDaysBetween,
  type AwayRow,
  type LeaveBalance,
} from '../../lib/mySpace'
import { cancelLeave, loadMyLeaveBalances, loadMyLeaveRequests, loadTeamAway, requestMyLeave, type MyLeaveRow } from '../../lib/mySpaceStore'
import { parseLeaveRequest } from '../../lib/schemas/mySpace'
import { buttonPrimaryStyle, inputStyle, kpiGridStyle, labelStyle, tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, StatusTag, fmtDate, grid2, loadErrorText, meta, smallBtn, todayIso } from './shared'

export default function TimeOffTab({ employeeId }: { employeeId: string }) {
  const { showToast } = useToast()
  const today = todayIso()
  const [year, setYear] = useState(Number(today.slice(0, 4)))
  const [balances, setBalances] = useState<LeaveBalance[]>([])
  const [requests, setRequests] = useState<MyLeaveRow[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState({ leaveType: 'annual', startsOn: today, endsOn: today, days: '1', reason: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([loadMyLeaveBalances(year), loadMyLeaveRequests(employeeId)])
      setBalances(b)
      setRequests(r)
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'your leave'))
    }
  }, [employeeId, year])
  useEffect(() => {
    void load()
  }, [load])

  function setDates(startsOn: string, endsOn: string) {
    const days = startsOn && endsOn && endsOn >= startsOn ? String(workingDaysBetween(startsOn, endsOn) || 1) : form.days
    setForm((f) => ({ ...f, startsOn, endsOn, days }))
  }

  async function submit() {
    const parsed = parseLeaveRequest(form as never)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setBusy(true)
    try {
      await requestMyLeave(parsed.data)
      showToast('Leave requested. Your manager will approve it.', 'success')
      setForm((f) => ({ ...f, reason: '' }))
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not request leave'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function cancel(id: string) {
    try {
      await cancelLeave(id)
      showToast('Leave request cancelled', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not cancel'), 'error')
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section
        title={`Leave balances ${year}`}
        actions={
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" style={smallBtn} onClick={() => setYear((y) => y - 1)}>
              Previous year
            </button>
            <button type="button" style={smallBtn} onClick={() => setYear((y) => y + 1)}>
              Next year
            </button>
          </div>
        }
      >
        {error ? <Notice tone="warn">{error}</Notice> : null}
        <div style={kpiGridStyle}>
          {balances
            .filter((b) => b.leave_type !== 'other' || Number(b.allocated) > 0 || Number(b.taken) > 0)
            .map((b) => (
              <div key={b.leave_type} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                <div style={meta}>{leaveTypeLabel(b.leave_type)}</div>
                <div style={{ fontSize: 22, fontWeight: 600 }}>
                  {b.leave_type === 'unpaid' ? formatDays(b.taken) : formatDays(b.remaining)}
                  <span style={{ fontSize: 13, fontWeight: 400 }}> {b.leave_type === 'unpaid' ? 'days taken' : 'days left'}</span>
                </div>
                {b.leave_type !== 'unpaid' ? (
                  <div style={meta}>
                    {formatDays(b.allocated)} allocated, {formatDays(b.taken)} taken
                    {Number(b.pending) > 0 ? `, ${formatDays(b.pending)} waiting` : ''}
                  </div>
                ) : null}
              </div>
            ))}
        </div>
        <Notice>Allowances follow the company defaults (30 days annual, 90 days sick under UAE law) unless HR set yours. Leave in lieu comes from approved overtime.</Notice>
      </Section>

      <Section title="Request time off">
        <div style={grid2}>
          <label style={labelStyle}>
            Type
            <select style={inputStyle} value={form.leaveType} onChange={(e) => setForm((f) => ({ ...f, leaveType: e.target.value }))}>
              {MY_LEAVE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            From
            <input type="date" style={inputStyle} value={form.startsOn} onChange={(e) => setDates(e.target.value, form.endsOn < e.target.value ? e.target.value : form.endsOn)} />
          </label>
          <label style={labelStyle}>
            To
            <input type="date" style={inputStyle} value={form.endsOn} onChange={(e) => setDates(form.startsOn, e.target.value)} />
          </label>
          <label style={labelStyle}>
            Days (half days allowed)
            <input inputMode="decimal" style={inputStyle} value={form.days} onChange={(e) => setForm((f) => ({ ...f, days: e.target.value }))} />
          </label>
        </div>
        <label style={labelStyle}>
          Reason (optional)
          <input style={inputStyle} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
        </label>
        <div>
          <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void submit()}>
            {busy ? 'Sending...' : 'Request leave'}
          </button>
        </div>
      </Section>

      <Section title="My requests">
        {requests.length === 0 ? <Notice>No leave requests yet.</Notice> : null}
        {requests.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Type</th>
                  <th style={thStyle}>Dates</th>
                  <th style={thStyle}>Days</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>
                    <span className="rr-sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td style={tdStyle}>{leaveTypeLabel(r.leave_type)}</td>
                    <td style={tdStyle}>
                      {fmtDate(r.starts_on)} to {fmtDate(r.ends_on)}
                    </td>
                    <td style={tdStyle}>{formatDays(r.days)}</td>
                    <td style={tdStyle}>
                      <StatusTag status={r.status} />
                      {r.decision_note ? <div style={meta}>{r.decision_note}</div> : null}
                    </td>
                    <td style={tdStyle}>
                      {r.status === 'pending' || (r.status === 'approved' && r.starts_on > today) ? (
                        <button type="button" style={smallBtn} onClick={() => void cancel(r.id)}>
                          Cancel request
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Section>

      <TeamCalendar />
    </div>
  )
}

/** Month view of who is away. Staff see names and dates only; managers also see the leave type. */
export function TeamCalendar() {
  const now = todayIso()
  const [cursor, setCursor] = useState({ y: Number(now.slice(0, 4)), m: Number(now.slice(5, 7)) - 1 })
  const [rows, setRows] = useState<AwayRow[]>([])
  const [error, setError] = useState('')
  const dates = useMemo(() => monthDates(cursor.y, cursor.m), [cursor])

  useEffect(() => {
    let live = true
    loadTeamAway(dates[0], dates[dates.length - 1])
      .then((r) => live && (setRows(r), setError('')))
      .catch((e) => live && setError(loadErrorText(e, 'the team calendar')))
    return () => {
      live = false
    }
  }, [dates])

  const byDate = useMemo(() => awayByDate(rows, dates), [rows, dates])
  const label = new Date(Date.UTC(cursor.y, cursor.m, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const move = (d: number) => setCursor((c) => ({ y: c.y + Math.floor((c.m + d) / 12), m: (((c.m + d) % 12) + 12) % 12 }))

  return (
    <Section
      title={`Team calendar: ${label}`}
      actions={
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" style={smallBtn} onClick={() => move(-1)}>
            Previous month
          </button>
          <button type="button" style={smallBtn} onClick={() => move(1)}>
            Next month
          </button>
        </div>
      }
    >
      {error ? <Notice tone="warn">{error}</Notice> : null}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }} role="list" aria-label="Days of the month">
        {dates.map((d) => {
          const away = byDate.get(d) || []
          const dow = new Date(`${d}T00:00:00Z`).getUTCDay()
          return (
            <div
              key={d}
              role="listitem"
              style={{
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: 4,
                minHeight: 54,
                background: dow === 0 || dow === 6 ? 'var(--surface-2, transparent)' : undefined,
                outline: d === now ? '2px solid var(--accent)' : undefined,
              }}
            >
              <div style={meta}>{new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}</div>
              {away.slice(0, 3).map((a) => (
                <div key={a.employee_id + a.starts_on} style={{ fontSize: 11 }} title={leaveTypeLabel(a.leave_type)}>
                  {a.full_name.split(' ')[0]}
                </div>
              ))}
              {away.length > 3 ? <div style={{ fontSize: 11 }}>+{away.length - 3} more</div> : null}
            </div>
          )
        })}
      </div>
    </Section>
  )
}
