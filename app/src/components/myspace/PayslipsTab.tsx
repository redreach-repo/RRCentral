import { useEffect, useState } from 'react'
import { useSettings } from '../../contexts/SettingsContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { moneyText, payslipBreakdown, periodLabel, type Payslip } from '../../lib/mySpace'
import { loadMyPayslips } from '../../lib/mySpaceStore'
import { tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, loadErrorText, smallBtn } from './shared'

export default function PayslipsTab() {
  const { settings } = useSettings()
  const { showToast } = useToast()
  const [rows, setRows] = useState<Payslip[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  useEffect(() => {
    loadMyPayslips()
      .then((r) => (setRows(r), setError('')))
      .catch((e) => setError(loadErrorText(e, 'your payslips')))
  }, [])

  async function download(p: Payslip) {
    setBusy(p.run_id)
    try {
      // jsPDF loads only here, never on the login or shop pages.
      const { payslipPdf, payslipFileName } = await import('../../lib/payslipPdf')
      const blob = payslipPdf(p, { name: settings.companyName || '', address: settings.address || '' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = payslipFileName(p)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      showToast(errorMessage(e, 'Could not make the PDF'), 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <Section title="My payslips">
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {!error && rows.length === 0 ? <Notice>No finalised payslips yet. A payslip shows here once HR approves that month&apos;s payroll.</Notice> : null}
      {rows.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Month</th>
                <th style={thStyle}>Gross</th>
                <th style={thStyle}>Deductions</th>
                <th style={thStyle}>Net pay</th>
                <th style={thStyle}>
                  <span className="rr-sr-only">Download</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const b = payslipBreakdown(p)
                return (
                  <tr key={p.run_id}>
                    <td style={tdStyle}>{periodLabel(p.period_yyyy_mm)}</td>
                    <td style={tdStyle}>{moneyText(b.gross)}</td>
                    <td style={tdStyle}>{b.deductions.length ? moneyText(b.deductions[0].amount) : 'None'}</td>
                    <td style={{ ...tdStyle, fontWeight: 600 }}>{moneyText(b.net)}</td>
                    <td style={tdStyle}>
                      <button type="button" style={smallBtn} disabled={busy === p.run_id} onClick={() => void download(p)}>
                        Download PDF
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Section>
  )
}
