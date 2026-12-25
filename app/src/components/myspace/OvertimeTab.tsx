import { useCallback, useEffect, useState } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { formatDays, moneyText } from '../../lib/mySpace'
import { moneyOrZero } from '../../lib/money/index'
import { decideOvertime, loadOvertime, requestOvertime, type OvertimeRow } from '../../lib/mySpaceStore'
import { parseOvertime } from '../../lib/schemas/mySpace'
import { buttonPrimaryStyle, inputStyle, labelStyle, tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, StatusTag, fmtDate, grid2, loadErrorText, meta, smallBtn, todayIso } from './shared'

export default function OvertimeTab({ employeeId }: { employeeId: string }) {
  const { showToast } = useToast()
  const [rows, setRows] = useState<OvertimeRow[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState({ workDate: todayIso(), hours: '', compensation: 'pay' as 'pay' | 'leave', reason: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setRows(await loadOvertime({ employeeId }))
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'your overtime'))
    }
  }, [employeeId])
  useEffect(() => {
    void load()
  }, [load])

  async function submit() {
    const parsed = parseOvertime(form)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setBusy(true)
    try {
      await requestOvertime(parsed.data)
      showToast('Overtime sent for approval', 'success')
      setForm((f) => ({ ...f, hours: '', reason: '' }))
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not send the request'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function cancel(id: string) {
    try {
      await decideOvertime(id, 'cancel')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not cancel'), 'error')
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section title="Ask for overtime">
        <div style={grid2}>
          <label style={labelStyle}>
            Date worked
            <input type="date" style={inputStyle} value={form.workDate} onChange={(e) => setForm((f) => ({ ...f, workDate: e.target.value }))} />
          </label>
          <label style={labelStyle}>
            Extra hours
            <input inputMode="decimal" style={inputStyle} value={form.hours} onChange={(e) => setForm((f) => ({ ...f, hours: e.target.value }))} />
          </label>
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <legend style={labelStyle}>How would you like it?</legend>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="radio" name="ot-comp" checked={form.compensation === 'pay'} onChange={() => setForm((f) => ({ ...f, compensation: 'pay' }))} />
            Paid with my salary
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="radio" name="ot-comp" checked={form.compensation === 'leave'} onChange={() => setForm((f) => ({ ...f, compensation: 'leave' }))} />
            Leave in lieu (8 hours = 1 day)
          </label>
        </fieldset>
        <label style={labelStyle}>
          What was it for?
          <input style={inputStyle} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
        </label>
        <div>
          <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void submit()}>
            {busy ? 'Sending...' : 'Send for approval'}
          </button>
        </div>
        <Notice>Paid overtime is your basic hourly wage plus at least 25%, added to that month&apos;s payroll once approved.</Notice>
      </Section>

      <Section title="My overtime">
        {error ? <Notice tone="warn">{error}</Notice> : null}
        {!error && rows.length === 0 ? <Notice>No overtime requests yet.</Notice> : null}
        {rows.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Date</th>
                  <th style={thStyle}>Hours</th>
                  <th style={thStyle}>As</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Result</th>
                  <th style={thStyle}>
                    <span className="rr-sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={tdStyle}>{fmtDate(r.work_date)}</td>
                    <td style={tdStyle}>{formatDays(r.hours)}</td>
                    <td style={tdStyle}>{r.compensation === 'pay' ? 'Pay' : 'Leave in lieu'}</td>
                    <td style={tdStyle}>
                      <StatusTag status={r.status} />
                      {r.decision_note ? <div style={meta}>{r.decision_note}</div> : null}
                    </td>
                    <td style={tdStyle}>
                      {r.status === 'approved'
                        ? r.compensation === 'pay'
                          ? moneyText(moneyOrZero(r.amount, 'AED'))
                          : `${formatDays(r.lieu_days)} day(s) added`
                        : ''}
                    </td>
                    <td style={tdStyle}>
                      {r.status === 'pending' ? (
                        <button type="button" style={smallBtn} onClick={() => void cancel(r.id)}>
                          Cancel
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
    </div>
  )
}
