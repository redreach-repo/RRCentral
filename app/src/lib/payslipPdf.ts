import { jsPDF } from 'jspdf'
import { moneyText, payslipBreakdown, periodLabel, type Payslip } from './mySpace'

/**
 * Monthly payslip PDF (HighMast Phase 3A), drawn in the browser from the
 * employee's own line of a finalised payroll run (approved or paid). Loaded
 * only when someone presses Download, so jsPDF never reaches the login or shop pages.
 */
export function payslipPdf(p: Payslip, company: { name: string; address?: string }): Blob {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const M = 20
  const W = 210
  const right = W - M
  let y = M
  const b = payslipBreakdown(p)

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(16)
  pdf.text(company.name || 'Company', M, y)
  pdf.setFontSize(12)
  pdf.text('Payslip', right, y, { align: 'right' })
  y += 6
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  if (company.address) {
    for (const line of pdf.splitTextToSize(company.address, 110) as string[]) {
      pdf.text(line, M, y)
      y += 4
    }
  }
  pdf.text(periodLabel(p.period_yyyy_mm), right, M + 6, { align: 'right' })
  y = Math.max(y, M + 12) + 6

  const row = (label: string, value: string, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal')
    pdf.text(label, M, y)
    pdf.text(value, right, y, { align: 'right' })
    y += 6
  }

  pdf.setFontSize(10)
  row('Employee', p.full_name)
  row('Employee code', p.employee_code || '')
  if (p.job_title) row('Job title', p.job_title)
  if (p.department) row('Department', p.department)
  row('Pay period', periodLabel(p.period_yyyy_mm))
  y += 2
  pdf.setDrawColor(200)
  pdf.line(M, y, right, y)
  y += 7

  pdf.setFont('helvetica', 'bold')
  pdf.text('Earnings', M, y)
  y += 6
  for (const e of b.earnings) row(e.label, moneyText(e.amount))
  row('Gross pay', moneyText(b.gross), true)
  y += 3
  if (b.deductions.length) {
    pdf.setFont('helvetica', 'bold')
    pdf.text('Deductions', M, y)
    y += 6
    for (const d of b.deductions) row(d.label, moneyText(d.amount))
    y += 3
  }
  pdf.line(M, y, right, y)
  y += 8
  pdf.setFontSize(12)
  row('Net pay', moneyText(b.net), true)

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.setTextColor(110)
  pdf.text(
    'Generated from the finalised payroll run. Bank details are not shown on payslips. Questions: contact HR.',
    M,
    287 - 10,
  )
  return pdf.output('blob')
}

export function payslipFileName(p: Payslip): string {
  const name = p.full_name.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')
  return `Payslip-${p.period_yyyy_mm}-${name || 'employee'}.pdf`
}
